import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { inArray } from "drizzle-orm";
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
import { shipments } from "@/db/schema/logistics";
import { orderItems, orders, returnRequests } from "@/db/schema/orders";
import type { Role } from "@/lib/auth-access";
import {
	toAdminReturnsQuery,
	validateAdminReturnsSearch,
} from "@/lib/params/admin-returns";
import { orderReturnsQueryOptions, returnKeys } from "@/lib/queries/returns";
import { app as mainApp } from "@/server/app";
import { type AuthEnv, requireRole } from "@/server/middleware/auth";
import {
	ApiDomainError,
	errorHandler,
} from "@/server/middleware/error-handler";
import { createReturnsRoute } from "@/server/routes/returns";
import { createReturnsService } from "@/server/services/returns.service";
import type {
	CreateReturnRequestPersistenceInput,
	ExchangeOutboundShipmentCreateInput,
	ReturnsExchangeShipmentRecord,
	ReturnsOrderItemRecord,
	ReturnsOrderRecord,
	ReturnsOutboundShipmentRecord,
	ReturnsRecord,
	ReturnsRepository,
	ReturnsVariantRecord,
} from "@/server/types/returns";
import {
	ADMIN_RETURNS_TAB_MAP,
	type AdminReturnsQuery,
	adminReturnsQuerySchema,
	createRmaRequestSchema,
	NON_REAPPLYABLE_RMA_STATUSES,
	qcRmaInspectionSchema,
	reviewRmaRequestSchema,
	shipBackRmaSchema,
} from "@/shared/schemas/returns";

const OWNER_ID = "00000000-0000-4000-8000-000000000011";
const OTHER_USER_ID = "00000000-0000-4000-8000-000000000099";
const CS_USER_ID = "00000000-0000-4000-8000-000000000022";
const WAREHOUSE_USER_ID = "00000000-0000-4000-8000-000000000033";
const ADMIN_USER_ID = "00000000-0000-4000-8000-000000000044";

const ORDER_ID = "44444444-4444-4444-8444-444444444444";
const ORDER_ITEM_ID = "11111111-1111-4111-8111-111111111111";
const PRODUCT_ID = "99999999-9999-4999-8999-999999999999";
const OTHER_PRODUCT_ID = "88888888-8888-4888-8888-888888888888";
const VARIANT_M_ID = "22222222-2222-4222-8222-222222222222";
const VARIANT_L_ID = "33333333-3333-4333-8333-333333333333";
const VARIANT_XL_OOS_ID = "55555555-5555-4555-8555-555555555555";
const OTHER_PRODUCT_VARIANT_ID = "77777777-7777-4777-8777-777777777777";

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
			id: "00000000-0000-4000-8000-000000000088",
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

interface StockMovementLog {
	variantId: string;
	movementType: "reserve" | "release" | "commit" | "return_restock";
	quantityDelta: number;
	referenceType: string;
	referenceId: string;
	actorId: string;
	notes: string;
}

function createInMemoryReturnsRepository(params?: {
	order?: ReturnsOrderRecord | null;
	outboundShipment?: ReturnsOutboundShipmentRecord | null;
	orderItems?: ReturnsOrderItemRecord[];
	variants?: ReturnsVariantRecord[];
	initialReturns?: ReturnsRecord[];
}) {
	const order =
		params?.order !== undefined
			? params.order
			: ({
					id: ORDER_ID,
					orderNumber: "INV-261128-ABCD1234",
					userId: OWNER_ID,
					orderStatus: "delivered",
					shippingAddressSnapshot: {
						recipientName: "Raka Pratama",
						recipientPhone: "081234567890",
						addressLine: "Jl. Sudirman Kav 52-53",
						rajaongkirSubdistrictId: 5779,
						provinceName: "DKI Jakarta",
						cityName: "Jakarta Selatan",
						districtName: "Kebayoran Baru",
						subdistrictName: "Senayan",
						postalCode: "12190",
					},
				} satisfies ReturnsOrderRecord);

	const outboundShipment =
		params?.outboundShipment !== undefined
			? params.outboundShipment
			: ({
					id: "66666666-6666-4666-8666-666666666666",
					orderId: ORDER_ID,
					originSubdistrictId: 5779,
					destinationSubdistrictId: 5779,
					courierCode: "jne",
					courierService: "REG",
					etd: "1-2 hari",
					deliveredAt: new Date("2026-11-29T10:00:00.000Z"),
				} satisfies ReturnsOutboundShipmentRecord);

	const orderItemsList: ReturnsOrderItemRecord[] = params?.orderItems ?? [
		{
			id: ORDER_ITEM_ID,
			orderId: ORDER_ID,
			variantId: VARIANT_M_ID,
			skuSnapshot: "NOC-COAT-BLK-M",
			productNameSnapshot: "Double-Faced Wool Overcoat",
			colorSnapshot: "Obsidian Black",
			sizeSnapshot: "M",
			unitPriceIdr: 900_000,
			quantity: 1,
			subtotalIdr: 900_000,
		},
	];

	const variantsList: ReturnsVariantRecord[] = params?.variants ?? [
		{
			id: VARIANT_M_ID,
			productId: PRODUCT_ID,
			sku: "NOC-COAT-BLK-M",
			colorName: "Obsidian Black",
			colorHex: "#121212",
			sizeLabel: "M",
			sizeSortOrder: 2,
			priceIdr: 900_000,
			stockQuantity: 4,
			reservedQuantity: 0,
			weightGrams: 750,
			lengthCm: 35,
			widthCm: 28,
			heightCm: 8,
			isActive: true,
		},
		{
			id: VARIANT_L_ID,
			productId: PRODUCT_ID,
			sku: "NOC-COAT-BLK-L",
			colorName: "Obsidian Black",
			colorHex: "#121212",
			sizeLabel: "L",
			sizeSortOrder: 3,
			priceIdr: 900_000,
			stockQuantity: 3,
			reservedQuantity: 1,
			weightGrams: 780,
			lengthCm: 35,
			widthCm: 28,
			heightCm: 8,
			isActive: true,
		},
		{
			id: VARIANT_XL_OOS_ID,
			productId: PRODUCT_ID,
			sku: "NOC-COAT-BLK-XL",
			colorName: "Obsidian Black",
			colorHex: "#121212",
			sizeLabel: "XL",
			sizeSortOrder: 4,
			priceIdr: 900_000,
			stockQuantity: 1,
			reservedQuantity: 1,
			weightGrams: 810,
			lengthCm: 35,
			widthCm: 28,
			heightCm: 8,
			isActive: true,
		},
		{
			id: OTHER_PRODUCT_VARIANT_ID,
			productId: OTHER_PRODUCT_ID,
			sku: "NOC-SHIRT-IVR-M",
			colorName: "Ivory",
			colorHex: "#F4F1EA",
			sizeLabel: "M",
			sizeSortOrder: 2,
			priceIdr: 450_000,
			stockQuantity: 10,
			reservedQuantity: 0,
			weightGrams: 300,
			lengthCm: 30,
			widthCm: 22,
			heightCm: 4,
			isActive: true,
		},
	];

	const returnsStore: ReturnsRecord[] = [...(params?.initialReturns ?? [])];
	const exchangeShipmentsStore: ReturnsExchangeShipmentRecord[] = [];
	const stockMovementLogs: StockMovementLog[] = [];

	const repository: ReturnsRepository = {
		async findOrderById(id) {
			return order && order.id === id ? order : null;
		},
		async findOrdersByIds(ids) {
			if (!order || !ids.includes(order.id)) return [];
			return [{ id: order.id, orderNumber: order.orderNumber }];
		},
		async findOutboundShipmentByOrderId(orderId) {
			return outboundShipment && outboundShipment.orderId === orderId
				? outboundShipment
				: null;
		},
		async findOrderItemsByOrderId(orderId) {
			return orderItemsList.filter((i) => i.orderId === orderId);
		},
		async findOrderItemsByIds(ids) {
			return orderItemsList.filter((i) => ids.includes(i.id));
		},
		async findOrderItemById(id) {
			return orderItemsList.find((i) => i.id === id) ?? null;
		},
		async findVariantsByIds(ids) {
			return variantsList.filter((v) => ids.includes(v.id));
		},
		async findSiblingVariantsByProductIds(productIds) {
			return variantsList.filter(
				(v) => v.isActive && productIds.includes(v.productId),
			);
		},
		async findReturnById(returnId) {
			return returnsStore.find((r) => r.id === returnId) ?? null;
		},
		async findReturnsByOrderId(orderId) {
			return returnsStore
				.filter((r) => r.orderId === orderId)
				.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
		},
		async findExchangeShipmentsByReturnIds(returnIds) {
			return exchangeShipmentsStore.filter(
				(s) => s.returnRequestId && returnIds.includes(s.returnRequestId),
			);
		},
		async listAdminReturns(query: AdminReturnsQuery) {
			const filtered = returnsStore.filter((r) => {
				if (query.status && r.status !== query.status) return false;
				if (query.requestType && r.requestType !== query.requestType)
					return false;
				return true;
			});
			const offset = (query.page - 1) * query.limit;
			return {
				rows: filtered.slice(offset, offset + query.limit),
				total: filtered.length,
			};
		},
		async createReturnRequest(input: CreateReturnRequestPersistenceInput) {
			const existing = returnsStore.find(
				(r) =>
					r.orderItemId === input.orderItemId &&
					(NON_REAPPLYABLE_RMA_STATUSES as readonly string[]).includes(
						r.status,
					),
			);
			if (existing) {
				throw new ApiDomainError(409, {
					code: "DUPLICATE_ACTIVE_RMA",
					message: `Item ini sudah memiliki pengajuan retur aktif (${existing.rmaNumber}).`,
				});
			}

			const created: ReturnsRecord = {
				id: crypto.randomUUID(),
				rmaNumber: input.rmaNumber,
				orderId: input.orderId,
				orderItemId: input.orderItemId,
				userId: input.userId,
				requestType: input.requestType,
				reasonCode: input.reasonCode,
				reasonDetail: input.reasonDetail,
				replacementVariantId: input.replacementVariantId,
				evidenceUrls: input.evidenceUrls,
				status: "requested",
				returnCourier: null,
				returnAwb: null,
				refundAmountIdr: input.refundAmountIdr,
				qcNotes: null,
				reviewedBy: null,
				createdAt: input.now,
				updatedAt: input.now,
			};
			returnsStore.push(created);
			return created;
		},
		async updateShipBack({ returnId, returnCourier, returnAwb, now }) {
			const rma = returnsStore.find((r) => r.id === returnId);
			if (!rma) {
				throw new ApiDomainError(404, {
					code: "RMA_NOT_FOUND",
					message: "Tiket retur tidak ditemukan.",
				});
			}
			if (rma.status !== "approved") {
				throw new ApiDomainError(409, {
					code: "INVALID_RMA_STATUS",
					message: `Invalid status ${rma.status}`,
				});
			}
			rma.returnCourier = returnCourier;
			rma.returnAwb = returnAwb;
			rma.status = "item_shipped_back";
			rma.updatedAt = now;
			return rma;
		},
		async switchExchangeToRefund({ returnId, refundAmountIdr, now }) {
			const rma = returnsStore.find((r) => r.id === returnId);
			if (!rma) {
				throw new ApiDomainError(404, {
					code: "RMA_NOT_FOUND",
					message: "Tiket retur tidak ditemukan.",
				});
			}
			if (rma.status !== "requested") {
				throw new ApiDomainError(409, {
					code: "INVALID_RMA_STATUS",
					message: `Invalid status ${rma.status}`,
				});
			}
			rma.requestType = "refund";
			rma.replacementVariantId = null;
			rma.refundAmountIdr = refundAmountIdr;
			rma.updatedAt = now;
			return rma;
		},
		async approveReturnWithSoftReserve({ returnId, reviewerId, notes, now }) {
			const rma = returnsStore.find((r) => r.id === returnId);
			if (!rma) {
				throw new ApiDomainError(404, {
					code: "RMA_NOT_FOUND",
					message: "Tiket retur tidak ditemukan.",
				});
			}
			if (rma.status !== "requested") {
				throw new ApiDomainError(409, {
					code: "INVALID_RMA_STATUS",
					message: `Invalid status ${rma.status}`,
				});
			}

			if (rma.requestType === "size_exchange") {
				const variant = variantsList.find(
					(v) => v.id === rma.replacementVariantId,
				);
				const available = variant
					? variant.stockQuantity - variant.reservedQuantity
					: 0;
				if (!variant?.isActive || available < 1) {
					throw new ApiDomainError(409, {
						code: "REPLACEMENT_OUT_OF_STOCK",
						message:
							"Stok varian pengganti kosong. Tawarkan pembeli untuk beralih ke jalur refund.",
						details: { offerRefundSwitch: true },
					});
				}
				variant.reservedQuantity += 1;
				stockMovementLogs.push({
					variantId: variant.id,
					movementType: "reserve",
					quantityDelta: -1,
					referenceType: "return",
					referenceId: rma.id,
					actorId: reviewerId,
					notes: `RMA soft-reserve (${rma.rmaNumber})`,
				});
			}

			rma.status = "approved";
			rma.reviewedBy = reviewerId;
			rma.qcNotes = notes ?? rma.qcNotes;
			rma.updatedAt = now;
			return rma;
		},
		async rejectReturnRequest({ returnId, reviewerId, notes, now }) {
			const rma = returnsStore.find((r) => r.id === returnId);
			if (!rma) {
				throw new ApiDomainError(404, {
					code: "RMA_NOT_FOUND",
					message: "Tiket retur tidak ditemukan.",
				});
			}
			if (rma.status !== "requested") {
				throw new ApiDomainError(409, {
					code: "INVALID_RMA_STATUS",
					message: `Invalid status ${rma.status}`,
				});
			}
			rma.status = "rejected";
			rma.reviewedBy = reviewerId;
			rma.qcNotes = notes;
			rma.updatedAt = now;
			return rma;
		},
		async completeQcInspection({
			returnId,
			reviewerId,
			qcResult,
			qcNotes,
			restockReturnedItem,
			exchangeShipmentInput,
			now,
		}) {
			const rma = returnsStore.find((r) => r.id === returnId);
			if (!rma) {
				throw new ApiDomainError(404, {
					code: "RMA_NOT_FOUND",
					message: "Tiket retur tidak ditemukan.",
				});
			}
			if (rma.status !== "item_shipped_back") {
				throw new ApiDomainError(409, {
					code: "INVALID_RMA_STATUS",
					message: `Invalid status ${rma.status}`,
				});
			}
			const item = orderItemsList.find((i) => i.id === rma.orderItemId);
			if (!item) {
				throw new ApiDomainError(404, {
					code: "ORDER_ITEM_NOT_FOUND",
					message: "Order item missing",
				});
			}

			if (qcResult === "qc_failed") {
				if (rma.requestType === "size_exchange" && rma.replacementVariantId) {
					const rep = variantsList.find(
						(v) => v.id === rma.replacementVariantId,
					);
					if (rep && rep.reservedQuantity > 0) {
						rep.reservedQuantity -= 1;
					}
					stockMovementLogs.push({
						variantId: rma.replacementVariantId,
						movementType: "release",
						quantityDelta: 1,
						referenceType: "return",
						referenceId: rma.id,
						actorId: reviewerId,
						notes: `RMA soft-reserve released on QC fail (${rma.rmaNumber})`,
					});
				}
				rma.status = "qc_failed";
				rma.qcNotes = qcNotes;
				rma.reviewedBy = reviewerId;
				rma.updatedAt = now;
				return { returnRecord: rma, exchangeShipment: null };
			}

			if (restockReturnedItem) {
				const orig = variantsList.find((v) => v.id === item.variantId);
				if (orig) orig.stockQuantity += 1;
				stockMovementLogs.push({
					variantId: item.variantId,
					movementType: "return_restock",
					quantityDelta: 1,
					referenceType: "return",
					referenceId: rma.id,
					actorId: reviewerId,
					notes: `RMA return restock (${rma.rmaNumber})`,
				});
			}

			if (rma.requestType === "refund") {
				rma.status = "qc_passed";
				rma.qcNotes = qcNotes ?? rma.qcNotes;
				rma.reviewedBy = reviewerId;
				rma.updatedAt = now;
				return { returnRecord: rma, exchangeShipment: null };
			}

			const rep = variantsList.find((v) => v.id === rma.replacementVariantId);
			assert.ok(rep);
			rep.stockQuantity -= 1;
			rep.reservedQuantity -= 1;
			stockMovementLogs.push({
				variantId: rep.id,
				movementType: "commit",
				quantityDelta: -1,
				referenceType: "return",
				referenceId: rma.id,
				actorId: reviewerId,
				notes: `RMA size exchange committed (${rma.rmaNumber})`,
			});

			const shipInput =
				exchangeShipmentInput as ExchangeOutboundShipmentCreateInput;
			const createdShipment: ReturnsExchangeShipmentRecord = {
				id: crypto.randomUUID(),
				returnRequestId: rma.id,
				direction: "exchange_outbound",
				shipmentStatus: shipInput.awbNumber ? "in_transit" : "preparing",
				courierCode: shipInput.courierCode,
				courierService: shipInput.courierService,
				awbNumber: shipInput.awbNumber,
				shippedAt: shipInput.awbNumber ? now : null,
				deliveredAt: null,
			};
			exchangeShipmentsStore.push(createdShipment);

			rma.status = "exchange_shipped";
			rma.qcNotes = qcNotes ?? rma.qcNotes;
			rma.reviewedBy = reviewerId;
			rma.updatedAt = now;

			return { returnRecord: rma, exchangeShipment: createdShipment };
		},
	};

	return {
		repository,
		returnsStore,
		variantsList,
		exchangeShipmentsStore,
		stockMovementLogs,
	};
}

function buildTestReturnsApp(params: {
	actorId: string;
	actorRole: Role;
	nowIso?: string;
	repository: ReturnsRepository;
}) {
	const fixedNow = new Date(params.nowIso ?? "2026-12-02T10:00:00.000Z");
	const service = createReturnsService({
		repository: params.repository,
		now: () => fixedNow,
		generateRmaNumber: () => "RMA-261202-TEST0001",
	});

	const actorMw = createTestAuthMiddleware(params.actorId, params.actorRole);
	const withActor =
		(roles: Role[]): MiddlewareHandler<AuthEnv> =>
		async (c, next) => {
			let res: Response | undefined;
			await actorMw(c, async () => {
				const result = await requireRole(roles)(c, next);
				if (result instanceof Response) {
					res = result;
				}
			});
			if (res) return res;
		};

	const route = createReturnsRoute({
		service,
		customerAuthMiddleware: withActor(["customer"]),
		orderReadAuthMiddleware: withActor([
			"customer",
			"cs_staff",
			"warehouse_staff",
		]),
		staffReadAuthMiddleware: withActor(["cs_staff", "warehouse_staff"]),
		csReviewAuthMiddleware: withActor(["cs_staff"]),
		qcAuthMiddleware: withActor(["warehouse_staff"]),
	});

	const app = new Hono();
	app.onError(errorHandler);
	const mounted = app.route("/api", route);
	return { app: mounted, client: testClient(mounted).api };
}

test("TASK-403: Zod schemas validate size_exchange, refund, other reasonDetail, reject notes, and QC failure notes", () => {
	const validExchange = createRmaRequestSchema.safeParse({
		orderItemId: ORDER_ITEM_ID,
		requestType: "size_exchange",
		reasonCode: "size_too_small",
		reasonDetail: "Bahu terlalu sempit",
		replacementVariantId: VARIANT_L_ID,
		evidenceUrls: ["https://ik.imagekit.io/noctura/returns/hangtag.jpg"],
	});
	assert.equal(validExchange.success, true);

	const missingReplacement = createRmaRequestSchema.safeParse({
		orderItemId: ORDER_ITEM_ID,
		requestType: "size_exchange",
		reasonCode: "size_too_small",
		replacementVariantId: null,
		evidenceUrls: ["https://ik.imagekit.io/noctura/returns/hangtag.jpg"],
	});
	assert.equal(missingReplacement.success, false);

	const refundWithReplacement = createRmaRequestSchema.safeParse({
		orderItemId: ORDER_ITEM_ID,
		requestType: "refund",
		reasonCode: "defect",
		replacementVariantId: VARIANT_L_ID,
		evidenceUrls: ["https://ik.imagekit.io/noctura/returns/hangtag.jpg"],
	});
	assert.equal(refundWithReplacement.success, false);

	const otherWithoutDetail = createRmaRequestSchema.safeParse({
		orderItemId: ORDER_ITEM_ID,
		requestType: "refund",
		reasonCode: "other",
		reasonDetail: "pendek",
		evidenceUrls: ["https://ik.imagekit.io/noctura/returns/hangtag.jpg"],
	});
	assert.equal(otherWithoutDetail.success, false);

	assert.equal(
		shipBackRmaSchema.safeParse({
			returnCourier: "JNE",
			returnAwb: "JNE-99887766",
		}).success,
		true,
	);
	assert.equal(
		reviewRmaRequestSchema.safeParse({ action: "reject", notes: "ok" }).success,
		false,
	);
	assert.equal(
		qcRmaInspectionSchema.safeParse({ qcResult: "qc_failed" }).success,
		false,
	);
});

test("TASK-403: rejects RMA submission outside H+7 window or non-delivered orders with informative message", async () => {
	const { repository } = createInMemoryReturnsRepository();

	// 8 days after deliveredAt (2026-11-29 -> 2026-12-07)
	const expiredApp = buildTestReturnsApp({
		actorId: OWNER_ID,
		actorRole: "customer",
		nowIso: "2026-12-07T10:00:00.000Z",
		repository,
	});

	const expiredRes = await expiredApp.client.orders[":id"].returns.$post({
		param: { id: ORDER_ID },
		json: {
			orderItemId: ORDER_ITEM_ID,
			requestType: "size_exchange",
			reasonCode: "size_too_small",
			replacementVariantId: VARIANT_L_ID,
			evidenceUrls: ["https://ik.imagekit.io/noctura/returns/hangtag.jpg"],
		},
	});
	assert.equal(expiredRes.status, 400);
	const expiredBody = (await expiredRes.json()) as {
		error: { code: string; message: string };
	};
	assert.equal(expiredBody.error.code, "RETURN_WINDOW_EXPIRED");
	assert.match(expiredBody.error.message, /H\+7/i);

	// Non-delivered order
	const shippedRepo = createInMemoryReturnsRepository({
		order: {
			id: ORDER_ID,
			orderNumber: "INV-261128-SHIP01",
			userId: OWNER_ID,
			orderStatus: "shipped",
			shippingAddressSnapshot: {
				recipientName: "Raka",
				recipientPhone: "081234567890",
				addressLine: "Jl. Sudirman",
				rajaongkirSubdistrictId: 5779,
				provinceName: "DKI Jakarta",
				cityName: "Jakarta Selatan",
				districtName: "Kebayoran Baru",
				subdistrictName: "Senayan",
				postalCode: "12190",
			},
		},
	});
	const shippedApp = buildTestReturnsApp({
		actorId: OWNER_ID,
		actorRole: "customer",
		repository: shippedRepo.repository,
	});
	const shippedRes = await shippedApp.client.orders[":id"].returns.$post({
		param: { id: ORDER_ID },
		json: {
			orderItemId: ORDER_ITEM_ID,
			requestType: "refund",
			reasonCode: "defect",
			evidenceUrls: ["https://ik.imagekit.io/noctura/returns/hangtag.jpg"],
		},
	});
	assert.equal(shippedRes.status, 400);
});

test("TASK-403: enforces ownership, product-match, OOS guard, and duplicate active RMA prevention", async () => {
	const { repository } = createInMemoryReturnsRepository();

	// Non-owner blocked
	const intruderApp = buildTestReturnsApp({
		actorId: OTHER_USER_ID,
		actorRole: "customer",
		repository,
	});
	const intruderRes = await intruderApp.client.orders[":id"].returns.$post({
		param: { id: ORDER_ID },
		json: {
			orderItemId: ORDER_ITEM_ID,
			requestType: "refund",
			reasonCode: "defect",
			evidenceUrls: ["https://ik.imagekit.io/noctura/returns/hangtag.jpg"],
		},
	});
	assert.equal(intruderRes.status, 403);

	const ownerApp = buildTestReturnsApp({
		actorId: OWNER_ID,
		actorRole: "customer",
		repository,
	});

	// Cross-product exchange rejected
	const mismatchRes = await ownerApp.client.orders[":id"].returns.$post({
		param: { id: ORDER_ID },
		json: {
			orderItemId: ORDER_ITEM_ID,
			requestType: "size_exchange",
			reasonCode: "size_too_small",
			replacementVariantId: OTHER_PRODUCT_VARIANT_ID,
			evidenceUrls: ["https://ik.imagekit.io/noctura/returns/hangtag.jpg"],
		},
	});
	assert.equal(mismatchRes.status, 400);

	// Out-of-stock replacement offers refund switch
	const oosRes = await ownerApp.client.orders[":id"].returns.$post({
		param: { id: ORDER_ID },
		json: {
			orderItemId: ORDER_ITEM_ID,
			requestType: "size_exchange",
			reasonCode: "size_too_small",
			replacementVariantId: VARIANT_XL_OOS_ID,
			evidenceUrls: ["https://ik.imagekit.io/noctura/returns/hangtag.jpg"],
		},
	});
	assert.equal(oosRes.status, 409);
	const oosBody = (await (oosRes as Response).json()) as {
		error: { code: string; details?: { offerRefundSwitch?: boolean } };
	};
	assert.equal(oosBody.error.code, "REPLACEMENT_OUT_OF_STOCK");
	assert.equal(oosBody.error.details?.offerRefundSwitch, true);

	// Valid size_exchange succeeds (201)
	const createdRes = await ownerApp.client.orders[":id"].returns.$post({
		param: { id: ORDER_ID },
		json: {
			orderItemId: ORDER_ITEM_ID,
			requestType: "size_exchange",
			reasonCode: "size_too_small",
			reasonDetail: "Bagian dada sempit",
			replacementVariantId: VARIANT_L_ID,
			evidenceUrls: ["https://ik.imagekit.io/noctura/returns/hangtag.jpg"],
		},
	});
	assert.equal(createdRes.status, 201);

	// Duplicate active RMA rejected (409)
	const dupRes = await ownerApp.client.orders[":id"].returns.$post({
		param: { id: ORDER_ID },
		json: {
			orderItemId: ORDER_ITEM_ID,
			requestType: "refund",
			reasonCode: "defect",
			evidenceUrls: ["https://ik.imagekit.io/noctura/returns/hangtag.jpg"],
		},
	});
	assert.equal(dupRes.status, 409);
});

test("TASK-403: full size_exchange lifecycle (submit -> CS soft-reserve -> ship-back -> warehouse QC passed -> restock + commit + exchange_outbound)", async () => {
	const {
		repository,
		variantsList,
		exchangeShipmentsStore,
		stockMovementLogs,
	} = createInMemoryReturnsRepository();

	const customerApp = buildTestReturnsApp({
		actorId: OWNER_ID,
		actorRole: "customer",
		repository,
	});
	const csApp = buildTestReturnsApp({
		actorId: CS_USER_ID,
		actorRole: "cs_staff",
		repository,
	});
	const warehouseApp = buildTestReturnsApp({
		actorId: WAREHOUSE_USER_ID,
		actorRole: "warehouse_staff",
		repository,
	});

	// 1. Customer submits size_exchange (M -> L)
	const createRes = await customerApp.client.orders[":id"].returns.$post({
		param: { id: ORDER_ID },
		json: {
			orderItemId: ORDER_ITEM_ID,
			requestType: "size_exchange",
			reasonCode: "size_too_small",
			reasonDetail: "Ingin tukar ke size L",
			replacementVariantId: VARIANT_L_ID,
			evidenceUrls: ["https://ik.imagekit.io/noctura/returns/hangtag.jpg"],
		},
	});
	assert.equal(createRes.status, 201);
	const { returnRequest: created } = (await createRes.json()) as {
		returnRequest: { id: string; rmaNumber: string; status: string };
	};
	assert.equal(created.status, "requested");

	// RBAC: customer & warehouse cannot review
	const custReviewRes = await customerApp.client.admin.returns[
		":id"
	].reviews.$patch({
		param: { id: created.id },
		json: { action: "approve" },
	});
	assert.equal(custReviewRes.status, 403);

	const whReviewRes = await warehouseApp.client.admin.returns[
		":id"
	].reviews.$patch({
		param: { id: created.id },
		json: { action: "approve" },
	});
	assert.equal(whReviewRes.status, 403);

	// 2. CS approves -> soft-reserves Size L (reservedQuantity: 1 -> 2)
	const approveRes = await csApp.client.admin.returns[":id"].reviews.$patch({
		param: { id: created.id },
		json: { action: "approve", notes: "Hangtag valid, stok tersedia." },
	});
	assert.equal(approveRes.status, 200);
	const variantLAfterApprove = variantsList.find((v) => v.id === VARIANT_L_ID);
	assert.equal(variantLAfterApprove?.reservedQuantity, 2);
	assert.equal(stockMovementLogs[0]?.movementType, "reserve");
	assert.equal(stockMovementLogs[0]?.quantityDelta, -1);
	assert.match(stockMovementLogs[0]?.notes ?? "", /RMA soft-reserve/);

	// 3. Customer submits ship-back AWB
	const shipBackRes = await customerApp.client.returns[":id"].shipment.$patch({
		param: { id: created.id },
		json: {
			returnCourier: "jne",
			returnAwb: "JNERETUR001",
		},
	});
	assert.equal(shipBackRes.status, 200);
	const afterShipBack = (await shipBackRes.json()) as {
		returnRequest: { status: string; returnAwb: string };
	};
	assert.equal(afterShipBack.returnRequest.status, "item_shipped_back");
	assert.equal(afterShipBack.returnRequest.returnAwb, "JNERETUR001");

	// RBAC: cs_staff cannot run warehouse QC
	const csQcRes = await csApp.client.admin.returns[":id"][
		"qc-inspections"
	].$patch({
		param: { id: created.id },
		json: { qcResult: "qc_passed", restockReturnedItem: true },
	});
	assert.equal(csQcRes.status, 403);

	// 4. Warehouse QC passed -> restock Size M (+1), commit Size L (stock 3->2, reserved 2->1), create exchange_outbound shipment
	const qcRes = await warehouseApp.client.admin.returns[":id"][
		"qc-inspections"
	].$patch({
		param: { id: created.id },
		json: {
			qcResult: "qc_passed",
			qcNotes: "Hangtag utuh, tidak ada noda.",
			restockReturnedItem: true,
			exchangeAwbNumber: "JNEEXCH8899",
		},
	});
	assert.equal(qcRes.status, 200);
	const qcBody = (await qcRes.json()) as {
		returnRequest: {
			status: string;
			exchangeShipment: {
				direction: string;
				shipmentStatus: string;
				awbNumber: string;
			} | null;
		};
	};

	assert.equal(qcBody.returnRequest.status, "exchange_shipped");
	assert.equal(
		qcBody.returnRequest.exchangeShipment?.direction,
		"exchange_outbound",
	);
	assert.equal(
		qcBody.returnRequest.exchangeShipment?.shipmentStatus,
		"in_transit",
	);
	assert.equal(qcBody.returnRequest.exchangeShipment?.awbNumber, "JNEEXCH8899");
	assert.equal(exchangeShipmentsStore.length, 1);

	const variantMAfterQc = variantsList.find((v) => v.id === VARIANT_M_ID);
	const variantLAfterQc = variantsList.find((v) => v.id === VARIANT_L_ID);
	assert.equal(variantMAfterQc?.stockQuantity, 5);
	assert.equal(variantLAfterQc?.stockQuantity, 2);
	assert.equal(variantLAfterQc?.reservedQuantity, 1);

	assert.deepEqual(
		stockMovementLogs.map((m) => m.movementType),
		["reserve", "return_restock", "commit"],
	);
});

test("TASK-403: CS approval offers refund switch when stock depleted after submit, and customer can switch to refund", async () => {
	const { repository, variantsList } = createInMemoryReturnsRepository();

	const customerApp = buildTestReturnsApp({
		actorId: OWNER_ID,
		actorRole: "customer",
		repository,
	});
	const csApp = buildTestReturnsApp({
		actorId: CS_USER_ID,
		actorRole: "cs_staff",
		repository,
	});

	const createRes = await customerApp.client.orders[":id"].returns.$post({
		param: { id: ORDER_ID },
		json: {
			orderItemId: ORDER_ITEM_ID,
			requestType: "size_exchange",
			reasonCode: "size_too_small",
			replacementVariantId: VARIANT_L_ID,
			evidenceUrls: ["https://ik.imagekit.io/noctura/returns/hangtag.jpg"],
		},
	});
	assert.equal(createRes.status, 201);
	const { returnRequest: created } = (await createRes.json()) as {
		returnRequest: { id: string };
	};

	// Simulate another checkout consuming the remaining available units of Size L
	const variantL = variantsList.find((v) => v.id === VARIANT_L_ID);
	assert.ok(variantL);
	variantL.reservedQuantity = variantL.stockQuantity;

	const approveRes = await csApp.client.admin.returns[":id"].reviews.$patch({
		param: { id: created.id },
		json: { action: "approve" },
	});
	assert.equal(approveRes.status, 409);
	const approveErr = (await (approveRes as Response).json()) as {
		error: { code: string; details?: { offerRefundSwitch?: boolean } };
	};
	assert.equal(approveErr.error.code, "REPLACEMENT_OUT_OF_STOCK");
	assert.equal(approveErr.error.details?.offerRefundSwitch, true);

	// Customer switches request to refund
	const switchRes = await customerApp.client.returns[":id"].resolution.$patch({
		param: { id: created.id },
	});
	assert.equal(switchRes.status, 200);
	const switched = (await switchRes.json()) as {
		returnRequest: {
			requestType: string;
			replacementVariantId: string | null;
			refundAmountIdr: number | null;
		};
	};
	assert.equal(switched.returnRequest.requestType, "refund");
	assert.equal(switched.returnRequest.replacementVariantId, null);
	assert.equal(switched.returnRequest.refundAmountIdr, 900_000);
});

test("TASK-403: qc_failed releases soft-reserved stock and admin role can execute both review and qc", async () => {
	const { repository, variantsList, stockMovementLogs } =
		createInMemoryReturnsRepository();

	const customerApp = buildTestReturnsApp({
		actorId: OWNER_ID,
		actorRole: "customer",
		repository,
	});
	const adminApp = buildTestReturnsApp({
		actorId: ADMIN_USER_ID,
		actorRole: "admin",
		repository,
	});

	const createRes = await customerApp.client.orders[":id"].returns.$post({
		param: { id: ORDER_ID },
		json: {
			orderItemId: ORDER_ITEM_ID,
			requestType: "size_exchange",
			reasonCode: "size_too_large",
			replacementVariantId: VARIANT_L_ID,
			evidenceUrls: ["https://ik.imagekit.io/noctura/returns/hangtag.jpg"],
		},
	});
	const { returnRequest: created } = (await createRes.json()) as {
		returnRequest: { id: string };
	};

	assert.equal(
		(
			await adminApp.client.admin.returns[":id"].reviews.$patch({
				param: { id: created.id },
				json: { action: "approve" },
			})
		).status,
		200,
	);
	assert.equal(
		variantsList.find((v) => v.id === VARIANT_L_ID)?.reservedQuantity,
		2,
	);

	assert.equal(
		(
			await customerApp.client.returns[":id"].shipment.$patch({
				param: { id: created.id },
				json: { returnCourier: "jnt", returnAwb: "JNT888111" },
			})
		).status,
		200,
	);

	const qcFailRes = await adminApp.client.admin.returns[":id"][
		"qc-inspections"
	].$patch({
		param: { id: created.id },
		json: {
			qcResult: "qc_failed",
			qcNotes: "Hangtag lepas dan terdapat noda tinta di kerah.",
			restockReturnedItem: false,
		},
	});
	assert.equal(qcFailRes.status, 200);
	const failedBody = (await qcFailRes.json()) as {
		returnRequest: { status: string };
	};
	assert.equal(failedBody.returnRequest.status, "qc_failed");
	assert.equal(
		variantsList.find((v) => v.id === VARIANT_L_ID)?.reservedQuantity,
		1,
	);
	assert.deepEqual(
		stockMovementLogs.map((m) => m.movementType),
		["reserve", "release"],
	);
});

test("TASK-403: query options key and mainApp route mounting require authentication", async () => {
	assert.deepEqual(returnKeys.byOrder(ORDER_ID), [
		"returns",
		"order",
		ORDER_ID,
	]);
	const opts = orderReturnsQueryOptions(ORDER_ID);
	assert.deepEqual(opts.queryKey, ["returns", "order", ORDER_ID]);

	const resGet = await mainApp.request(`/api/orders/${ORDER_ID}/returns`);
	assert.equal(resGet.status, 401);

	const resPost = await mainApp.request(`/api/orders/${ORDER_ID}/returns`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({}),
	});
	assert.equal(resPost.status, 401);

	const resAdmin = await mainApp.request("/api/admin/returns");
	assert.equal(resAdmin.status, 401);
});

test("TASK-603: Admin returns search params, tabs, and QC evidence schema validate cleanly", async () => {
	assert.deepEqual(ADMIN_RETURNS_TAB_MAP.requested, ["requested"]);
	assert.deepEqual(ADMIN_RETURNS_TAB_MAP.item_shipped_back, [
		"item_shipped_back",
	]);
	assert.deepEqual(ADMIN_RETURNS_TAB_MAP.completed, [
		"exchange_shipped",
		"refunded",
		"completed",
	]);

	const parsed = await validateAdminReturnsSearch["~standard"].validate({
		search: "  RMA-261202  ",
		tab: "item_shipped_back",
		requestType: "size_exchange",
		sort: "updated_desc",
		page: "2",
		limit: "50",
	});
	assert.equal("value" in parsed, true);
	if (!("value" in parsed)) return;

	const filter = toAdminReturnsQuery(parsed.value);
	assert.equal(filter.search, "RMA-261202");
	assert.equal(filter.tab, "item_shipped_back");
	assert.equal(filter.requestType, "size_exchange");
	assert.equal(filter.sort, "updated_desc");
	assert.equal(filter.page, 2);
	assert.equal(filter.limit, 50);

	assert.equal(
		adminReturnsQuerySchema.safeParse({
			tab: "qc_failed",
			search: "NOC-COAT",
			sort: "created_asc",
		}).success,
		true,
	);

	assert.equal(
		qcRmaInspectionSchema.safeParse({
			qcResult: "qc_failed",
			qcNotes: "Hangtag terlepas saat diperiksa di gudang.",
			qcEvidenceUrls: ["https://ik.imagekit.io/noctura/qc-fail-1.jpg"],
			restockReturnedItem: false,
		}).success,
		true,
	);
});

test("TASK-603: reviewReturnRequest and completeQcInspection automatically trigger RMA status emails", async () => {
	const { repository } = createInMemoryReturnsRepository();
	const sentEmails: Array<{ status: string; rmaNumber: string }> = [];

	const service = createReturnsService({
		repository: {
			...repository,
			async findOrderEmailContext() {
				return {
					orderNumber: "INV-261128-ABCD1234",
					customerEmail: "customer@noctura.test",
					customerName: "Raka Pratama",
				};
			},
		},
		emailOrchestrator: {
			onRmaStatusChanged: async (event) => {
				sentEmails.push({
					status: event.status,
					rmaNumber: event.rmaNumber,
				});
			},
		},
	});

	const created = await service.submitReturnRequest(
		ORDER_ID,
		{
			orderItemId: ORDER_ITEM_ID,
			requestType: "size_exchange",
			reasonCode: "size_too_small",
			replacementVariantId: VARIANT_L_ID,
			evidenceUrls: ["https://ik.imagekit.io/noctura/hangtag.jpg"],
		},
		{ id: OWNER_ID, role: "customer" },
	);

	await service.reviewReturnRequest(
		created.returnRequest.id,
		{ action: "approve", notes: "Disetujui CS." },
		{ id: CS_USER_ID, role: "cs_staff" },
	);

	await service.submitShipBack(
		created.returnRequest.id,
		{ returnCourier: "jne", returnAwb: "JNE990011" },
		{ id: OWNER_ID, role: "customer" },
	);

	await service.completeQcInspection(
		created.returnRequest.id,
		{
			qcResult: "qc_failed",
			qcNotes: "Terdapat noda pada bagian lengan.",
			qcEvidenceUrls: ["https://ik.imagekit.io/noctura/qc-noda.jpg"],
			restockReturnedItem: false,
		},
		{ id: WAREHOUSE_USER_ID, role: "warehouse_staff" },
	);

	// Allow non-blocking microtasks to settle
	await new Promise((resolve) => setTimeout(resolve, 20));

	assert.deepEqual(
		sentEmails.map((item) => item.status),
		["approved", "qc_failed"],
	);
});

test("TASK-603: DB integration verifies RMA queue filtering, soft-reserve, and qcEvidenceUrls persistence", async () => {
	const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
	const createdOrderIds: string[] = [];
	const createdProductIds: string[] = [];
	const createdVariantIds: string[] = [];
	const createdCategoryIds: string[] = [];
	const createdUserIds: string[] = [];
	const createdRmaIds: string[] = [];

	try {
		const [customer] = await db
			.insert(users)
			.values({
				name: `RMA Customer ${suffix}`,
				email: `rma-buyer-${suffix}@noctura.test`,
				role: "customer",
			})
			.returning({ id: users.id });
		createdUserIds.push(customer.id);

		const [staff] = await db
			.insert(users)
			.values({
				name: `RMA Staff ${suffix}`,
				email: `rma-staff-${suffix}@noctura.test`,
				role: "warehouse_staff",
			})
			.returning({ id: users.id });
		createdUserIds.push(staff.id);

		const [cat] = await db
			.insert(categories)
			.values({
				name: `RMA Category ${suffix}`,
				slug: `rma-category-${suffix}`,
				sortOrder: 1,
				isActive: true,
			})
			.returning({ id: categories.id });
		createdCategoryIds.push(cat.id);

		const [product] = await db
			.insert(products)
			.values({
				categoryId: cat.id,
				parentSku: `NOC-RMA-${suffix}`,
				name: `Tailored Blazer ${suffix}`,
				slug: `tailored-blazer-${suffix}`,
				brand: "Noctura",
				description: "Tailored blazer.",
				genderAudience: "women",
				basePriceIdr: 1_500_000,
				status: "published",
			})
			.returning({ id: products.id });
		createdProductIds.push(product.id);

		const [variantM, variantL] = await db
			.insert(productVariants)
			.values([
				{
					productId: product.id,
					sku: `NOC-RMA-M-${suffix}`,
					colorName: "Charcoal",
					colorHex: "#2F2F2F",
					sizeLabel: "M",
					sizeSortOrder: 2,
					priceIdr: 1_500_000,
					stockQuantity: 4,
					reservedQuantity: 0,
					weightGrams: 700,
					lengthCm: 38,
					widthCm: 28,
					heightCm: 8,
					isActive: true,
				},
				{
					productId: product.id,
					sku: `NOC-RMA-L-${suffix}`,
					colorName: "Charcoal",
					colorHex: "#2F2F2F",
					sizeLabel: "L",
					sizeSortOrder: 3,
					priceIdr: 1_500_000,
					stockQuantity: 3,
					reservedQuantity: 0,
					weightGrams: 720,
					lengthCm: 38,
					widthCm: 28,
					heightCm: 8,
					isActive: true,
				},
			])
			.returning({ id: productVariants.id, sku: productVariants.sku });
		createdVariantIds.push(variantM.id, variantL.id);

		const now = new Date();
		const [order] = await db
			.insert(orders)
			.values({
				orderNumber: `INV-RMA-${suffix.toUpperCase()}`.slice(0, 32),
				idempotencyKey: `idem-rma-${suffix}`,
				userId: customer.id,
				orderStatus: "delivered",
				paymentStatus: "paid",
				subtotalIdr: 1_500_000,
				discountIdr: 0,
				shippingCostIdr: 20_000,
				grandTotalIdr: 1_520_000,
				customerEmailSnapshot: `rma-buyer-${suffix}@noctura.test`,
				shippingAddressSnapshot: {
					recipientName: `RMA Buyer ${suffix}`,
					recipientPhone: "081234567890",
					addressLine: "Jl. Dharmawangsa No. 1",
					rajaongkirSubdistrictId: 151,
					provinceName: "DKI Jakarta",
					cityName: "Jakarta Selatan",
					districtName: "Kebayoran Baru",
					subdistrictName: "Pulo",
					postalCode: "12160",
				},
				reservedUntil: new Date(now.getTime() + 3600_000),
				paidAt: now,
			})
			.returning({ id: orders.id });
		createdOrderIds.push(order.id);

		const [item] = await db
			.insert(orderItems)
			.values({
				orderId: order.id,
				variantId: variantM.id,
				skuSnapshot: variantM.sku,
				productNameSnapshot: `Tailored Blazer ${suffix}`,
				colorSnapshot: "Charcoal",
				sizeSnapshot: "M",
				unitPriceIdr: 1_500_000,
				quantity: 1,
				subtotalIdr: 1_500_000,
				weightGramsSnapshot: 700,
				dimensionsCmSnapshot: { lengthCm: 38, widthCm: 28, heightCm: 8 },
			})
			.returning({ id: orderItems.id });

		await db.insert(shipments).values({
			orderId: order.id,
			direction: "outbound",
			originSubdistrictId: 100,
			destinationSubdistrictId: 151,
			courierCode: "jne",
			courierService: "REG",
			etd: "2-3 hari",
			actualWeightGrams: 700,
			volumetricWeightGrams: 1500,
			chargeableWeightGrams: 1500,
			shippingCostIdr: 20_000,
			shipmentStatus: "delivered",
			deliveredAt: now,
		});

		const service = createReturnsService({
			emailOrchestrator: {
				onRmaStatusChanged: async () => {},
			},
		});

		const submitted = await service.submitReturnRequest(
			order.id,
			{
				orderItemId: item.id,
				requestType: "size_exchange",
				reasonCode: "size_too_small",
				reasonDetail: "Bahu agak sempit, mohon tukar ke ukuran L.",
				replacementVariantId: variantL.id,
				evidenceUrls: ["https://ik.imagekit.io/noctura/hangtag-proof.jpg"],
			},
			{ id: customer.id, role: "customer" },
		);
		createdRmaIds.push(submitted.returnRequest.id);

		const queueRes = await service.listAdminReturns({
			tab: "requested",
			search: submitted.returnRequest.rmaNumber,
			sort: "created_desc",
			page: 1,
			limit: 20,
		});
		assert.equal(queueRes.items.length, 1);
		assert.ok(queueRes.tabCounts.requested >= 1);

		await service.reviewReturnRequest(
			submitted.returnRequest.id,
			{ action: "approve", notes: "Disetujui untuk tukar ukuran L." },
			{ id: staff.id, role: "cs_staff" },
		);

		await service.submitShipBack(
			submitted.returnRequest.id,
			{
				returnCourier: "jnt",
				returnAwb: `JNT${suffix.toUpperCase()}`.replace(/[^A-Z0-9]/g, ""),
			},
			{ id: customer.id, role: "customer" },
		);

		const qcProofUrl = "https://ik.imagekit.io/noctura/qc-failed-evidence.jpg";
		const qcFailed = await service.completeQcInspection(
			submitted.returnRequest.id,
			{
				qcResult: "qc_failed",
				qcNotes: "Hangtag terlepas dan bau parfum.",
				qcEvidenceUrls: [qcProofUrl],
				restockReturnedItem: false,
			},
			{ id: staff.id, role: "warehouse_staff" },
		);

		assert.equal(qcFailed.returnRequest.status, "qc_failed");
		assert.deepEqual(qcFailed.returnRequest.qcEvidenceUrls, [qcProofUrl]);
	} finally {
		if (createdRmaIds.length > 0) {
			await db
				.delete(returnRequests)
				.where(inArray(returnRequests.id, createdRmaIds));
		}
		if (createdVariantIds.length > 0) {
			await db
				.delete(stockMovements)
				.where(inArray(stockMovements.variantId, createdVariantIds));
		}
		if (createdOrderIds.length > 0) {
			await db
				.delete(shipments)
				.where(inArray(shipments.orderId, createdOrderIds));
			await db
				.delete(orderItems)
				.where(inArray(orderItems.orderId, createdOrderIds));
			await db.delete(orders).where(inArray(orders.id, createdOrderIds));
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
