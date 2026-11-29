import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { testClient } from "hono/testing";
import { db } from "@/db";
import { users } from "@/db/schema/auth";
import {
	categories,
	products,
	productVariants,
	stockMovements,
} from "@/db/schema/catalog";
import { payments, paymentWebhookLogs, shipments } from "@/db/schema/logistics";
import { orders, vouchers } from "@/db/schema/orders";
import { api } from "@/lib/api-client";
import { type AppType, app } from "@/server/app";
import type { AuthEnv } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createCheckoutRoute } from "@/server/routes/checkout";
import { createPaymentsRoute } from "@/server/routes/payments";
import { createWebhooksRoute } from "@/server/routes/webhooks";
import { createCheckoutService } from "@/server/services/checkout.service";
import { createMidtransService } from "@/server/services/midtrans.service";
import {
	buildWebhookIdempotencyKey,
	computeMidtransSignature,
	createWebhookHandlerService,
	resolveSignatureCandidateKeys,
	verifyMidtransSignature,
} from "@/server/services/webhook-handler.service";
import type { PaymentSettledEvent } from "@/server/types/webhooks";
import type { CheckoutResponse } from "@/shared/schemas/checkout";
import {
	type MidtransWebhookResponse,
	midtransWebhookPayloadSchema,
	type RetryPaymentResponse,
} from "@/shared/schemas/payment";
import type { ShippingQuoteResponse } from "@/shared/schemas/shipping";

function createTestAuthMiddleware(
	resolveUser: () => {
		id: string;
		email: string;
		name: string;
		phone?: string | null;
	},
): MiddlewareHandler<AuthEnv> {
	return async (c, next) => {
		const user = resolveUser();
		c.set("user", {
			id: user.id,
			email: user.email,
			name: user.name,
			phone: user.phone ?? null,
			emailVerified: true,
			image: null,
			role: "customer",
			banned: false,
			banReason: null,
			banExpires: null,
			createdAt: new Date(),
			updatedAt: new Date(),
		} as AuthEnv["Variables"]["user"]);
		c.set("session", {
			id: "00000000-0000-4000-8000-000000000001",
			userId: user.id,
			token: "test-session-token",
			expiresAt: new Date(Date.now() + 3600_000),
			createdAt: new Date(),
			updatedAt: new Date(),
			ipAddress: "127.0.0.1",
			userAgent: "midtrans-webhook-test",
			impersonatedBy: null,
		} as AuthEnv["Variables"]["session"]);
		await next();
	};
}

function createStubShippingQuoteResolver(
	originSubdistrictId = 17543,
	costIdr = 25_000,
) {
	return async (input: {
		destinationSubdistrictId: number;
		items: Array<{ variantId: string; quantity: number }>;
	}): Promise<ShippingQuoteResponse> => ({
		originSubdistrictId,
		destinationSubdistrictId: input.destinationSubdistrictId,
		weightSummary: {
			rawActualWeightGrams: 400,
			actualWeightGrams: 500,
			packagingWeightBufferGrams: 100,
			parcelDimensionsCm: { lengthCm: 30, widthCm: 22, heightCm: 6 },
			regularVolumetricWeightGrams: 660,
			cargoVolumetricWeightGrams: 990,
			chargeableWeightGrams: 660,
			weightBucket500g: 1000,
		},
		rates: [
			{
				courierCode: "jne",
				courierName: "JNE",
				service: "REG",
				description: "Layanan Reguler",
				costIdr,
				etd: "2-3 hari",
				divisorUsed: 6000,
				volumetricWeightGrams: 660,
				chargeableWeightGrams: 660,
			},
		],
		cacheHit: true,
		cachedAt: new Date().toISOString(),
		expiresAt: new Date(Date.now() + 3600_000).toISOString(),
	});
}

test("TASK-306: SHA-512 verification supports key rotation, timingSafeEqual, and Zod looseObject passthrough", () => {
	const currentKey = "sig-key-current-2026";
	const previousKey = "sig-key-previous-2026";
	const keys = resolveSignatureCandidateKeys({
		currentKey,
		previousKey,
		legacySecretKey: "legacy-ignored",
	});
	assert.deepEqual(keys, [currentKey, previousKey]);

	const fallbackKeys = resolveSignatureCandidateKeys({
		legacySecretKey: "legacy-secret",
	});
	assert.deepEqual(fallbackKeys, ["legacy-secret"]);

	const validSigCurrent = computeMidtransSignature({
		orderId: "INV-261129-001-A1",
		statusCode: "200",
		grossAmount: "1175000.00",
		secretKey: currentKey,
	});
	const validSigPrevious = computeMidtransSignature({
		orderId: "INV-261129-001-A1",
		statusCode: "200",
		grossAmount: "1175000.00",
		secretKey: previousKey,
	});

	assert.equal(
		verifyMidtransSignature(
			{
				order_id: "INV-261129-001-A1",
				status_code: "200",
				gross_amount: "1175000.00",
				signature_key: validSigCurrent.toUpperCase(),
			},
			keys,
		),
		true,
	);
	assert.equal(
		verifyMidtransSignature(
			{
				order_id: "INV-261129-001-A1",
				status_code: "200",
				gross_amount: "1175000.00",
				signature_key: validSigPrevious,
			},
			keys,
		),
		true,
	);

	// Tampered gross_amount format ("1175000" vs "1175000.00") or malformed signature must fail
	assert.equal(
		verifyMidtransSignature(
			{
				order_id: "INV-261129-001-A1",
				status_code: "200",
				gross_amount: "1175000",
				signature_key: validSigCurrent,
			},
			keys,
		),
		false,
	);
	assert.equal(
		verifyMidtransSignature(
			{
				order_id: "INV-261129-001-A1",
				status_code: "200",
				gross_amount: "1175000.00",
				signature_key: "short-invalid",
			},
			keys,
		),
		false,
	);

	assert.equal(
		buildWebhookIdempotencyKey("INV-261129-001-A1", "Settlement", "200"),
		"INV-261129-001-A1:settlement:200",
	);

	// Unknown future Midtrans fields are preserved by z.looseObject()
	const parsed = midtransWebhookPayloadSchema.safeParse({
		order_id: "INV-261129-001-A1",
		status_code: "200",
		gross_amount: "1175000.00",
		signature_key: validSigCurrent,
		transaction_status: "settlement",
		future_midtrans_flag: "bi_snap_v2",
	});
	assert.equal(parsed.success, true);
	if (parsed.success) {
		assert.equal(
			(parsed.data as Record<string, unknown>).future_midtrans_flag,
			"bi_snap_v2",
		);
	}
});

test("TASK-306 DoD: rejects invalid signatures with 401 without poisoning idempotency, commits stock once on settlement, and ignores out-of-order pending", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const currentTime = new Date("2026-11-29T10:00:00.000Z");
	const currentSigKey = `current-sig-${suffix}`;
	const previousSigKey = `previous-sig-${suffix}`;

	const createdUserIds: string[] = [];
	const createdCategoryIds: string[] = [];
	const createdProductIds: string[] = [];
	const createdVariantIds: string[] = [];
	const createdOrderIds: string[] = [];
	const trackedMidtransOrderIds: string[] = [];
	const settledEvents: PaymentSettledEvent[] = [];

	assert.equal(typeof api.webhooks.midtrans.$post, "function");
	const rpcClient = testClient<AppType>(app);
	assert.equal(typeof rpcClient.api.webhooks.midtrans.$post, "function");

	try {
		const [customer] = await db
			.insert(users)
			.values({
				name: "Ayu Lestari",
				email: `webhook-buyer-${suffix}@noctura.test`,
				phone: "081211122233",
				role: "customer",
			})
			.returning({
				id: users.id,
				email: users.email,
				name: users.name,
				phone: users.phone,
			});
		createdUserIds.push(customer.id);

		const [categoryRow] = await db
			.insert(categories)
			.values({
				name: `Webhook Cat ${suffix}`,
				slug: `webhook-cat-${suffix}`,
			})
			.returning({ id: categories.id });
		createdCategoryIds.push(categoryRow.id);

		const [productRow] = await db
			.insert(products)
			.values({
				categoryId: categoryRow.id,
				parentSku: `NOC-WH-${suffix}`,
				name: "Noctura Cashmere Knit",
				slug: `noctura-wh-${suffix}`,
				description: "Cashmere knitwear",
				genderAudience: "women",
				basePriceIdr: 500_000,
				status: "published",
			})
			.returning({ id: products.id });
		createdProductIds.push(productRow.id);

		const [variantRow] = await db
			.insert(productVariants)
			.values({
				productId: productRow.id,
				sku: `NOC-WH-${suffix}-S`,
				colorName: "Ivory",
				colorHex: "#F5F5DC",
				sizeLabel: "S",
				priceIdr: 500_000,
				stockQuantity: 10,
				reservedQuantity: 0,
				weightGrams: 350,
				lengthCm: 30,
				widthCm: 22,
				heightCm: 5,
				isActive: true,
			})
			.returning({ id: productVariants.id });
		createdVariantIds.push(variantRow.id);

		let tokenCount = 0;
		const midtransSvc = createMidtransService({
			now: () => currentTime,
			getConfig: () => ({
				isProduction: false,
				serverKey: "SB-Mid-server-WH-TEST",
			}),
			fetchFn: async () => {
				tokenCount += 1;
				const token = `wh-snap-${suffix}-${tokenCount}`;
				return new Response(
					JSON.stringify({
						token,
						redirect_url: `https://app.sandbox.midtrans.com/snap/v4/redirection/${token}`,
					}),
					{ status: 201, headers: { "Content-Type": "application/json" } },
				);
			},
		});

		const checkoutSvc = createCheckoutService({
			resolveShippingQuote: createStubShippingQuoteResolver(17543, 25_000),
			paymentGateway: midtransSvc,
			now: () => currentTime,
		});

		const webhookSvc = createWebhookHandlerService({
			now: () => currentTime,
			getSignatureKeys: () => ({
				currentKey: currentSigKey,
				previousKey: previousSigKey,
			}),
			onPaymentSettled: async (event) => {
				settledEvents.push(event);
				// Verify failing email listener does not fail webhook 200 OK
				throw new Error("Simulated non-blocking Resend error");
			},
		});

		const testApp = new Hono<AuthEnv>();
		testApp.onError(errorHandler);
		const authMiddleware = createTestAuthMiddleware(() => customer);
		testApp.route(
			"/api/checkout",
			createCheckoutRoute({ service: checkoutSvc, authMiddleware }),
		);
		testApp.route(
			"/api/webhooks",
			createWebhooksRoute({ service: webhookSvc }),
		);

		const checkoutRes = await testApp.request("/api/checkout", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": `wh-idem-${suffix}`,
			},
			body: JSON.stringify({
				shippingAddress: {
					recipientName: "Ayu Lestari",
					recipientPhone: "081211122233",
					addressLine: "Jl. Gunawarman No. 20",
					rajaongkirSubdistrictId: 17545,
					provinceName: "DKI Jakarta",
					cityName: "Jakarta Selatan",
					districtName: "Kebayoran Baru",
					subdistrictName: "Selong",
					postalCode: "12110",
				},
				items: [{ variantId: variantRow.id, quantity: 2 }],
				courierCode: "jne",
				courierService: "REG",
			}),
		});
		assert.equal(checkoutRes.status, 201);
		const checkoutBody = (await checkoutRes.json()) as CheckoutResponse;
		createdOrderIds.push(checkoutBody.order.id);

		const midtransOrderId = checkoutBody.order.payment?.midtransOrderId ?? "";
		assert.ok(midtransOrderId.endsWith("-A1"));
		trackedMidtransOrderIds.push(midtransOrderId);

		// 1. Forged webhook with invalid SHA-512 signature -> 401 Unauthorized & no idempotency poisoning
		const forgedRes = await testApp.request("/api/webhooks/midtrans", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				order_id: midtransOrderId,
				status_code: "200",
				gross_amount: "1025000.00",
				transaction_status: "settlement",
				signature_key: "0".repeat(128),
			}),
		});
		assert.equal(forgedRes.status, 401);

		const [variantAfterForged] = await db
			.select()
			.from(productVariants)
			.where(eq(productVariants.id, variantRow.id));
		assert.equal(variantAfterForged.stockQuantity, 10);
		assert.equal(variantAfterForged.reservedQuantity, 2);

		// 2. Concurrent legitimate settlement webhooks (signed with previousKey during rotation)
		const settlementSig = computeMidtransSignature({
			orderId: midtransOrderId,
			statusCode: "200",
			grossAmount: "1025000.00",
			secretKey: previousSigKey,
		});
		const settlementPayload = {
			order_id: midtransOrderId,
			status_code: "200",
			gross_amount: "1025000.00",
			transaction_status: "settlement",
			transaction_id: `mtx-${suffix}-1`,
			payment_type: "bank_transfer",
			va_numbers: [{ bank: "bca", va_number: "1234567890" }],
			settlement_time: "2026-11-29 17:05:00",
			signature_key: settlementSig,
			extra_midtrans_field: "allowed",
		};

		const [resA, resB] = await Promise.all([
			testApp.request("/api/webhooks/midtrans", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(settlementPayload),
			}),
			testApp.request("/api/webhooks/midtrans", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(settlementPayload),
			}),
		]);

		assert.equal(resA.status, 200);
		assert.equal(resB.status, 200);
		const bodyA = (await resA.json()) as MidtransWebhookResponse;
		const bodyB = (await resB.json()) as MidtransWebhookResponse;

		const settledCount = [bodyA, bodyB].filter(
			(b) => !b.idempotentReplay && b.action === "settled",
		).length;
		const replayCount = [bodyA, bodyB].filter((b) => b.idempotentReplay).length;
		assert.equal(settledCount, 1);
		assert.equal(replayCount, 1);
		assert.equal(settledEvents.length, 1);
		assert.equal(settledEvents[0]?.orderId, checkoutBody.order.id);

		// Verify physical stock deducted once & commit movement logged
		const [variantAfterSettle] = await db
			.select()
			.from(productVariants)
			.where(eq(productVariants.id, variantRow.id));
		assert.equal(variantAfterSettle.stockQuantity, 8);
		assert.equal(variantAfterSettle.reservedQuantity, 0);

		const movements = await db
			.select()
			.from(stockMovements)
			.where(eq(stockMovements.referenceId, checkoutBody.order.id));
		assert.equal(movements.length, 2);
		assert.equal(
			movements.filter((m) => m.movementType === "commit").length,
			1,
		);
		const commitMovement = movements.find((m) => m.movementType === "commit");
		assert.equal(commitMovement?.quantityDelta, -2);

		const [settledOrder] = await db
			.select()
			.from(orders)
			.where(eq(orders.id, checkoutBody.order.id));
		assert.equal(settledOrder.orderStatus, "paid");
		assert.equal(settledOrder.paymentStatus, "paid");
		assert.ok(settledOrder.paidAt);

		const [settledPayment] = await db
			.select()
			.from(payments)
			.where(eq(payments.midtransOrderId, midtransOrderId));
		assert.equal(settledPayment.midtransStatus, "settlement");
		assert.equal(settledPayment.acquiringBank, "bca");
		assert.equal(settledPayment.vaNumber, "1234567890");

		// 3. Out-of-order late `pending` notification must be ignored with 200 OK
		const latePendingSig = computeMidtransSignature({
			orderId: midtransOrderId,
			statusCode: "201",
			grossAmount: "1025000.00",
			secretKey: currentSigKey,
		});
		const latePendingRes = await testApp.request("/api/webhooks/midtrans", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				order_id: midtransOrderId,
				status_code: "201",
				gross_amount: "1025000.00",
				transaction_status: "pending",
				signature_key: latePendingSig,
			}),
		});
		assert.equal(latePendingRes.status, 200);
		const latePendingBody =
			(await latePendingRes.json()) as MidtransWebhookResponse;
		assert.equal(latePendingBody.action, "ignored_out_of_order");

		const [paymentAfterLatePending] = await db
			.select()
			.from(payments)
			.where(eq(payments.midtransOrderId, midtransOrderId));
		assert.equal(paymentAfterLatePending.midtransStatus, "settlement");

		const logs = await db
			.select()
			.from(paymentWebhookLogs)
			.where(eq(paymentWebhookLogs.midtransOrderId, midtransOrderId));
		assert.equal(
			logs.some((l) => !l.signatureValid && l.httpStatusReturned === 401),
			true,
		);
		assert.equal(
			logs.some(
				(l) =>
					l.signatureValid &&
					l.idempotencyKey === `${midtransOrderId}:settlement:200`,
			),
			true,
		);
	} finally {
		if (trackedMidtransOrderIds.length > 0) {
			await db
				.delete(paymentWebhookLogs)
				.where(
					inArray(paymentWebhookLogs.midtransOrderId, trackedMidtransOrderIds),
				);
		}
		if (createdOrderIds.length > 0) {
			await db
				.delete(stockMovements)
				.where(inArray(stockMovements.referenceId, createdOrderIds));
			await db
				.delete(payments)
				.where(inArray(payments.orderId, createdOrderIds));
			await db
				.delete(shipments)
				.where(inArray(shipments.orderId, createdOrderIds));
			await db.delete(orders).where(inArray(orders.id, createdOrderIds));
		}
		if (createdVariantIds.length > 0) {
			await db
				.delete(productVariants)
				.where(inArray(productVariants.id, createdVariantIds));
		}
		if (createdProductIds.length > 0) {
			await db.delete(products).where(inArray(products.id, createdProductIds));
		}
		if (createdCategoryIds.length > 0) {
			await db
				.delete(categories)
				.where(inArray(categories.id, createdCategoryIds));
		}
		if (createdUserIds.length > 0) {
			await db.delete(users).where(inArray(users.id, createdUserIds));
		}
	}
});

test("TASK-306: handles fraud challenge -> accept, multi-attempt -A1 expiry while -A2 active, and sole-attempt expiry stock/voucher release", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const currentTime = new Date("2026-11-29T10:00:00.000Z");
	const sigKey = `sig-multi-${suffix}`;

	const createdUserIds: string[] = [];
	const createdCategoryIds: string[] = [];
	const createdProductIds: string[] = [];
	const createdVariantIds: string[] = [];
	const createdVoucherIds: string[] = [];
	const createdOrderIds: string[] = [];
	const trackedMidtransOrderIds: string[] = [];

	try {
		const [customer] = await db
			.insert(users)
			.values({
				name: "Bagas Prakoso",
				email: `webhook-multi-${suffix}@noctura.test`,
				phone: "081399900011",
				role: "customer",
			})
			.returning({
				id: users.id,
				email: users.email,
				name: users.name,
				phone: users.phone,
			});
		createdUserIds.push(customer.id);

		const [categoryRow] = await db
			.insert(categories)
			.values({
				name: `WH Multi Cat ${suffix}`,
				slug: `wh-multi-cat-${suffix}`,
			})
			.returning({ id: categories.id });
		createdCategoryIds.push(categoryRow.id);

		const [productRow] = await db
			.insert(products)
			.values({
				categoryId: categoryRow.id,
				parentSku: `NOC-WHM-${suffix}`,
				name: "Noctura Tailored Blazer",
				slug: `noctura-whm-${suffix}`,
				description: "Tailored wool blazer",
				genderAudience: "men",
				basePriceIdr: 700_000,
				status: "published",
			})
			.returning({ id: products.id });
		createdProductIds.push(productRow.id);

		const [variantRow] = await db
			.insert(productVariants)
			.values({
				productId: productRow.id,
				sku: `NOC-WHM-${suffix}-L`,
				colorName: "Charcoal",
				colorHex: "#36454F",
				sizeLabel: "L",
				priceIdr: 700_000,
				stockQuantity: 6,
				reservedQuantity: 0,
				weightGrams: 600,
				lengthCm: 35,
				widthCm: 25,
				heightCm: 8,
				isActive: true,
			})
			.returning({ id: productVariants.id });
		createdVariantIds.push(variantRow.id);

		const voucherCode = `WHM50_${suffix.toUpperCase()}`;
		const [voucherRow] = await db
			.insert(vouchers)
			.values({
				code: voucherCode,
				discountType: "fixed_amount",
				discountValue: 50_000,
				minOrderIdr: 100_000,
				usageLimit: 5,
				usagePerUser: 2,
				usedCount: 0,
				startsAt: new Date(currentTime.getTime() - 3600_000),
				endsAt: new Date(currentTime.getTime() + 86_400_000),
				isActive: true,
			})
			.returning({ id: vouchers.id });
		createdVoucherIds.push(voucherRow.id);

		let tokenCount = 0;
		const midtransSvc = createMidtransService({
			now: () => currentTime,
			getConfig: () => ({
				isProduction: false,
				serverKey: "SB-Mid-server-MULTI",
			}),
			fetchFn: async () => {
				tokenCount += 1;
				const token = `whm-snap-${suffix}-${tokenCount}`;
				return new Response(
					JSON.stringify({
						token,
						redirect_url: `https://app.sandbox.midtrans.com/snap/v4/redirection/${token}`,
					}),
					{ status: 201, headers: { "Content-Type": "application/json" } },
				);
			},
		});

		const checkoutSvc = createCheckoutService({
			resolveShippingQuote: createStubShippingQuoteResolver(17543, 25_000),
			paymentGateway: midtransSvc,
			now: () => currentTime,
		});

		const webhookSvc = createWebhookHandlerService({
			now: () => currentTime,
			getSignatureKeys: () => ({ currentKey: sigKey }),
		});

		const testApp = new Hono<AuthEnv>();
		testApp.onError(errorHandler);
		const authMiddleware = createTestAuthMiddleware(() => customer);
		testApp.route(
			"/api/checkout",
			createCheckoutRoute({ service: checkoutSvc, authMiddleware }),
		);
		testApp.route(
			"/api",
			createPaymentsRoute({ service: midtransSvc, authMiddleware }),
		);
		testApp.route(
			"/api/webhooks",
			createWebhooksRoute({ service: webhookSvc }),
		);

		// Order 1: -A1 expires after -A2 is generated -> order stays pending_payment; then -A2 expires -> stock & voucher released
		const order1Res = await testApp.request("/api/checkout", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": `whm-idem-1-${suffix}`,
			},
			body: JSON.stringify({
				shippingAddress: {
					recipientName: "Bagas Prakoso",
					recipientPhone: "081399900011",
					addressLine: "Jl. Menteng Raya No. 1",
					rajaongkirSubdistrictId: 17545,
					provinceName: "DKI Jakarta",
					cityName: "Jakarta Pusat",
					districtName: "Menteng",
					subdistrictName: "Menteng",
					postalCode: "10340",
				},
				items: [{ variantId: variantRow.id, quantity: 2 }],
				courierCode: "jne",
				courierService: "REG",
				voucherCode,
			}),
		});
		assert.equal(order1Res.status, 201);
		const order1Body = (await order1Res.json()) as CheckoutResponse;
		createdOrderIds.push(order1Body.order.id);
		const attempt1Id = order1Body.order.payment?.midtransOrderId ?? "";
		trackedMidtransOrderIds.push(attempt1Id);

		const retryRes = await testApp.request(
			`/api/orders/${order1Body.order.id}/retry-payment`,
			{ method: "POST" },
		);
		assert.equal(retryRes.status, 201);
		const retryBody = (await retryRes.json()) as RetryPaymentResponse;
		const attempt2Id = retryBody.payment.midtransOrderId;
		trackedMidtransOrderIds.push(attempt2Id);

		// Expire -A1 while -A2 is active -> -A1 closed, order & reserved stock untouched
		const expire1Res = await testApp.request("/api/webhooks/midtrans", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				order_id: attempt1Id,
				status_code: "202",
				gross_amount: "1375000.00",
				transaction_status: "expire",
				signature_key: computeMidtransSignature({
					orderId: attempt1Id,
					statusCode: "202",
					grossAmount: "1375000.00",
					secretKey: sigKey,
				}),
			}),
		});
		assert.equal(expire1Res.status, 200);
		const expire1Body = (await expire1Res.json()) as MidtransWebhookResponse;
		assert.equal(expire1Body.action, "payment_attempt_closed");

		const [variantAfterExpire1] = await db
			.select()
			.from(productVariants)
			.where(eq(productVariants.id, variantRow.id));
		assert.equal(variantAfterExpire1.reservedQuantity, 2);

		// Expire -A2 (no active attempt remains) -> order cancelled, stock released, voucher usedCount restored
		const expire2Res = await testApp.request("/api/webhooks/midtrans", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				order_id: attempt2Id,
				status_code: "202",
				gross_amount: "1375000.00",
				transaction_status: "expire",
				signature_key: computeMidtransSignature({
					orderId: attempt2Id,
					statusCode: "202",
					grossAmount: "1375000.00",
					secretKey: sigKey,
				}),
			}),
		});
		assert.equal(expire2Res.status, 200);
		const expire2Body = (await expire2Res.json()) as MidtransWebhookResponse;
		assert.equal(expire2Body.action, "cancelled");

		const [variantAfterExpire2] = await db
			.select()
			.from(productVariants)
			.where(eq(productVariants.id, variantRow.id));
		assert.equal(variantAfterExpire2.stockQuantity, 6);
		assert.equal(variantAfterExpire2.reservedQuantity, 0);

		const [cancelledOrder] = await db
			.select()
			.from(orders)
			.where(eq(orders.id, order1Body.order.id));
		assert.equal(cancelledOrder.orderStatus, "cancelled");
		assert.equal(cancelledOrder.paymentStatus, "expired");

		const [restoredVoucher] = await db
			.select()
			.from(vouchers)
			.where(eq(vouchers.id, voucherRow.id));
		assert.equal(restoredVoucher.usedCount, 0);

		const releaseMovements = await db
			.select()
			.from(stockMovements)
			.where(
				and(
					eq(stockMovements.referenceId, order1Body.order.id),
					eq(stockMovements.movementType, "release"),
				),
			);
		assert.equal(releaseMovements.length, 1);
		assert.equal(releaseMovements[0]?.quantityDelta, 2);

		// Order 2: capture (fraud_status = challenge) -> fraud_review -> capture (accept) -> paid & stock committed
		const order2Res = await testApp.request("/api/checkout", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": `whm-idem-2-${suffix}`,
			},
			body: JSON.stringify({
				shippingAddress: {
					recipientName: "Bagas Prakoso",
					recipientPhone: "081399900011",
					addressLine: "Jl. Menteng Raya No. 1",
					rajaongkirSubdistrictId: 17545,
					provinceName: "DKI Jakarta",
					cityName: "Jakarta Pusat",
					districtName: "Menteng",
					subdistrictName: "Menteng",
					postalCode: "10340",
				},
				items: [{ variantId: variantRow.id, quantity: 1 }],
				courierCode: "jne",
				courierService: "REG",
			}),
		});
		assert.equal(order2Res.status, 201);
		const order2Body = (await order2Res.json()) as CheckoutResponse;
		createdOrderIds.push(order2Body.order.id);
		const order2AttemptId = order2Body.order.payment?.midtransOrderId ?? "";
		trackedMidtransOrderIds.push(order2AttemptId);

		const challengeRes = await testApp.request("/api/webhooks/midtrans", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				order_id: order2AttemptId,
				status_code: "201",
				gross_amount: "725000.00",
				transaction_status: "capture",
				fraud_status: "challenge",
				payment_type: "credit_card",
				signature_key: computeMidtransSignature({
					orderId: order2AttemptId,
					statusCode: "201",
					grossAmount: "725000.00",
					secretKey: sigKey,
				}),
			}),
		});
		assert.equal(challengeRes.status, 200);
		const challengeBody =
			(await challengeRes.json()) as MidtransWebhookResponse;
		assert.equal(challengeBody.action, "fraud_review");

		const [fraudReviewOrder] = await db
			.select()
			.from(orders)
			.where(eq(orders.id, order2Body.order.id));
		assert.equal(fraudReviewOrder.orderStatus, "fraud_review");

		const acceptRes = await testApp.request("/api/webhooks/midtrans", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				order_id: order2AttemptId,
				status_code: "200",
				gross_amount: "725000.00",
				transaction_status: "capture",
				fraud_status: "accept",
				payment_type: "credit_card",
				signature_key: computeMidtransSignature({
					orderId: order2AttemptId,
					statusCode: "200",
					grossAmount: "725000.00",
					secretKey: sigKey,
				}),
			}),
		});
		assert.equal(acceptRes.status, 200);
		const acceptBody = (await acceptRes.json()) as MidtransWebhookResponse;
		assert.equal(acceptBody.action, "settled");

		const [finalVariant] = await db
			.select()
			.from(productVariants)
			.where(eq(productVariants.id, variantRow.id));
		assert.equal(finalVariant.stockQuantity, 5);
		assert.equal(finalVariant.reservedQuantity, 0);
	} finally {
		if (trackedMidtransOrderIds.length > 0) {
			await db
				.delete(paymentWebhookLogs)
				.where(
					inArray(paymentWebhookLogs.midtransOrderId, trackedMidtransOrderIds),
				);
		}
		if (createdOrderIds.length > 0) {
			await db
				.delete(stockMovements)
				.where(inArray(stockMovements.referenceId, createdOrderIds));
			await db
				.delete(payments)
				.where(inArray(payments.orderId, createdOrderIds));
			await db
				.delete(shipments)
				.where(inArray(shipments.orderId, createdOrderIds));
			await db.delete(orders).where(inArray(orders.id, createdOrderIds));
		}
		if (createdVoucherIds.length > 0) {
			await db.delete(vouchers).where(inArray(vouchers.id, createdVoucherIds));
		}
		if (createdVariantIds.length > 0) {
			await db
				.delete(productVariants)
				.where(inArray(productVariants.id, createdVariantIds));
		}
		if (createdProductIds.length > 0) {
			await db.delete(products).where(inArray(products.id, createdProductIds));
		}
		if (createdCategoryIds.length > 0) {
			await db
				.delete(categories)
				.where(inArray(categories.id, createdCategoryIds));
		}
		if (createdUserIds.length > 0) {
			await db.delete(users).where(inArray(users.id, createdUserIds));
		}
	}
});
