import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { Hono, type MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { testClient } from "hono/testing";
import {
	getOrderStatusMeta,
	ORDER_STATUS_TAB_OPTIONS,
} from "@/components/orders/order-status-badge";
import { toOrdersListFilter, validateOrdersSearch } from "@/lib/params/orders";
import {
	orderDetailQueryOptions,
	orderKeys,
	ordersListQueryOptions,
} from "@/lib/queries/orders";
import { app as mainApp } from "@/server/app";
import { type AuthEnv, requireRole } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createOrdersRoute } from "@/server/routes/orders";
import type { OrderService } from "@/server/services/order.service";
import type { CheckoutOrderResponse } from "@/shared/schemas/checkout";
import {
	DEFAULT_ORDERS_LIMIT,
	evaluateReturnWindow,
	ORDER_STATUSES,
	orderIdParamsSchema,
	orderListQuerySchema,
} from "@/shared/schemas/orders";

function createTestAuthMiddleware(
	userId = "00000000-0000-4000-8000-000000000011",
	role: "customer" | "warehouse_staff" | "admin" = "customer",
): MiddlewareHandler<AuthEnv> {
	return async (c, next) => {
		c.set("user", {
			id: userId,
			email: "buyer@noctura.id",
			name: "Raka Pratama",
			phone: "081234567890",
			emailVerified: true,
			image: null,
			role,
			banned: false,
			banReason: null,
			banExpires: null,
			createdAt: new Date(),
			updatedAt: new Date(),
		} as AuthEnv["Variables"]["user"]);
		c.set("session", {
			id: "00000000-0000-4000-8000-000000000099",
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

function buildSampleOrder(
	overrides: Partial<CheckoutOrderResponse> = {},
): CheckoutOrderResponse {
	return {
		id: "44444444-4444-4444-8444-444444444444",
		orderNumber: "INV-261130-ABCD1234",
		idempotencyKey: "idem-key-1234",
		userId: "00000000-0000-4000-8000-000000000011",
		orderStatus: "delivered",
		paymentStatus: "paid",
		subtotalIdr: 900_000,
		discountIdr: 50_000,
		shippingCostIdr: 24_000,
		grandTotalIdr: 874_000,
		voucherId: null,
		voucherCodeSnapshot: "NOCTURA50",
		customerEmailSnapshot: "buyer@noctura.id",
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
		customerNotes: "Titip di resepsionis",
		reservedUntil: "2026-12-01T10:00:00.000Z",
		paidAt: "2026-11-25T10:05:00.000Z",
		completedAt: null,
		cancelledAt: null,
		cancelReason: null,
		createdAt: "2026-11-25T10:00:00.000Z",
		items: [
			{
				id: "11111111-1111-4111-8111-111111111111",
				variantId: "22222222-2222-4222-8222-222222222222",
				skuSnapshot: "NOC-COAT-BLK-M",
				productNameSnapshot: "Double-Faced Wool Overcoat",
				colorSnapshot: "Obsidian Black",
				sizeSnapshot: "M",
				unitPriceIdr: 900_000,
				quantity: 1,
				subtotalIdr: 900_000,
				weightGramsSnapshot: 750,
				dimensionsCmSnapshot: { lengthCm: 35, widthCm: 28, heightCm: 8 },
				imageUrl: "https://ik.imagekit.io/noctura/products/coat-black.jpg",
				productSlug: "double-faced-wool-overcoat",
			},
		],
		shipment: {
			id: "66666666-6666-4666-8666-666666666666",
			direction: "outbound",
			shipmentStatus: "delivered",
			originSubdistrictId: 5779,
			destinationSubdistrictId: 5779,
			courierCode: "jne",
			courierService: "REG",
			etd: "1-2 hari",
			actualWeightGrams: 750,
			volumetricWeightGrams: 750,
			chargeableWeightGrams: 750,
			shippingCostIdr: 24_000,
			awbNumber: "JNE1234567890",
			shippedAt: "2026-11-26T09:00:00.000Z",
			deliveredAt: "2026-11-28T14:00:00.000Z",
		},
		payment: {
			id: "77777777-7777-4777-8777-777777777777",
			midtransOrderId: "INV-261130-ABCD1234-A1",
			snapToken: "snap-token-xyz",
			snapRedirectUrl: "https://app.sandbox.midtrans.com/snap/v2/vtweb/xyz",
			grossAmountIdr: 874_000,
			midtransStatus: "settlement",
			expiresAt: "2026-12-01T10:00:00.000Z",
			paymentType: "bank_transfer",
			acquiringBank: "bca",
			vaNumber: "8077708123456789",
			settledAt: "2026-11-25T10:05:00.000Z",
		},
		...overrides,
	};
}

test("TASK-401: orderListQuerySchema validates defaults, coercion, and rejects invalid query params", () => {
	const emptyParsed = orderListQuerySchema.safeParse({});
	assert.equal(emptyParsed.success, true);
	if (emptyParsed.success) {
		assert.equal(emptyParsed.data.status, "all");
		assert.equal(emptyParsed.data.page, 1);
		assert.equal(emptyParsed.data.limit, DEFAULT_ORDERS_LIMIT);
	}

	const validCustom = orderListQuerySchema.safeParse({
		status: "processing",
		page: "3",
		limit: "20",
	});
	assert.equal(validCustom.success, true);
	if (validCustom.success) {
		assert.equal(validCustom.data.status, "processing");
		assert.equal(validCustom.data.page, 3);
		assert.equal(validCustom.data.limit, 20);
	}

	const invalidStatus = orderListQuerySchema.safeParse({ status: "bogus" });
	assert.equal(invalidStatus.success, false);

	const invalidPage = orderListQuerySchema.safeParse({ page: "0" });
	assert.equal(invalidPage.success, false);

	const unknownField = orderListQuerySchema.safeParse({ extra: "1" });
	assert.equal(unknownField.success, false);

	assert.equal(
		orderIdParamsSchema.safeParse({
			id: "44444444-4444-4444-8444-444444444444",
		}).success,
		true,
	);
	assert.equal(
		orderIdParamsSchema.safeParse({ id: "not-a-uuid" }).success,
		false,
	);
});

test("TASK-401: validateOrdersSearch and toOrdersListFilter normalize URL search params", () => {
	const cleanDefaults = validateOrdersSearch({
		status: "all",
		page: "1",
		limit: String(DEFAULT_ORDERS_LIMIT),
	});
	assert.deepEqual(cleanDefaults, {});

	const parsed = validateOrdersSearch({
		status: "shipped",
		page: "2",
		limit: "15",
	});
	assert.deepEqual(parsed, {
		status: "shipped",
		page: 2,
		limit: 15,
	});

	assert.deepEqual(toOrdersListFilter(parsed), {
		status: "shipped",
		page: 2,
		limit: 15,
	});

	const malformed = validateOrdersSearch({
		status: "invalid_tab",
		page: "-5",
		limit: "999",
	});
	assert.deepEqual(malformed, {});
	assert.deepEqual(toOrdersListFilter(malformed), {
		status: "all",
		page: 1,
		limit: DEFAULT_ORDERS_LIMIT,
	});
});

test("TASK-401: evaluateReturnWindow enforces delivered status and exact H+7 window", () => {
	const deliveredAt = new Date("2026-11-20T10:00:00.000Z");

	const day0 = evaluateReturnWindow(
		"delivered",
		deliveredAt,
		new Date("2026-11-20T10:00:00.000Z"),
	);
	assert.equal(day0.eligible, true);
	assert.equal(day0.remainingDays, 7);

	const day6 = evaluateReturnWindow(
		"delivered",
		deliveredAt.toISOString(),
		new Date("2026-11-26T12:00:00.000Z"),
	);
	assert.equal(day6.eligible, true);
	assert.equal(day6.remainingDays, 1);

	const exactDeadline = evaluateReturnWindow(
		"delivered",
		deliveredAt,
		new Date("2026-11-27T10:00:00.000Z"),
	);
	assert.equal(exactDeadline.eligible, true);

	const expired = evaluateReturnWindow(
		"delivered",
		deliveredAt,
		new Date("2026-11-27T10:00:01.000Z"),
	);
	assert.equal(expired.eligible, false);
	assert.equal(expired.remainingDays, 0);

	const shippedOnly = evaluateReturnWindow(
		"shipped",
		deliveredAt,
		new Date("2026-11-21T10:00:00.000Z"),
	);
	assert.equal(shippedOnly.eligible, false);

	const missingDeliveredAt = evaluateReturnWindow("delivered", null);
	assert.equal(missingDeliveredAt.eligible, false);
});

test("TASK-401: getOrderStatusMeta covers all orderStatusEnum values and filter tabs", () => {
	assert.equal(ORDER_STATUS_TAB_OPTIONS.length, 6);
	for (const status of ORDER_STATUSES) {
		const meta = getOrderStatusMeta(status);
		assert.equal(meta.status, status);
		assert.ok(meta.label.length > 0);
		assert.ok(meta.nextStep.length > 0);
		assert.notEqual(meta.badgeVariant, "outline");
	}
});

test("TASK-401: orderKeys and queryOptions produce stable TanStack Query keys", () => {
	const filter = { status: "processing" as const, page: 2, limit: 10 };
	const listOpts = ordersListQueryOptions(filter);
	assert.deepEqual(listOpts.queryKey, ["orders", "list", filter]);
	assert.deepEqual(orderKeys.lists(), ["orders", "list"]);

	const detailOpts = orderDetailQueryOptions(
		"44444444-4444-4444-8444-444444444444",
	);
	assert.deepEqual(detailOpts.queryKey, [
		"orders",
		"detail",
		"44444444-4444-4444-8444-444444444444",
	]);
});

test("TASK-401: GET /api/orders and GET /api/orders/:id enforce auth, role, and ownership", async () => {
	const unauthRes = await mainApp.request("/api/orders");
	assert.equal(unauthRes.status, 401);

	const ownerId = "00000000-0000-4000-8000-000000000011";
	const sampleOrder = buildSampleOrder({ userId: ownerId });
	let receivedFilter: { status: string; page: number; limit: number } | null =
		null;
	let receivedUserId: string | null = null;

	const mockService: OrderService = {
		async listCustomerOrders(userId, query) {
			receivedUserId = userId;
			receivedFilter = query;
			return {
				items: [sampleOrder],
				pagination: {
					page: query.page,
					limit: query.limit,
					total: 1,
					totalPages: 1,
					hasNextPage: false,
					hasPrevPage: false,
				},
				tabCounts: {
					all: 3,
					pending_payment: 1,
					processing: 0,
					shipped: 1,
					completed: 1,
					cancelled: 0,
				},
			};
		},
		async getCustomerOrderById(userId, id) {
			if (userId !== ownerId || id !== sampleOrder.id) {
				throw new HTTPException(404, {
					message: "Pesanan tidak ditemukan.",
				});
			}
			return { order: sampleOrder };
		},
	};

	const customerApp = new Hono().onError(errorHandler).route(
		"/api/orders",
		createOrdersRoute({
			service: mockService,
			authMiddleware: createTestAuthMiddleware(ownerId, "customer"),
		}),
	);

	const client = testClient(customerApp);

	const listRes = await client.api.orders.$get({
		query: { status: "completed", page: "1", limit: "10" },
	});
	assert.equal(listRes.status, 200);
	const listBody = await listRes.json();
	assert.equal(receivedUserId, ownerId);
	assert.deepEqual(receivedFilter, {
		status: "completed",
		page: 1,
		limit: 10,
	});
	assert.equal(listBody.items.length, 1);
	assert.equal(listBody.items[0]?.shipment.awbNumber, "JNE1234567890");
	assert.equal(
		listBody.items[0]?.items[0]?.imageUrl,
		"https://ik.imagekit.io/noctura/products/coat-black.jpg",
	);
	assert.equal(listBody.tabCounts.all, 3);

	const detailRes = await client.api.orders[":id"].$get({
		param: { id: sampleOrder.id },
	});
	assert.equal(detailRes.status, 200);
	const detailBody = await detailRes.json();
	assert.equal(detailBody.order.paidAt, "2026-11-25T10:05:00.000Z");

	const badUuidRes = await client.api.orders[":id"].$get({
		param: { id: "not-a-uuid" },
	});
	assert.equal(badUuidRes.status, 400);

	// Different user cannot read owner's order
	const otherUserApp = new Hono().onError(errorHandler).route(
		"/api/orders",
		createOrdersRoute({
			service: mockService,
			authMiddleware: createTestAuthMiddleware(
				"00000000-0000-4000-8000-000000000099",
				"customer",
			),
		}),
	);
	const otherClient = testClient(otherUserApp);
	const otherOrderRes = await otherClient.api.orders[":id"].$get({
		param: { id: sampleOrder.id },
	});
	assert.equal(otherOrderRes.status, 404);

	// Non-customer role is forbidden when using requireRole(["customer"])
	const forbiddenApp = new Hono().onError(errorHandler).route(
		"/api/orders",
		createOrdersRoute({
			service: mockService,
			authMiddleware: (c, next) => {
				c.set("user", {
					id: "00000000-0000-4000-8000-000000000077",
					email: "wh@noctura.id",
					name: "Warehouse",
					role: "warehouse_staff",
					banned: false,
				} as AuthEnv["Variables"]["user"]);
				return requireRole(["customer"])(c, next);
			},
		}),
	);
	const forbiddenRes = await forbiddenApp.request("/api/orders");
	assert.equal(forbiddenRes.status, 403);
});
