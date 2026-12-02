import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { eq, inArray } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { db } from "@/db";
import { users } from "@/db/schema/auth";
import { categories, products, productVariants } from "@/db/schema/catalog";
import {
	paymentRefunds,
	payments,
	paymentWebhookLogs,
	shipments,
} from "@/db/schema/logistics";
import { orderItems, orders, returnRequests } from "@/db/schema/orders";
import type { Role } from "@/lib/auth-access";
import { app as mainApp } from "@/server/app";
import { resolveImageKitFolder } from "@/server/lib/media-utils";
import {
	computeRefundSettlementStatuses,
	evaluateRefundChannel,
	generateRefundKey,
} from "@/server/lib/refund-helpers";
import { type AuthEnv, requireRole } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createMediaRoute } from "@/server/routes/media";
import { createRefundsRoute } from "@/server/routes/refunds";
import { createWebhooksRoute } from "@/server/routes/webhooks";
import { createMediaService } from "@/server/services/media.service";
import { createMidtransService } from "@/server/services/midtrans.service";
import { createRefundService } from "@/server/services/refund.service";
import {
	buildWebhookIdempotencyKey,
	computeMidtransSignature,
	createWebhookHandlerService,
} from "@/server/services/webhook-handler.service";
import type { MidtransRefundRequest } from "@/server/types/midtrans";
import type {
	MidtransRefundGateway,
	PaymentRefundRecord,
	RefundHydrationMaps,
	RefundOrderItemRecord,
	RefundOrderRecord,
	RefundPaymentRecord,
	RefundRepository,
	RefundReturnRecord,
} from "@/server/types/refunds";
import { midtransWebhookPayloadSchema } from "@/shared/schemas/payment";
import {
	confirmManualRefundSchema,
	executeAdminRefundSchema,
	manualBankAccountSchema,
} from "@/shared/schemas/refunds";

const CUSTOMER_ID = "00000000-0000-4000-8000-000000000101";
const OTHER_CUSTOMER_ID = "00000000-0000-4000-8000-000000000102";
const ADMIN_ID = "00000000-0000-4000-8000-000000000103";

const ORDER_ID = "11111111-2222-4333-8444-555555555501";
const ORDER_ITEM_ID = "11111111-2222-4333-8444-555555555502";
const PAYMENT_ID = "11111111-2222-4333-8444-555555555503";
const RETURN_ID = "11111111-2222-4333-8444-555555555504";

function createTestAuthMiddleware(
	userId: string,
	role: Role,
): MiddlewareHandler<AuthEnv> {
	return async (c, next) => {
		c.set("user", {
			id: userId,
			email: `${role}@noctura.id`,
			name: `Test ${role}`,
			role,
			banned: false,
			banReason: null,
			banExpires: null,
			emailVerified: true,
			image: null,
			createdAt: new Date(),
			updatedAt: new Date(),
		} as AuthEnv["Variables"]["user"]);
		c.set("session", {
			id: "00000000-0000-4000-8000-000000000199",
			userId,
			token: "test-session",
			expiresAt: new Date(Date.now() + 3600_000),
			createdAt: new Date(),
			updatedAt: new Date(),
			ipAddress: "127.0.0.1",
			userAgent: "node-test",
			impersonatedBy: null,
		} as AuthEnv["Variables"]["session"]);
		await next();
	};
}

function createInMemoryRefundRepository(params?: {
	payment?: Partial<RefundPaymentRecord>;
	order?: Partial<RefundOrderRecord>;
	orderItem?: Partial<RefundOrderItemRecord>;
	rma?: Partial<RefundReturnRecord>;
	initialRefunds?: PaymentRefundRecord[];
}) {
	const baseTime = new Date("2026-12-01T10:00:00.000Z");
	const order: RefundOrderRecord = {
		id: ORDER_ID,
		orderNumber: "INV-261201-RFND0001",
		paymentStatus: "paid",
		grandTotalIdr: 300_000,
		...params?.order,
	};
	const orderItem: RefundOrderItemRecord = {
		id: ORDER_ITEM_ID,
		subtotalIdr: 250_000,
		productNameSnapshot: "Noctura Silk Trench",
		...params?.orderItem,
	};
	const payment: RefundPaymentRecord = {
		id: PAYMENT_ID,
		orderId: order.id,
		midtransOrderId: `${order.orderNumber}-A1`,
		midtransTransactionId: "mid-tx-001",
		paymentType: "gopay",
		acquiringBank: "gopay",
		grossAmountIdr: 300_000,
		midtransStatus: "settlement",
		settledAt: baseTime,
		createdAt: baseTime,
		...params?.payment,
	};
	const rma: RefundReturnRecord = {
		id: RETURN_ID,
		rmaNumber: "RMA-261201-TEST0001",
		orderId: order.id,
		orderItemId: orderItem.id,
		userId: CUSTOMER_ID,
		requestType: "refund",
		reasonCode: "defect",
		reasonDetail: "Jahitan lengan kanan terlepas",
		status: "qc_passed",
		refundAmountIdr: 250_000,
		...params?.rma,
	};

	const refunds: PaymentRefundRecord[] = [...(params?.initialRefunds ?? [])];

	const repository: RefundRepository = {
		async findReturnById(returnId) {
			return returnId === rma.id ? { ...rma } : null;
		},
		async findOrderById(orderId) {
			return orderId === order.id ? { ...order } : null;
		},
		async findOrderItemById(orderItemId) {
			return orderItemId === orderItem.id ? { ...orderItem } : null;
		},
		async findSettledPaymentByOrderId(orderId) {
			return orderId === payment.orderId ? { ...payment } : null;
		},
		async findRefundById(refundId) {
			const found = refunds.find((r) => r.id === refundId);
			return found ? { ...found } : null;
		},
		async findRefundByReturnId(returnId) {
			const found = refunds.find((r) => r.returnRequestId === returnId);
			return found ? { ...found } : null;
		},
		async findRefundsByReturnIds(returnIds) {
			return refunds.filter(
				(r) => r.returnRequestId && returnIds.includes(r.returnRequestId),
			);
		},
		async sumConfirmedRefundsForPayment(paymentId) {
			return refunds
				.filter((r) => r.paymentId === paymentId && r.status === "confirmed")
				.reduce((acc, r) => acc + r.amountIdr, 0);
		},
		async listAdminRefunds(query) {
			const filtered = refunds.filter((r) => {
				if (query.status && r.status !== query.status) return false;
				if (query.refundChannel && r.refundChannel !== query.refundChannel) {
					return false;
				}
				return true;
			});
			const offset = (query.page - 1) * query.limit;
			return {
				rows: filtered.slice(offset, offset + query.limit),
				total: filtered.length,
			};
		},
		async loadHydrationMaps(): Promise<RefundHydrationMaps> {
			return {
				returnsById: new Map([
					[rma.id, { id: rma.id, rmaNumber: rma.rmaNumber, orderId: order.id }],
				]),
				ordersById: new Map([
					[
						order.id,
						{
							id: order.id,
							orderNumber: order.orderNumber,
							paymentStatus: order.paymentStatus,
						},
					],
				]),
				paymentsById: new Map([
					[
						payment.id,
						{
							id: payment.id,
							orderId: payment.orderId,
							paymentType: payment.paymentType,
							acquiringBank: payment.acquiringBank,
						},
					],
				]),
			};
		},
		async upsertCustomerManualBankInfo(input) {
			const existing = refunds.find(
				(r) => r.returnRequestId === input.returnId,
			);
			if (existing) {
				existing.refundChannel = "manual_bank_transfer";
				existing.amountIdr = input.amountIdr;
				existing.reason = input.reason;
				existing.status = "requested";
				existing.manualBankInfo = {
					...(existing.manualBankInfo ?? {}),
					...input.bankInfo,
				};
				existing.updatedAt = input.now;
				return { ...existing };
			}
			const created: PaymentRefundRecord = {
				id: crypto.randomUUID(),
				paymentId: input.paymentId,
				returnRequestId: input.returnId,
				refundKey: input.refundKey,
				refundChannel: "manual_bank_transfer",
				amountIdr: input.amountIdr,
				reason: input.reason,
				status: "requested",
				midtransRefundId: null,
				bankConfirmedAt: null,
				manualBankInfo: input.bankInfo,
				initiatedBy: null,
				createdAt: input.now,
				updatedAt: input.now,
			};
			refunds.push(created);
			return { ...created };
		},
		async claimOnlineRefundExecution(input) {
			const existing = refunds.find(
				(r) => r.returnRequestId === input.returnId,
			);
			if (existing) {
				if (
					existing.status === "processing" ||
					(existing.status === "requested" &&
						existing.refundChannel === "midtrans_online")
				) {
					throw new Error("Duplicate active refund");
				}
				existing.refundChannel = "midtrans_online";
				existing.amountIdr = input.amountIdr;
				existing.reason = input.reason;
				existing.status = "processing";
				existing.initiatedBy = input.initiatedBy;
				existing.updatedAt = input.now;
				return { ...existing };
			}
			const created: PaymentRefundRecord = {
				id: crypto.randomUUID(),
				paymentId: input.paymentId,
				returnRequestId: input.returnId,
				refundKey: input.refundKey,
				refundChannel: "midtrans_online",
				amountIdr: input.amountIdr,
				reason: input.reason,
				status: "processing",
				midtransRefundId: null,
				bankConfirmedAt: null,
				manualBankInfo: null,
				initiatedBy: input.initiatedBy,
				createdAt: input.now,
				updatedAt: input.now,
			};
			refunds.push(created);
			return { ...created };
		},
		async finalizeOnlineRefundAttempt(input) {
			const target = refunds.find((r) => r.id === input.refundId);
			if (!target) throw new Error("Refund record missing");
			target.status =
				input.gatewayResult.outcome === "confirmed"
					? "confirmed"
					: input.gatewayResult.outcome === "requested"
						? "requested"
						: "failed";
			target.midtransRefundId = input.gatewayResult.midtransRefundId;
			target.bankConfirmedAt =
				input.gatewayResult.outcome === "confirmed"
					? (input.gatewayResult.bankConfirmedAt ?? input.now)
					: null;
			target.updatedAt = input.now;
			if (target.status === "confirmed") {
				const totalConfirmed = refunds
					.filter((r) => r.paymentId === payment.id && r.status === "confirmed")
					.reduce((acc, r) => acc + r.amountIdr, 0);
				const next = computeRefundSettlementStatuses(
					payment.grossAmountIdr,
					totalConfirmed,
				);
				order.paymentStatus = next.orderPaymentStatus;
				payment.midtransStatus = next.midtransPaymentStatus;
				rma.status = "refunded";
			}
			return { ...target };
		},
		async executeManualRefund(input) {
			const existing = refunds.find(
				(r) => r.returnRequestId === input.returnId,
			);
			const nextStatus = input.confirmNow ? "confirmed" : "processing";
			if (existing) {
				existing.refundChannel = "manual_bank_transfer";
				existing.amountIdr = input.amountIdr;
				existing.reason = input.reason;
				existing.status = nextStatus;
				existing.bankConfirmedAt = input.confirmNow ? input.now : null;
				existing.manualBankInfo = {
					...(existing.manualBankInfo ?? {}),
					...input.bankInfo,
				};
				existing.initiatedBy = input.initiatedBy;
				existing.updatedAt = input.now;
				if (input.confirmNow) {
					const totalConfirmed = refunds
						.filter(
							(r) => r.paymentId === payment.id && r.status === "confirmed",
						)
						.reduce((acc, r) => acc + r.amountIdr, 0);
					const next = computeRefundSettlementStatuses(
						payment.grossAmountIdr,
						totalConfirmed,
					);
					order.paymentStatus = next.orderPaymentStatus;
					payment.midtransStatus = next.midtransPaymentStatus;
					rma.status = "refunded";
				}
				return { ...existing };
			}
			const created: PaymentRefundRecord = {
				id: crypto.randomUUID(),
				paymentId: input.paymentId,
				returnRequestId: input.returnId,
				refundKey: input.refundKey,
				refundChannel: "manual_bank_transfer",
				amountIdr: input.amountIdr,
				reason: input.reason,
				status: nextStatus,
				midtransRefundId: null,
				bankConfirmedAt: input.confirmNow ? input.now : null,
				manualBankInfo: input.bankInfo,
				initiatedBy: input.initiatedBy,
				createdAt: input.now,
				updatedAt: input.now,
			};
			refunds.push(created);
			if (input.confirmNow) {
				const totalConfirmed = refunds
					.filter((r) => r.paymentId === payment.id && r.status === "confirmed")
					.reduce((acc, r) => acc + r.amountIdr, 0);
				const next = computeRefundSettlementStatuses(
					payment.grossAmountIdr,
					totalConfirmed,
				);
				order.paymentStatus = next.orderPaymentStatus;
				payment.midtransStatus = next.midtransPaymentStatus;
				rma.status = "refunded";
			}
			return { ...created };
		},
		async confirmManualRefund(input) {
			const target = refunds.find((r) => r.id === input.refundId);
			if (!target) throw new Error("Refund not found");
			target.status = "confirmed";
			target.bankConfirmedAt = input.now;
			target.manualBankInfo = {
				...(target.manualBankInfo ?? {
					bankName: "BCA",
					accountNumber: "1234567890",
					accountHolderName: "Tester",
				}),
				proofImageUrl: input.proofImageUrl,
				...(input.transferReference
					? { transferReference: input.transferReference }
					: {}),
				...(input.notes ? { confirmedNotes: input.notes } : {}),
			};
			target.updatedAt = input.now;
			const totalConfirmed = refunds
				.filter((r) => r.paymentId === payment.id && r.status === "confirmed")
				.reduce((acc, r) => acc + r.amountIdr, 0);
			const next = computeRefundSettlementStatuses(
				payment.grossAmountIdr,
				totalConfirmed,
			);
			order.paymentStatus = next.orderPaymentStatus;
			payment.midtransStatus = next.midtransPaymentStatus;
			rma.status = "refunded";
			return { ...target };
		},
	};

	return { repository, order, payment, rma, refunds };
}

test("TASK-404: Zod v4 refund schemas validate bank account, execution, confirmation, and webhook refund payloads", () => {
	assert.equal(
		manualBankAccountSchema.safeParse({
			bankName: "BCA",
			accountNumber: "1234567890",
			accountHolderName: "Siti Rahma",
		}).success,
		true,
	);
	assert.equal(
		manualBankAccountSchema.safeParse({
			bankName: "BCA",
			accountNumber: "ABC-123",
			accountHolderName: "Siti Rahma",
		}).success,
		false,
	);
	assert.equal(
		executeAdminRefundSchema.safeParse({ unknownField: true }).success,
		false,
	);
	assert.equal(
		confirmManualRefundSchema.safeParse({
			proofImageUrl: "https://ik.imagekit.io/noctura/refunds/proof.jpg",
			transferReference: "TRF-20261202-01",
		}).success,
		true,
	);

	const webhookParsed = midtransWebhookPayloadSchema.safeParse({
		order_id: "INV-261201-RFND0001-A1",
		status_code: "200",
		gross_amount: "300000.00",
		signature_key: "a".repeat(128),
		transaction_status: "partial_refund",
		refund_amount: "250000.00",
		refunds: [
			{
				refund_chargeback_id: 987654,
				refund_amount: "250000.00",
				refund_key: "RFD-RMA-261201-TEST0001-1796191200000",
				bank_confirmed_at: "2026-12-02 11:00:00 +0700",
			},
		],
	});
	assert.equal(webhookParsed.success, true);
});

test("TASK-404: evaluateRefundChannel classifies CC/GoPay/QRIS vs VA/OTC/BNPL and expired online windows", () => {
	const settledAt = new Date("2026-10-01T00:00:00.000Z");

	const ccWithin = evaluateRefundChannel(
		{
			paymentType: "credit_card",
			acquiringBank: "bni",
			settledAt,
			createdAt: settledAt,
		},
		new Date("2026-12-01T00:00:00.000Z"),
	);
	assert.equal(ccWithin.channel, "midtrans_online");

	const gopayWithin = evaluateRefundChannel(
		{
			paymentType: "gopay",
			acquiringBank: "gopay",
			settledAt,
			createdAt: settledAt,
		},
		new Date("2026-11-10T00:00:00.000Z"),
	);
	assert.equal(gopayWithin.channel, "midtrans_online");

	const gopayExpired = evaluateRefundChannel(
		{
			paymentType: "gopay",
			acquiringBank: "gopay",
			settledAt,
			createdAt: settledAt,
		},
		new Date("2026-11-20T00:00:00.000Z"),
	);
	assert.equal(gopayExpired.channel, "manual_bank_transfer");
	assert.equal(gopayExpired.onlineWindowExpired, true);

	for (const manualType of [
		"bank_transfer",
		"echannel",
		"permata",
		"cstore",
		"akulaku",
		"kredivo",
	]) {
		const res = evaluateRefundChannel(
			{
				paymentType: manualType,
				acquiringBank: "bca",
				settledAt,
				createdAt: settledAt,
			},
			new Date("2026-10-02T00:00:00.000Z"),
		);
		assert.equal(
			res.channel,
			"manual_bank_transfer",
			`Expected ${manualType} to route to manual_bank_transfer`,
		);
		assert.equal(res.onlineWindowExpired, false);
	}

	const key = generateRefundKey(
		"RMA-261201-TEST0001",
		new Date("2026-12-02T08:00:00.000Z"),
	);
	assert.match(key, /^RFD-RMA-261201-TEST0001-\d+$/);
	assert.ok(key.length <= 64);
});

test("TASK-404: RBAC enforces admin-only refund execution and validates RMA status/type", async () => {
	const { repository } = createInMemoryRefundRepository({
		rma: { status: "item_shipped_back" },
	});
	const service = createRefundService({ repository });

	const buildRoleApp = (role: Role) => {
		const app = new Hono<AuthEnv>();
		app.onError(errorHandler);
		app.route(
			"/api",
			createRefundsRoute({
				service,
				customerAuthMiddleware: createTestAuthMiddleware(CUSTOMER_ID, role),
				adminAuthMiddleware: async (c, next) => {
					c.set("user", {
						id: ADMIN_ID,
						email: `${role}@noctura.id`,
						name: role,
						role,
						banned: false,
					} as AuthEnv["Variables"]["user"]);
					return requireRole(["admin"])(c, next);
				},
			}),
		);
		return app;
	};

	for (const forbiddenRole of [
		"customer",
		"cs_staff",
		"warehouse_staff",
		"merchandiser",
	] as const) {
		const res = await buildRoleApp(forbiddenRole).request(
			`/api/admin/returns/${RETURN_ID}/refund`,
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({}),
			},
		);
		assert.equal(
			res.status,
			403,
			`Role ${forbiddenRole} must be denied refund execution`,
		);
	}

	const nonQcRes = await buildRoleApp("admin").request(
		`/api/admin/returns/${RETURN_ID}/refund`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({}),
		},
	);
	assert.equal(nonQcRes.status, 409);
	const body = (await nonQcRes.json()) as { error: { code: string } };
	assert.equal(body.error.code, "INVALID_RMA_STATUS");
});

test("TASK-404: Midtrans online refund sends refund_key, reuses exact key on timeout retry, and enforces Basic Auth", async () => {
	const fixedTime = new Date("2026-12-02T03:00:00.000Z");
	const { repository, refunds } = createInMemoryRefundRepository({
		payment: { paymentType: "credit_card", acquiringBank: "bca" },
	});

	const seenRequests: Array<{
		url: string;
		authHeader: string | null;
		body: Record<string, unknown>;
	}> = [];
	let failFirstAttempt = true;

	const midtransGateway = createMidtransService({
		getConfig: () => ({
			isProduction: true,
			serverKey: "Mid-server-TEST_KEY",
		}),
		fetchFn: async (input, init) => {
			const headers = new Headers(init?.headers);
			const parsedBody = JSON.parse(String(init?.body ?? "{}")) as Record<
				string,
				unknown
			>;
			seenRequests.push({
				url: String(input),
				authHeader: headers.get("Authorization"),
				body: parsedBody,
			});

			if (failFirstAttempt) {
				failFirstAttempt = false;
				throw new DOMException("Timed out", "TimeoutError");
			}

			return new Response(
				JSON.stringify({
					status_code: "200",
					status_message: "Success, refund request is approved",
					order_id: "INV-261201-RFND0001-A1",
					transaction_status: "refund",
					refund_chargeback_id: 774411,
					refund_key: parsedBody.refund_key,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		},
	});

	const service = createRefundService({
		repository,
		midtransGateway,
		now: () => fixedTime,
	});

	// Attempt 1 fails with network timeout -> persisted with status='failed' and refund_key preserved
	await assert.rejects(
		() =>
			service.executeReturnRefund(
				RETURN_ID,
				{},
				{ id: ADMIN_ID, role: "admin" },
			),
		(err: { status?: number; code?: string }) =>
			err.status === 502 && err.code === "MIDTRANS_REFUND_FAILED",
	);
	assert.equal(refunds.length, 1);
	assert.equal(refunds[0]?.status, "failed");
	const initialRefundKey = refunds[0]?.refundKey;
	assert.ok(initialRefundKey?.startsWith("RFD-RMA-261201-TEST0001-"));

	// Attempt 2 retries with slightly later clock -> MUST reuse the exact same refund_key
	const laterService = createRefundService({
		repository,
		midtransGateway,
		now: () => new Date(fixedTime.getTime() + 15_000),
	});
	const result = await laterService.executeReturnRefund(
		RETURN_ID,
		{},
		{ id: ADMIN_ID, role: "admin" },
	);

	assert.equal(result.channelEvaluation.channel, "midtrans_online");
	assert.equal(result.nextAction, "await_midtrans_webhook");
	assert.equal(result.refund.status, "requested");
	assert.equal(result.refund.refundKey, initialRefundKey);
	assert.equal(result.refund.midtransRefundId, "774411");

	assert.equal(seenRequests.length, 2);
	assert.equal(
		seenRequests[1]?.url,
		"https://api.midtrans.com/v2/INV-261201-RFND0001-A1/refund",
	);
	assert.equal(
		seenRequests[1]?.authHeader,
		`Basic ${Buffer.from("Mid-server-TEST_KEY:", "utf8").toString("base64")}`,
	);
	assert.equal(seenRequests[1]?.body.refund_key, initialRefundKey);
	assert.equal(seenRequests[1]?.body.amount, 250_000);
});

test("TASK-404: VA payment routes to manual bank transfer, requires customer bank info, and ImageKit refund_proof restricts to admin", async () => {
	const { repository, order, rma } = createInMemoryRefundRepository({
		payment: { paymentType: "bank_transfer", acquiringBank: "bca" },
		order: { grandTotalIdr: 300_000 },
		rma: { refundAmountIdr: 250_000 },
	});
	const seenGatewayCalls: MidtransRefundRequest[] = [];
	const stubGateway: MidtransRefundGateway = {
		async refundPaymentTransaction(input) {
			seenGatewayCalls.push(input);
			throw new Error("Should not call Midtrans API for VA payment");
		},
	};
	const service = createRefundService({
		repository,
		midtransGateway: stubGateway,
		now: () => new Date("2026-12-02T04:00:00.000Z"),
	});

	const app = new Hono<AuthEnv>();
	app.onError(errorHandler);
	app.route(
		"/api",
		createRefundsRoute({
			service,
			customerAuthMiddleware: createTestAuthMiddleware(CUSTOMER_ID, "customer"),
			adminAuthMiddleware: createTestAuthMiddleware(ADMIN_ID, "admin"),
		}),
	);

	// 1. Without bank account info, VA refund execution returns 409 MANUAL_BANK_INFO_REQUIRED
	const missingBankRes = await app.request(
		`/api/admin/returns/${RETURN_ID}/refund`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({}),
		},
	);
	assert.equal(missingBankRes.status, 409);
	const missingBody = (await missingBankRes.json()) as {
		error: { code: string };
	};
	assert.equal(missingBody.error.code, "MANUAL_BANK_INFO_REQUIRED");
	assert.equal(seenGatewayCalls.length, 0);

	// 2. Non-owner customer cannot update bank info
	await assert.rejects(
		() =>
			service.submitCustomerRefundBankInfo(
				RETURN_ID,
				{
					bankName: "BCA",
					accountNumber: "9988776655",
					accountHolderName: "Intruder",
				},
				{ id: OTHER_CUSTOMER_ID, role: "customer" },
			),
		(err: { status?: number }) => err.status === 403,
	);

	// 3. Owner submits destination bank info
	const bankRes = await app.request(
		`/api/returns/${RETURN_ID}/refund-bank-info`,
		{
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				bankName: "BCA",
				accountNumber: "8800112233",
				accountHolderName: "Nadia Putri",
			}),
		},
	);
	assert.equal(bankRes.status, 200);
	const bankPayload = (await bankRes.json()) as {
		refund: { id: string; status: string; refundChannel: string };
	};
	assert.equal(bankPayload.refund.refundChannel, "manual_bank_transfer");
	assert.equal(bankPayload.refund.status, "requested");

	// 4. Admin executes refund -> transitions to processing awaiting ImageKit transfer proof
	const execRes = await app.request(`/api/admin/returns/${RETURN_ID}/refund`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({}),
	});
	assert.equal(execRes.status, 200);
	const execPayload = (await execRes.json()) as {
		nextAction: string;
		refund: { id: string; status: string };
	};
	assert.equal(execPayload.nextAction, "upload_transfer_proof");
	assert.equal(execPayload.refund.status, "processing");

	// 5. ImageKit upload signature for purpose='refund_proof' enforces admin role
	const mediaService = createMediaService({
		getConfig: () => ({
			publicKey: "pub_test",
			privateKey: "priv_test",
			urlEndpoint: "https://ik.imagekit.io/noctura",
		}),
	});
	const mediaApp = new Hono<AuthEnv>();
	mediaApp.onError(errorHandler);
	mediaApp.route(
		"/api/media",
		createMediaRoute({
			service: mediaService,
			authMiddleware: createTestAuthMiddleware(CUSTOMER_ID, "customer"),
		}),
	);
	const forbiddenUploadRes = await mediaApp.request(
		"/api/media/upload-signature",
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				purpose: "refund_proof",
				returnRequestId: RETURN_ID,
				fileName: "bukti-transfer.jpg",
				mimeType: "image/jpeg",
				fileSize: 2048,
			}),
		},
	);
	assert.equal(forbiddenUploadRes.status, 403);
	assert.equal(
		resolveImageKitFolder({
			purpose: "refund_proof",
			returnRequestId: RETURN_ID,
			fileName: "bukti.jpg",
			mimeType: "image/jpeg",
			fileSize: 1024,
		}),
		`/refunds/${RETURN_ID}/`,
	);

	// 6. Admin confirms manual transfer with ImageKit proof URL -> partial_refunded (250k of 300k)
	const confirmRes = await app.request(
		`/api/admin/refunds/${execPayload.refund.id}/confirm`,
		{
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				proofImageUrl: `https://ik.imagekit.io/noctura/refunds/${RETURN_ID}/bca-receipt.jpg`,
				transferReference: "BCA-TRF-00991",
				notes: "Transfer selesai",
			}),
		},
	);
	assert.equal(confirmRes.status, 200);
	const confirmPayload = (await confirmRes.json()) as {
		refund: {
			status: string;
			orderPaymentStatus: string;
			bankConfirmedAt: string | null;
		};
	};
	assert.equal(confirmPayload.refund.status, "confirmed");
	assert.ok(confirmPayload.refund.bankConfirmedAt);
	assert.equal(order.paymentStatus, "partial_refunded");
	assert.equal(rma.status, "refunded");
});

test("TASK-404: End-to-end DB + Midtrans double-webhook reconciliation (processing -> bank_confirmed_at -> refunded/partial_refunded)", async (t) => {
	if (!process.env.DATABASE_URL) {
		t.skip("DATABASE_URL not configured");
		return;
	}

	const suffix = crypto.randomUUID().slice(0, 8);
	const signatureSecret = `test-refund-webhook-secret-${suffix}`;

	let userId = "";
	let adminUserId = "";
	let categoryId = "";
	let productId = "";
	let variantId = "";
	let orderId = "";
	let orderItemId = "";
	let paymentId = "";
	let returnId1 = "";
	let returnId2 = "";

	try {
		const [userRow] = await db
			.insert(users)
			.values({
				name: "Refund Integration Buyer",
				email: `refund-e2e-${suffix}@noctura.test`,
				role: "customer",
			})
			.returning({ id: users.id });
		userId = userRow.id;

		const [adminRow] = await db
			.insert(users)
			.values({
				name: "Refund Integration Admin",
				email: `refund-admin-${suffix}@noctura.test`,
				role: "admin",
			})
			.returning({ id: users.id });
		adminUserId = adminRow.id;

		const [catRow] = await db
			.insert(categories)
			.values({ name: `Refund Cat ${suffix}`, slug: `refund-cat-${suffix}` })
			.returning({ id: categories.id });
		categoryId = catRow.id;

		const [prodRow] = await db
			.insert(products)
			.values({
				categoryId,
				parentSku: `NOC-RF-${suffix}`,
				name: "Noctura Structured Blazer",
				slug: `noctura-rf-${suffix}`,
				description: "Test product",
				genderAudience: "unisex",
				basePriceIdr: 200_000,
				status: "published",
			})
			.returning({ id: products.id });
		productId = prodRow.id;

		const [varRow] = await db
			.insert(productVariants)
			.values({
				productId,
				sku: `NOC-RF-${suffix}-M`,
				colorName: "Obsidian",
				colorHex: "#111111",
				sizeLabel: "M",
				priceIdr: 200_000,
				stockQuantity: 10,
				reservedQuantity: 0,
				weightGrams: 500,
				lengthCm: 30,
				widthCm: 25,
				heightCm: 5,
			})
			.returning({ id: productVariants.id });
		variantId = varRow.id;

		const settledAt = new Date();
		const [orderRow] = await db
			.insert(orders)
			.values({
				orderNumber: `INV-RF-${suffix}`,
				userId,
				orderStatus: "delivered",
				paymentStatus: "paid",
				subtotalIdr: 400_000,
				discountIdr: 0,
				shippingCostIdr: 0,
				grandTotalIdr: 400_000,
				customerEmailSnapshot: `refund-e2e-${suffix}@noctura.test`,
				shippingAddressSnapshot: {
					recipientName: "Refund Buyer",
					recipientPhone: "081234567890",
					addressLine: "Jl. Senopati No. 10",
					rajaongkirSubdistrictId: 5779,
					provinceName: "DKI Jakarta",
					cityName: "Jakarta Selatan",
					districtName: "Kebayoran Baru",
					subdistrictName: "Senayan",
					postalCode: "12190",
				},
				reservedUntil: new Date(settledAt.getTime() + 86_400_000),
				paidAt: settledAt,
			})
			.returning({ id: orders.id });
		orderId = orderRow.id;

		const [itemRow] = await db
			.insert(orderItems)
			.values({
				orderId,
				variantId,
				skuSnapshot: `NOC-RF-${suffix}-M`,
				productNameSnapshot: "Noctura Structured Blazer",
				colorSnapshot: "Obsidian",
				sizeSnapshot: "M",
				unitPriceIdr: 200_000,
				quantity: 2,
				subtotalIdr: 400_000,
				weightGramsSnapshot: 500,
				dimensionsCmSnapshot: { lengthCm: 30, widthCm: 25, heightCm: 5 },
			})
			.returning({ id: orderItems.id });
		orderItemId = itemRow.id;

		await db.insert(shipments).values({
			orderId,
			direction: "outbound",
			originSubdistrictId: 5779,
			destinationSubdistrictId: 5779,
			courierCode: "jne",
			courierService: "REG",
			actualWeightGrams: 1000,
			volumetricWeightGrams: 1000,
			chargeableWeightGrams: 1000,
			shippingCostIdr: 0,
			shipmentStatus: "delivered",
			deliveredAt: settledAt,
		});

		const midtransOrderId = `INV-RF-${suffix}-A1`;
		const [payRow] = await db
			.insert(payments)
			.values({
				orderId,
				midtransOrderId,
				midtransTransactionId: `mid-tx-rf-${suffix}`,
				snapToken: `snap-${suffix}`,
				snapRedirectUrl: `https://app.sandbox.midtrans.com/snap/v2/vtweb/${suffix}`,
				paymentType: "gopay",
				acquiringBank: "gopay",
				grossAmountIdr: 400_000,
				midtransStatus: "settlement",
				settledAt,
				expiresAt: new Date(settledAt.getTime() + 86_400_000),
			})
			.returning({ id: payments.id });
		paymentId = payRow.id;

		const [rma1] = await db
			.insert(returnRequests)
			.values({
				rmaNumber: `RMA-RF1-${suffix}`,
				orderId,
				orderItemId,
				userId,
				requestType: "refund",
				reasonCode: "defect",
				evidenceUrls: ["https://ik.imagekit.io/noctura/evidence/1.jpg"],
				status: "qc_passed",
				refundAmountIdr: 200_000,
			})
			.returning({ id: returnRequests.id });
		returnId1 = rma1.id;

		const [rma2] = await db
			.insert(returnRequests)
			.values({
				rmaNumber: `RMA-RF2-${suffix}`,
				orderId,
				orderItemId,
				userId,
				requestType: "refund",
				reasonCode: "defect",
				evidenceUrls: ["https://ik.imagekit.io/noctura/evidence/2.jpg"],
				status: "qc_passed",
				refundAmountIdr: 200_000,
			})
			.returning({ id: returnRequests.id });
		returnId2 = rma2.id;

		const service = createRefundService({
			midtransGateway: {
				async refundPaymentTransaction(req) {
					return {
						midtransOrderId: req.midtransOrderId,
						refundKey: req.refundKey,
						outcome: "requested",
						midtransRefundId: `chb-${req.refundKey.slice(-6)}`,
						bankConfirmedAt: null,
						httpStatus: 200,
						statusCode: "200",
						message: "Success, refund request is approved",
					};
				},
			},
		});

		const webhookService = createWebhookHandlerService({
			getSignatureKeys: () => ({ currentKey: signatureSecret }),
		});
		const webhookApp = new Hono();
		webhookApp.onError(errorHandler);
		webhookApp.route(
			"/api/webhooks",
			createWebhooksRoute({ service: webhookService }),
		);

		// 1. Execute partial refund #1 (200k of 400k)
		const exec1 = await service.executeReturnRefund(
			returnId1,
			{},
			{ id: adminUserId, role: "admin" },
		);
		assert.equal(exec1.refund.status, "requested");
		assert.equal(exec1.refund.refundChannel, "midtrans_online");

		const sig = computeMidtransSignature({
			orderId: midtransOrderId,
			statusCode: "200",
			grossAmount: "400000.00",
			secretKey: signatureSecret,
		});

		// 2. Midtrans first webhook notification (no bank_confirmed_at -> processing)
		const wh1Res = await webhookApp.request("/api/webhooks/midtrans", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				order_id: midtransOrderId,
				status_code: "200",
				gross_amount: "400000.00",
				signature_key: sig,
				transaction_status: "partial_refund",
				refund_amount: "200000.00",
				refunds: [
					{
						refund_chargeback_id: 1001,
						refund_amount: "200000.00",
						refund_key: exec1.refund.refundKey,
					},
				],
			}),
		});
		assert.equal(wh1Res.status, 200);
		const wh1Body = (await wh1Res.json()) as {
			action: string;
			idempotentReplay: boolean;
		};
		assert.equal(wh1Body.action, "refund_processing");
		assert.equal(wh1Body.idempotentReplay, false);

		// Duplicate of notification #1 is idempotent
		const wh1DupRes = await webhookApp.request("/api/webhooks/midtrans", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				order_id: midtransOrderId,
				status_code: "200",
				gross_amount: "400000.00",
				signature_key: sig,
				transaction_status: "partial_refund",
				refund_amount: "200000.00",
				refunds: [
					{
						refund_chargeback_id: 1001,
						refund_amount: "200000.00",
						refund_key: exec1.refund.refundKey,
					},
				],
			}),
		});
		assert.equal(
			((await wh1DupRes.json()) as { idempotentReplay: boolean })
				.idempotentReplay,
			true,
		);

		// 3. Midtrans second webhook notification (bank_confirmed_at present -> confirmed & partial_refunded)
		const wh2Res = await webhookApp.request("/api/webhooks/midtrans", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				order_id: midtransOrderId,
				status_code: "200",
				gross_amount: "400000.00",
				signature_key: sig,
				transaction_status: "partial_refund",
				refund_amount: "200000.00",
				refunds: [
					{
						refund_chargeback_id: 1001,
						refund_amount: "200000.00",
						refund_key: exec1.refund.refundKey,
						bank_confirmed_at: "2026-12-02 10:15:00 +0700",
					},
				],
			}),
		});
		assert.equal(wh2Res.status, 200);
		const wh2Body = (await wh2Res.json()) as { action: string };
		assert.equal(wh2Body.action, "refund_confirmed");

		const [orderAfterPartial] = await db
			.select({ paymentStatus: orders.paymentStatus })
			.from(orders)
			.where(eq(orders.id, orderId));
		assert.equal(orderAfterPartial?.paymentStatus, "partial_refunded");

		const [refundAfterPartial] = await db
			.select()
			.from(paymentRefunds)
			.where(eq(paymentRefunds.id, exec1.refund.id));
		assert.equal(refundAfterPartial?.status, "confirmed");
		assert.ok(refundAfterPartial?.bankConfirmedAt);

		// 4. Execute second partial refund (remaining 200k -> full 400k refunded)
		const exec2 = await service.executeReturnRefund(
			returnId2,
			{},
			{ id: adminUserId, role: "admin" },
		);

		const wh3Res = await webhookApp.request("/api/webhooks/midtrans", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				order_id: midtransOrderId,
				status_code: "200",
				gross_amount: "400000.00",
				signature_key: sig,
				transaction_status: "refund",
				refund_amount: "400000.00",
				refunds: [
					{
						refund_chargeback_id: 1002,
						refund_amount: "200000.00",
						refund_key: exec2.refund.refundKey,
						bank_confirmed_at: "2026-12-02 10:30:00 +0700",
					},
				],
			}),
		});
		assert.equal(wh3Res.status, 200);
		const [orderAfterFull] = await db
			.select({ paymentStatus: orders.paymentStatus })
			.from(orders)
			.where(eq(orders.id, orderId));
		assert.equal(orderAfterFull?.paymentStatus, "refunded");

		const [payAfterFull] = await db
			.select({ midtransStatus: payments.midtransStatus })
			.from(payments)
			.where(eq(payments.id, paymentId));
		assert.equal(payAfterFull?.midtransStatus, "refund");
	} finally {
		if (paymentId) {
			await db
				.delete(paymentRefunds)
				.where(eq(paymentRefunds.paymentId, paymentId));
			await db
				.delete(paymentWebhookLogs)
				.where(eq(paymentWebhookLogs.paymentId, paymentId));
		}
		if (orderId) {
			await db
				.delete(returnRequests)
				.where(eq(returnRequests.orderId, orderId));
			await db.delete(shipments).where(eq(shipments.orderId, orderId));
			await db.delete(payments).where(eq(payments.orderId, orderId));
			await db.delete(orderItems).where(eq(orderItems.orderId, orderId));
			await db.delete(orders).where(eq(orders.id, orderId));
		}
		if (variantId) {
			await db.delete(productVariants).where(eq(productVariants.id, variantId));
		}
		if (productId) {
			await db.delete(products).where(eq(products.id, productId));
		}
		if (categoryId) {
			await db.delete(categories).where(eq(categories.id, categoryId));
		}
		const userIdsToDelete = [userId, adminUserId].filter(Boolean);
		if (userIdsToDelete.length > 0) {
			await db.delete(users).where(inArray(users.id, userIdsToDelete));
		}
	}
});

test("TASK-404: mainApp mounts refund routes and enforces authentication", async () => {
	assert.equal(
		buildWebhookIdempotencyKey("INV-1-A1", "settlement", "200"),
		"INV-1-A1:settlement:200",
	);
	assert.equal(
		buildWebhookIdempotencyKey("INV-1-A1", "refund", "200", {
			refundKey: "RFD-1",
			bankConfirmed: false,
		}),
		"INV-1-A1:refund:200:RFD-1:pending",
	);

	const res1 = await mainApp.request(`/api/admin/returns/${RETURN_ID}/refund`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({}),
	});
	assert.equal(res1.status, 401);

	const res2 = await mainApp.request("/api/admin/refunds");
	assert.equal(res2.status, 401);

	const res3 = await mainApp.request(
		`/api/returns/${RETURN_ID}/refund-bank-info`,
		{
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				bankName: "BCA",
				accountNumber: "1234567890",
				accountHolderName: "Test",
			}),
		},
	);
	assert.equal(res3.status, 401);
});
