import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { inArray } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { renderToStaticMarkup } from "react-dom/server";
import { PackingSlipPrint } from "@/components/admin/packing-slip-print";
import { db } from "@/db";
import { users } from "@/db/schema/auth";
import { categories, products, productVariants } from "@/db/schema/catalog";
import { shipments } from "@/db/schema/logistics";
import { orderItems, orders } from "@/db/schema/orders";
import type { Role } from "@/lib/auth-access";
import {
	toAdminOrdersFilter,
	validateAdminOrdersSearch,
} from "@/lib/params/admin-orders";
import { type AuthEnv, requireRole } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createAdminOrdersRoute } from "@/server/routes/admin-orders";
import type { AdminOrderService } from "@/server/services/order.service";
import { createOrderService } from "@/server/services/order.service";
import {
	ADMIN_ORDER_STATUS_TAB_MAP,
	type AdminOrderDto,
	adminOrderListQuerySchema,
	shipOrderInputSchema,
} from "@/shared/schemas/orders";

test("TASK-602: Admin orders URL search params validate and normalize safely", async () => {
	const parsedResult = await validateAdminOrdersSearch["~standard"].validate({
		search: "  INV-261202  ",
		status: "paid",
		sort: "paid_desc",
		page: "3",
		limit: "250",
	});
	assert.equal("value" in parsedResult, true);
	if (!("value" in parsedResult)) {
		return;
	}

	const filter = toAdminOrdersFilter(parsedResult.value);
	assert.equal(filter.search, "INV-261202");
	assert.equal(filter.status, "paid");
	assert.equal(filter.sort, "paid_desc");
	assert.equal(filter.page, 3);
	assert.equal(filter.limit, 100);

	const fallback = toAdminOrdersFilter({
		search: "   ",
		page: 0,
		limit: -5,
	});
	assert.equal(fallback.search, undefined);
	assert.equal(fallback.status, "all");
	assert.equal(fallback.sort, "created_desc");
	assert.equal(fallback.page, 1);
	assert.equal(fallback.limit, 20);
});

test("TASK-602: Admin order query, AWB schema, and status tab mappings enforce rules", () => {
	assert.deepEqual(ADMIN_ORDER_STATUS_TAB_MAP.paid, ["paid"]);
	assert.deepEqual(ADMIN_ORDER_STATUS_TAB_MAP.packing, ["packing"]);
	assert.deepEqual(ADMIN_ORDER_STATUS_TAB_MAP.shipped, ["shipped"]);

	assert.equal(
		adminOrderListQuerySchema.safeParse({
			status: "paid",
			sort: "grand_total_desc",
			page: "1",
			limit: "20",
		}).success,
		true,
	);
	assert.equal(
		adminOrderListQuerySchema.safeParse({ status: "unknown_tab" }).success,
		false,
	);

	assert.equal(
		shipOrderInputSchema.safeParse({ awbNumber: "JNE001234567890" }).success,
		true,
	);
	assert.equal(
		shipOrderInputSchema.safeParse({ awbNumber: "123" }).success,
		false,
	);
	assert.equal(
		shipOrderInputSchema.safeParse({ awbNumber: "AWB WITH SPACE!" }).success,
		false,
	);
});

test("TASK-602: Admin orders RBAC enforces read vs pack/ship permissions across roles", async () => {
	let currentRole: Role = "customer";

	const injectUserMiddleware: MiddlewareHandler<AuthEnv> = async (c, next) => {
		c.set("user", {
			id: "00000000-0000-4000-8000-000000000010",
			role: currentRole,
			banned: false,
		} as AuthEnv["Variables"]["user"]);
		await next();
	};

	const mockService: AdminOrderService = {
		async listAdminOrders() {
			return {
				items: [],
				pagination: {
					page: 1,
					limit: 20,
					total: 0,
					totalPages: 0,
					hasNextPage: false,
					hasPrevPage: false,
				},
				tabCounts: {
					all: 0,
					paid: 0,
					packing: 0,
					shipped: 0,
					completed: 0,
					cancelled: 0,
				},
			};
		},
		async getAdminOrderById() {
			return { order: {} as AdminOrderDto };
		},
		async startOrderPacking() {
			return { order: {} as AdminOrderDto };
		},
		async shipOrder() {
			return { order: {} as AdminOrderDto };
		},
	};

	const testApp = new Hono()
		.basePath("/api")
		.onError(errorHandler)
		.use("*", injectUserMiddleware)
		.route(
			"/admin/orders",
			createAdminOrdersRoute({
				service: mockService,
				readMiddleware: requireRole([
					"warehouse_staff",
					"cs_staff",
					"merchandiser",
				]),
				fulfillMiddleware: requireRole(["warehouse_staff"]),
			}),
		);

	const orderUuid = "44444444-4444-4444-8444-444444444444";

	currentRole = "customer";
	assert.equal((await testApp.request("/api/admin/orders")).status, 403);
	assert.equal(
		(
			await testApp.request(`/api/admin/orders/${orderUuid}/pack`, {
				method: "PATCH",
			})
		).status,
		403,
	);

	currentRole = "cs_staff";
	assert.equal((await testApp.request("/api/admin/orders")).status, 200);
	assert.equal(
		(await testApp.request(`/api/admin/orders/${orderUuid}`)).status,
		200,
	);
	assert.equal(
		(
			await testApp.request(`/api/admin/orders/${orderUuid}/ship`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ awbNumber: "JNE001234567890" }),
			})
		).status,
		403,
	);

	currentRole = "warehouse_staff";
	assert.equal(
		(
			await testApp.request(`/api/admin/orders/${orderUuid}/pack`, {
				method: "PATCH",
			})
		).status,
		200,
	);
	assert.equal(
		(
			await testApp.request(`/api/admin/orders/${orderUuid}/ship`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ awbNumber: "JNE001234567890" }),
			})
		).status,
		200,
	);
});

test("TASK-602: PackingSlipPrint renders gift-friendly label without any price values", () => {
	const sampleOrder: AdminOrderDto = {
		id: "44444444-4444-4444-8444-444444444444",
		orderNumber: "INV-261202-GIFT01",
		idempotencyKey: "idem-gift-01",
		userId: null,
		orderStatus: "packing",
		paymentStatus: "paid",
		subtotalIdr: 1_250_000,
		discountIdr: 100_000,
		shippingCostIdr: 25_000,
		grandTotalIdr: 1_175_000,
		voucherId: null,
		voucherCodeSnapshot: null,
		customerEmailSnapshot: "buyer@noctura.id",
		customerName: "Nadia Putri",
		totalUnits: 2,
		shippingAddressSnapshot: {
			recipientName: "Nadia Putri",
			recipientPhone: "081234567890",
			addressLine: "Jl. Senopati No. 88",
			rajaongkirSubdistrictId: 1234,
			provinceName: "DKI Jakarta",
			cityName: "Jakarta Selatan",
			districtName: "Kebayoran Baru",
			subdistrictName: "Senayan",
			postalCode: "12190",
		},
		customerNotes: "Tolong bungkus rapi untuk hadiah.",
		reservedUntil: "2026-12-03T12:00:00.000Z",
		paidAt: "2026-12-02T10:00:00.000Z",
		createdAt: "2026-12-02T09:50:00.000Z",
		items: [
			{
				id: "55555555-5555-4555-8555-555555555555",
				variantId: "66666666-6666-4666-8666-666666666666",
				skuSnapshot: "NOC-COAT-OB-M",
				productNameSnapshot: "Wool Tailored Coat",
				colorSnapshot: "Obsidian",
				sizeSnapshot: "M",
				unitPriceIdr: 625_000,
				quantity: 2,
				subtotalIdr: 1_250_000,
				weightGramsSnapshot: 950,
				dimensionsCmSnapshot: { lengthCm: 40, widthCm: 30, heightCm: 10 },
				colorHex: "#141414",
			},
		],
		shipment: {
			id: "77777777-7777-4777-8777-777777777777",
			direction: "outbound",
			shipmentStatus: "ready_to_ship",
			originSubdistrictId: 500,
			destinationSubdistrictId: 1234,
			courierCode: "jne",
			courierService: "REG",
			etd: "2-3 hari",
			actualWeightGrams: 1900,
			volumetricWeightGrams: 2000,
			chargeableWeightGrams: 2000,
			shippingCostIdr: 25_000,
			awbNumber: null,
		},
		payment: null,
	};

	const html = renderToStaticMarkup(
		PackingSlipPrint({ order: sampleOrder, format: "thermal" }),
	);

	assert.ok(html.includes("INV-261202-GIFT01"));
	assert.ok(html.includes("NOC-COAT-OB-M"));
	assert.ok(html.includes("Nadia Putri"));
	assert.ok(html.includes("JNE"));
	assert.ok(html.includes("Tolong bungkus rapi untuk hadiah."));
	assert.equal(html.includes("1.175.000"), false);
	assert.equal(html.includes("1.250.000"), false);
	assert.equal(html.includes("625.000"), false);
	assert.equal(html.includes("Rp"), false);
});

test("TASK-602: Admin orders API filters paid orders, transitions pack -> ship atomically, and dispatches email", async () => {
	const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
	const createdOrderIds: string[] = [];
	const createdProductIds: string[] = [];
	const createdCategoryIds: string[] = [];
	const createdUserIds: string[] = [];
	const dispatchedEmails: Array<{
		orderNumber: string;
		awbNumber: string;
		courierName: string;
		requiresLastPhoneDigits?: boolean;
	}> = [];

	const service = createOrderService({
		db,
		emailOrchestrator: {
			onShipmentDispatched: async (event) => {
				dispatchedEmails.push({
					orderNumber: event.orderNumber,
					awbNumber: event.awbNumber,
					courierName: event.courierName,
					requiresLastPhoneDigits: event.requiresLastPhoneDigits,
				});
			},
		},
	});

	let actorId = "";
	const injectStaffMiddleware: MiddlewareHandler<AuthEnv> = async (c, next) => {
		c.set("user", {
			id: actorId,
			role: "warehouse_staff",
			banned: false,
		} as AuthEnv["Variables"]["user"]);
		await next();
	};

	const testApp = new Hono()
		.basePath("/api")
		.onError(errorHandler)
		.use("*", injectStaffMiddleware)
		.route("/admin/orders", createAdminOrdersRoute({ service }));

	try {
		const [customer] = await db
			.insert(users)
			.values({
				name: `Buyer ${suffix}`,
				email: `buyer-${suffix}@noctura.test`,
				role: "customer",
			})
			.returning({ id: users.id });
		createdUserIds.push(customer.id);
		actorId = customer.id;

		const [cat] = await db
			.insert(categories)
			.values({
				name: `Outerwear ${suffix}`,
				slug: `outerwear-${suffix}`,
				sortOrder: 1,
				isActive: true,
			})
			.returning({ id: categories.id });
		createdCategoryIds.push(cat.id);

		const [product] = await db
			.insert(products)
			.values({
				categoryId: cat.id,
				parentSku: `NOC-OUT-${suffix}`,
				name: `Linen Overshirt ${suffix}`,
				slug: `linen-overshirt-${suffix}`,
				brand: "Noctura",
				description: "Tailored linen overshirt.",
				genderAudience: "unisex",
				basePriceIdr: 890_000,
				status: "published",
			})
			.returning({ id: products.id });
		createdProductIds.push(product.id);

		const [variant] = await db
			.insert(productVariants)
			.values({
				productId: product.id,
				sku: `NOC-OUT-SND-L-${suffix}`,
				colorName: "Sandstone",
				colorHex: "#C7B8A1",
				sizeLabel: "L",
				sizeSortOrder: 3,
				priceIdr: 890_000,
				stockQuantity: 10,
				reservedQuantity: 0,
				weightGrams: 450,
				lengthCm: 32,
				widthCm: 25,
				heightCm: 4,
				isActive: true,
			})
			.returning({ id: productVariants.id, sku: productVariants.sku });

		const orderNumber = `INV-TEST-${suffix.toUpperCase()}`.slice(0, 32);
		const now = new Date();
		const [order] = await db
			.insert(orders)
			.values({
				orderNumber,
				idempotencyKey: `idem-${suffix}`,
				userId: customer.id,
				orderStatus: "paid",
				paymentStatus: "paid",
				subtotalIdr: 1_780_000,
				discountIdr: 0,
				shippingCostIdr: 22_000,
				grandTotalIdr: 1_802_000,
				customerEmailSnapshot: `buyer-${suffix}@noctura.test`,
				shippingAddressSnapshot: {
					recipientName: `Penerima ${suffix}`,
					recipientPhone: "081299988877",
					addressLine: "Jl. Kemang Raya No. 10",
					rajaongkirSubdistrictId: 151,
					provinceName: "DKI Jakarta",
					cityName: "Jakarta Selatan",
					districtName: "Mampang Prapatan",
					subdistrictName: "Bangka",
					postalCode: "12730",
				},
				reservedUntil: new Date(now.getTime() + 3600_000),
				paidAt: now,
			})
			.returning({ id: orders.id });
		createdOrderIds.push(order.id);

		await db.insert(orderItems).values({
			orderId: order.id,
			variantId: variant.id,
			skuSnapshot: variant.sku,
			productNameSnapshot: `Linen Overshirt ${suffix}`,
			colorSnapshot: "Sandstone",
			sizeSnapshot: "L",
			unitPriceIdr: 890_000,
			quantity: 2,
			subtotalIdr: 1_780_000,
			weightGramsSnapshot: 450,
			dimensionsCmSnapshot: { lengthCm: 32, widthCm: 25, heightCm: 4 },
		});

		await db.insert(shipments).values({
			orderId: order.id,
			direction: "outbound",
			originSubdistrictId: 100,
			destinationSubdistrictId: 151,
			courierCode: "jne",
			courierService: "REG",
			etd: "1-2 hari",
			actualWeightGrams: 900,
			volumetricWeightGrams: 600,
			chargeableWeightGrams: 1000,
			shippingCostIdr: 22_000,
			shipmentStatus: "preparing",
		});

		// 1. One-click filter for paid orders
		const listRes = await testApp.request(
			`/api/admin/orders?status=paid&search=${encodeURIComponent(orderNumber)}`,
		);
		assert.equal(listRes.status, 200);
		const listJson = (await listRes.json()) as {
			items: AdminOrderDto[];
			tabCounts: { paid: number };
		};
		assert.equal(listJson.items.length, 1);
		assert.equal(listJson.items[0].orderNumber, orderNumber);
		assert.equal(listJson.items[0].totalUnits, 2);
		assert.equal(listJson.items[0].items[0].colorHex, "#C7B8A1");
		assert.ok(listJson.tabCounts.paid >= 1);

		// 2. Start packing (paid -> packing)
		const packRes = await testApp.request(
			`/api/admin/orders/${order.id}/pack`,
			{ method: "PATCH" },
		);
		assert.equal(packRes.status, 200);
		const packJson = (await packRes.json()) as { order: AdminOrderDto };
		assert.equal(packJson.order.orderStatus, "packing");
		assert.equal(packJson.order.shipment.shipmentStatus, "ready_to_ship");

		// Duplicate pack rejected with 409
		const duplicatePackRes = await testApp.request(
			`/api/admin/orders/${order.id}/pack`,
			{ method: "PATCH" },
		);
		assert.equal(duplicatePackRes.status, 409);

		// 3. Ship with AWB (packing -> shipped, shipment -> in_transit, email dispatched)
		const awb = `JNE${suffix.replace(/[^A-Za-z0-9]/g, "").toUpperCase()}`;
		const shipRes = await testApp.request(
			`/api/admin/orders/${order.id}/ship`,
			{
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ awbNumber: awb }),
			},
		);
		assert.equal(shipRes.status, 200);
		const shipJson = (await shipRes.json()) as { order: AdminOrderDto };
		assert.equal(shipJson.order.orderStatus, "shipped");
		assert.equal(shipJson.order.shipment.shipmentStatus, "in_transit");
		assert.equal(shipJson.order.shipment.awbNumber, awb);
		assert.ok(shipJson.order.shipment.shippedAt);

		assert.equal(dispatchedEmails.length, 1);
		assert.equal(dispatchedEmails[0].orderNumber, orderNumber);
		assert.equal(dispatchedEmails[0].awbNumber, awb);
		assert.equal(dispatchedEmails[0].courierName, "JNE");
		assert.equal(dispatchedEmails[0].requiresLastPhoneDigits, true);

		// Duplicate ship rejected with 409
		const duplicateShipRes = await testApp.request(
			`/api/admin/orders/${order.id}/ship`,
			{
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ awbNumber: awb }),
			},
		);
		assert.equal(duplicateShipRes.status, 409);

		// Search by AWB in shipped tab
		const awbSearchRes = await testApp.request(
			`/api/admin/orders?status=shipped&search=${encodeURIComponent(awb)}`,
		);
		assert.equal(awbSearchRes.status, 200);
		const awbSearchJson = (await awbSearchRes.json()) as {
			items: AdminOrderDto[];
		};
		assert.equal(awbSearchJson.items.length, 1);
		assert.equal(awbSearchJson.items[0].id, order.id);
	} finally {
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
