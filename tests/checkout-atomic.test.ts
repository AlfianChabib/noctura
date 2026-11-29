import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { eq, inArray } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { testClient } from "hono/testing";
import { db } from "@/db";
import { userAddresses, users } from "@/db/schema/auth";
import {
	categories,
	products,
	productVariants,
	stockMovements,
} from "@/db/schema/catalog";
import { payments, shipments } from "@/db/schema/logistics";
import {
	cartItems,
	carts,
	orderItems,
	orders,
	vouchers,
} from "@/db/schema/orders";
import { api } from "@/lib/api-client";
import { CheckoutApiError } from "@/lib/queries/checkout";
import { type AppType, app } from "@/server/app";
import type { AuthEnv } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createCheckoutRoute } from "@/server/routes/checkout";
import {
	createCheckoutService,
	DEFAULT_RESERVATION_TTL_MS,
	FLASH_SALE_RESERVATION_TTL_MS,
} from "@/server/services/checkout.service";
import type { SnapPaymentGateway } from "@/server/types/checkout";
import {
	type CheckoutResponse,
	checkoutHeaderSchema,
	checkoutInputSchema,
	type InsufficientStockVariant,
} from "@/shared/schemas/checkout";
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
			userAgent: "checkout-test",
			impersonatedBy: null,
		} as AuthEnv["Variables"]["session"]);
		await next();
	};
}

function createStubShippingQuoteResolver(
	originSubdistrictId = 17543,
	costIdr = 24_000,
) {
	return async (input: {
		destinationSubdistrictId: number;
		items: Array<{ variantId: string; quantity: number }>;
	}): Promise<ShippingQuoteResponse> => {
		const totalQty = input.items.reduce((sum, item) => sum + item.quantity, 0);
		return {
			originSubdistrictId,
			destinationSubdistrictId: input.destinationSubdistrictId,
			weightSummary: {
				rawActualWeightGrams: 400 * totalQty,
				actualWeightGrams: 400 * totalQty + 100,
				packagingWeightBufferGrams: 100,
				parcelDimensionsCm: { lengthCm: 32, widthCm: 24, heightCm: 8 },
				regularVolumetricWeightGrams: 1024,
				cargoVolumetricWeightGrams: 1536,
				chargeableWeightGrams: Math.max(400 * totalQty + 100, 1024),
				weightBucket500g: 1500,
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
					volumetricWeightGrams: 1024,
					chargeableWeightGrams: Math.max(400 * totalQty + 100, 1024),
				},
			],
			cacheHit: true,
			cachedAt: new Date().toISOString(),
			expiresAt: new Date(Date.now() + 3600_000).toISOString(),
		};
	};
}

test("TASK-304: checkout schemas validate idempotency header, address XOR, and RPC types", async () => {
	assert.equal(
		checkoutHeaderSchema.safeParse({
			"idempotency-key": "11111111-1111-4111-8111-111111111111",
		}).success,
		true,
	);
	assert.equal(
		checkoutHeaderSchema.safeParse({ "idempotency-key": "short" }).success,
		false,
	);
	assert.equal(
		checkoutHeaderSchema.safeParse({
			"idempotency-key": "invalid key with spaces!",
		}).success,
		false,
	);

	const validAddressId = "22222222-2222-4222-8222-222222222222";
	const inlineAddress = {
		recipientName: "Raka Pratama",
		recipientPhone: "081234567890",
		addressLine: "Jl. Senopati No. 88, Kebayoran Baru",
		rajaongkirSubdistrictId: 17544,
		provinceName: "DKI Jakarta",
		cityName: "Jakarta Selatan",
		districtName: "Kebayoran Baru",
		subdistrictName: "Senayan",
		postalCode: "12190",
	};

	assert.equal(
		checkoutInputSchema.safeParse({
			addressId: validAddressId,
			courierCode: "jne",
			courierService: "REG",
			voucherCode: "  noctura10 ",
		}).success,
		true,
	);

	assert.equal(
		checkoutInputSchema.safeParse({
			shippingAddress: inlineAddress,
			courierCode: "jnt",
			courierService: "EZ",
		}).success,
		true,
	);

	// Rejects missing both addressId and shippingAddress
	assert.equal(
		checkoutInputSchema.safeParse({
			courierCode: "jne",
			courierService: "REG",
		}).success,
		false,
	);

	// Rejects providing both addressId and shippingAddress simultaneously
	assert.equal(
		checkoutInputSchema.safeParse({
			addressId: validAddressId,
			shippingAddress: inlineAddress,
			courierCode: "jne",
			courierService: "REG",
		}).success,
		false,
	);

	// Unauthenticated request to live Hono app returns 401
	const unauthRes = await app.request("/api/checkout", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"Idempotency-Key": "11111111-1111-4111-8111-111111111111",
		},
		body: JSON.stringify({
			addressId: validAddressId,
			courierCode: "jne",
			courierService: "REG",
		}),
	});
	assert.equal(unauthRes.status, 401);

	assert.equal(typeof api.checkout.$post, "function");
	const client = testClient<AppType>(app);
	assert.equal(typeof client.api.checkout.$post, "function");
	assert.equal(
		new CheckoutApiError("conflict", 409, { code: "INSUFFICIENT_STOCK" })
			.status,
		409,
	);
});

test("TASK-304: atomic checkout reserves stock, snapshots order/items/shipment, clears cart, and replays idempotency safely", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const fixedNow = new Date("2026-11-29T10:00:00.000Z");
	const createdUserIds: string[] = [];
	const createdAddressIds: string[] = [];
	const createdCategoryIds: string[] = [];
	const createdProductIds: string[] = [];
	const createdVariantIds: string[] = [];
	const createdCartIds: string[] = [];
	const createdVoucherIds: string[] = [];
	const createdOrderIds: string[] = [];

	let activeUser!: {
		id: string;
		email: string;
		name: string;
		phone?: string | null;
	};
	let snapGatewayCalls = 0;

	try {
		const [customerA, customerB] = await db
			.insert(users)
			.values([
				{
					name: "Nadia Kusuma",
					email: `checkout-a-${suffix}@noctura.test`,
					phone: "081299988877",
					role: "customer",
				},
				{
					name: "Bima Sakti",
					email: `checkout-b-${suffix}@noctura.test`,
					phone: "081377766655",
					role: "customer",
				},
			])
			.returning({
				id: users.id,
				email: users.email,
				name: users.name,
				phone: users.phone,
			});
		createdUserIds.push(customerA.id, customerB.id);
		activeUser = customerA;

		const [addressRow] = await db
			.insert(userAddresses)
			.values({
				userId: customerA.id,
				label: "Rumah",
				recipientName: "Nadia Kusuma",
				recipientPhone: "081299988877",
				addressLine: "Jl. Kemang Raya No. 12",
				rajaongkirSubdistrictId: 17545,
				rajaongkirDistrictId: 1750,
				provinceName: "DKI Jakarta",
				cityName: "Jakarta Selatan",
				districtName: "Mampang Prapatan",
				subdistrictName: "Bangka",
				postalCode: "12730",
				isDefault: true,
			})
			.returning({ id: userAddresses.id });
		createdAddressIds.push(addressRow.id);

		const [categoryRow] = await db
			.insert(categories)
			.values({
				name: `Outerwear ${suffix}`,
				slug: `outerwear-${suffix}`,
			})
			.returning({ id: categories.id });
		createdCategoryIds.push(categoryRow.id);

		const [productRow] = await db
			.insert(products)
			.values({
				categoryId: categoryRow.id,
				parentSku: `NOC-CO-${suffix}`,
				name: "Noctura Structured Trench Coat",
				slug: `noctura-trench-${suffix}`,
				description: "Tailored trench coat",
				genderAudience: "women",
				basePriceIdr: 850_000,
				status: "published",
			})
			.returning({ id: products.id });
		createdProductIds.push(productRow.id);

		const [variantA, variantB] = await db
			.insert(productVariants)
			.values([
				{
					productId: productRow.id,
					sku: `NOC-TR-${suffix}-M`,
					colorName: "Espresso",
					colorHex: "#3C2A21",
					sizeLabel: "M",
					priceIdr: 850_000,
					stockQuantity: 10,
					reservedQuantity: 0,
					weightGrams: 750,
					lengthCm: 36,
					widthCm: 28,
					heightCm: 8,
					isActive: true,
				},
				{
					productId: productRow.id,
					sku: `NOC-TR-${suffix}-L`,
					colorName: "Espresso",
					colorHex: "#3C2A21",
					sizeLabel: "L",
					priceIdr: 900_000,
					stockQuantity: 1,
					reservedQuantity: 0,
					weightGrams: 800,
					lengthCm: 36,
					widthCm: 28,
					heightCm: 8,
					isActive: true,
				},
			])
			.returning({ id: productVariants.id });
		createdVariantIds.push(variantA.id, variantB.id);

		const [cartRow] = await db
			.insert(carts)
			.values({ userId: customerA.id })
			.returning({ id: carts.id });
		createdCartIds.push(cartRow.id);

		await db.insert(cartItems).values({
			cartId: cartRow.id,
			variantId: variantA.id,
			quantity: 2,
		});

		const voucherCode = `NOC10_${suffix.toUpperCase()}`;
		const [voucherRow] = await db
			.insert(vouchers)
			.values({
				code: voucherCode,
				discountType: "percentage",
				discountValue: 10,
				minOrderIdr: 500_000,
				maxDiscountIdr: 200_000,
				usageLimit: 5,
				usagePerUser: 1,
				usedCount: 0,
				startsAt: new Date(fixedNow.getTime() - 3600_000),
				endsAt: new Date(fixedNow.getTime() + 86_400_000),
				isActive: true,
			})
			.returning({ id: vouchers.id });
		createdVoucherIds.push(voucherRow.id);

		const snapGateway: SnapPaymentGateway = {
			async createSnapTransaction(req) {
				snapGatewayCalls += 1;
				return {
					midtransOrderId: `${req.orderNumber}-A${req.attempt}`,
					snapToken: `snap-tok-${req.orderNumber}`,
					snapRedirectUrl: `https://app.sandbox.midtrans.com/snap/v2/vtweb/${req.orderNumber}`,
					expiresAt: req.reservedUntil,
					rawResponse: { token: `snap-tok-${req.orderNumber}` },
				};
			},
		};

		const service = createCheckoutService({
			resolveShippingQuote: createStubShippingQuoteResolver(17543, 25_000),
			paymentGateway: snapGateway,
			now: () => fixedNow,
		});

		const testApp = new Hono<AuthEnv>();
		testApp.onError(errorHandler);
		testApp.route(
			"/api/checkout",
			createCheckoutRoute({
				service,
				authMiddleware: createTestAuthMiddleware(() => activeUser),
			}),
		);

		const idempotencyKey = `idem-${suffix}-0001`;
		const checkoutRes = await testApp.request("/api/checkout", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": idempotencyKey,
			},
			body: JSON.stringify({
				addressId: addressRow.id,
				courierCode: "jne",
				courierService: "REG",
				voucherCode,
				customerNotes: "Tolong bungkus rapi",
			}),
		});

		assert.equal(checkoutRes.status, 201);
		const body = (await checkoutRes.json()) as CheckoutResponse;
		createdOrderIds.push(body.order.id);

		assert.equal(body.idempotentReplay, false);
		assert.equal(body.order.subtotalIdr, 1_700_000);
		assert.equal(body.order.discountIdr, 170_000);
		assert.equal(body.order.shippingCostIdr, 25_000);
		assert.equal(body.order.grandTotalIdr, 1_555_000);
		assert.equal(body.order.voucherCodeSnapshot, voucherCode);
		assert.equal(
			body.order.shippingAddressSnapshot.recipientName,
			"Nadia Kusuma",
		);
		assert.equal(
			new Date(body.order.reservedUntil).getTime(),
			fixedNow.getTime() + DEFAULT_RESERVATION_TTL_MS,
		);
		assert.equal(body.order.items.length, 1);
		assert.equal(body.order.items[0]?.skuSnapshot, `NOC-TR-${suffix}-M`);
		assert.equal(body.order.shipment.direction, "outbound");
		assert.equal(body.order.shipment.shipmentStatus, "preparing");
		assert.ok(body.order.payment);
		assert.equal(
			body.order.payment.midtransOrderId,
			`${body.order.orderNumber}-A1`,
		);
		assert.equal(snapGatewayCalls, 1);

		// Verify DB state: variant reservedQuantity, stockMovements, voucher usedCount, cart cleared
		const [updatedVarA] = await db
			.select()
			.from(productVariants)
			.where(eq(productVariants.id, variantA.id));
		assert.equal(updatedVarA.reservedQuantity, 2);

		const [updatedVoucher] = await db
			.select()
			.from(vouchers)
			.where(eq(vouchers.id, voucherRow.id));
		assert.equal(updatedVoucher.usedCount, 1);

		const movements = await db
			.select()
			.from(stockMovements)
			.where(eq(stockMovements.referenceId, body.order.id));
		assert.equal(movements.length, 1);
		assert.equal(movements[0]?.movementType, "reserve");
		assert.equal(movements[0]?.quantityDelta, -2);

		const remainingCartItems = await db
			.select()
			.from(cartItems)
			.where(eq(cartItems.cartId, cartRow.id));
		assert.equal(remainingCartItems.length, 0);

		// Replay same idempotency-key by same user returns 200 without duplicating reservation
		const replayRes = await testApp.request("/api/checkout", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": idempotencyKey,
			},
			body: JSON.stringify({
				addressId: addressRow.id,
				courierCode: "jne",
				courierService: "REG",
				voucherCode,
			}),
		});
		assert.equal(replayRes.status, 200);
		const replayBody = (await replayRes.json()) as CheckoutResponse;
		assert.equal(replayBody.idempotentReplay, true);
		assert.equal(replayBody.order.id, body.order.id);
		assert.equal(snapGatewayCalls, 1);

		const [varAAfterReplay] = await db
			.select()
			.from(productVariants)
			.where(eq(productVariants.id, variantA.id));
		assert.equal(varAAfterReplay.reservedQuantity, 2);

		// Cross-user idempotency-key reuse returns 409 Conflict
		activeUser = customerB;
		const crossUserRes = await testApp.request("/api/checkout", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": idempotencyKey,
			},
			body: JSON.stringify({
				shippingAddress: {
					recipientName: "Bima Sakti",
					recipientPhone: "081377766655",
					addressLine: "Jl. Sudirman Kav 1",
					rajaongkirSubdistrictId: 17545,
					provinceName: "DKI Jakarta",
					cityName: "Jakarta Pusat",
					districtName: "Tanah Abang",
					subdistrictName: "Bendungan Hilir",
					postalCode: "10210",
				},
				items: [{ variantId: variantB.id, quantity: 1 }],
				courierCode: "jne",
				courierService: "REG",
			}),
		});
		assert.equal(crossUserRes.status, 409);

		// Insufficient stock on second variant rolls back entire transaction (variantA & voucher untouched)
		const insufficientRes = await testApp.request("/api/checkout", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": `idem-${suffix}-insufficient`,
			},
			body: JSON.stringify({
				shippingAddress: {
					recipientName: "Bima Sakti",
					recipientPhone: "081377766655",
					addressLine: "Jl. Sudirman Kav 1",
					rajaongkirSubdistrictId: 17545,
					provinceName: "DKI Jakarta",
					cityName: "Jakarta Pusat",
					districtName: "Tanah Abang",
					subdistrictName: "Bendungan Hilir",
					postalCode: "10210",
				},
				items: [
					{ variantId: variantA.id, quantity: 1 },
					{ variantId: variantB.id, quantity: 2 },
				],
				courierCode: "jne",
				courierService: "REG",
				voucherCode,
			}),
		});
		assert.equal(insufficientRes.status, 409);
		const conflictBody = (await insufficientRes.json()) as {
			success: false;
			error: {
				code: string;
				details: { insufficientVariants: InsufficientStockVariant[] };
			};
		};
		assert.equal(conflictBody.error.code, "INSUFFICIENT_STOCK");
		assert.equal(conflictBody.error.details.insufficientVariants.length, 1);
		assert.equal(
			conflictBody.error.details.insufficientVariants[0]?.variantId,
			variantB.id,
		);
		assert.equal(
			conflictBody.error.details.insufficientVariants[0]?.availableQuantity,
			1,
		);

		const [varAAfterRollback] = await db
			.select()
			.from(productVariants)
			.where(eq(productVariants.id, variantA.id));
		assert.equal(varAAfterRollback.reservedQuantity, 2);

		// Flash sale checkout sets 15-minute reservation window & preserves immutable snapshot after price/voucher changes
		const flashRes = await testApp.request("/api/checkout", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": `idem-${suffix}-flash`,
			},
			body: JSON.stringify({
				shippingAddress: {
					recipientName: "Bima Sakti",
					recipientPhone: "081377766655",
					addressLine: "Jl. Sudirman Kav 1",
					rajaongkirSubdistrictId: 17545,
					provinceName: "DKI Jakarta",
					cityName: "Jakarta Pusat",
					districtName: "Tanah Abang",
					subdistrictName: "Bendungan Hilir",
					postalCode: "10210",
				},
				items: [{ variantId: variantB.id, quantity: 1 }],
				courierCode: "jne",
				courierService: "REG",
				isFlashSale: true,
			}),
		});
		assert.equal(flashRes.status, 201);
		const flashBody = (await flashRes.json()) as CheckoutResponse;
		createdOrderIds.push(flashBody.order.id);
		assert.equal(
			new Date(flashBody.order.reservedUntil).getTime(),
			fixedNow.getTime() + FLASH_SALE_RESERVATION_TTL_MS,
		);

		// Mutate catalog price & delete voucher; verify existing order snapshot stays immutable
		await db
			.update(productVariants)
			.set({ priceIdr: 1_250_000 })
			.where(eq(productVariants.id, variantA.id));
		await db.delete(vouchers).where(eq(vouchers.id, voucherRow.id));

		const [persistedOrder] = await db
			.select()
			.from(orders)
			.where(eq(orders.id, body.order.id));
		assert.equal(persistedOrder.subtotalIdr, 1_700_000);
		assert.equal(persistedOrder.discountIdr, 170_000);
		assert.equal(persistedOrder.voucherCodeSnapshot, voucherCode);
		assert.equal(persistedOrder.voucherId, null);

		const [persistedItem] = await db
			.select()
			.from(orderItems)
			.where(eq(orderItems.orderId, body.order.id));
		assert.equal(persistedItem.unitPriceIdr, 850_000);
	} finally {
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
		if (createdCartIds.length > 0) {
			await db.delete(carts).where(inArray(carts.id, createdCartIds));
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
		if (createdAddressIds.length > 0) {
			await db
				.delete(userAddresses)
				.where(inArray(userAddresses.id, createdAddressIds));
		}
		if (createdUserIds.length > 0) {
			await db.delete(users).where(inArray(users.id, createdUserIds));
		}
	}
});

test("TASK-304 DoD: 100 concurrent checkouts for last 1 SKU produce exactly 1 success and 99 HTTP 409 conflicts", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const createdUserIds: string[] = [];
	const createdCategoryIds: string[] = [];
	const createdProductIds: string[] = [];
	const createdVariantIds: string[] = [];
	const createdOrderIds: string[] = [];

	try {
		const [customer] = await db
			.insert(users)
			.values({
				name: "Flash Sale Buyer",
				email: `flash-race-${suffix}@noctura.test`,
				role: "customer",
			})
			.returning({ id: users.id, email: users.email, name: users.name });
		createdUserIds.push(customer.id);

		const [categoryRow] = await db
			.insert(categories)
			.values({
				name: `Limited Drop ${suffix}`,
				slug: `limited-drop-${suffix}`,
			})
			.returning({ id: categories.id });
		createdCategoryIds.push(categoryRow.id);

		const [productRow] = await db
			.insert(products)
			.values({
				categoryId: categoryRow.id,
				parentSku: `NOC-DROP-${suffix}`,
				name: "Noctura Limited Leather Jacket",
				slug: `noctura-drop-${suffix}`,
				description: "Limited drop",
				genderAudience: "unisex",
				basePriceIdr: 2_500_000,
				status: "published",
			})
			.returning({ id: products.id });
		createdProductIds.push(productRow.id);

		const [lastSku] = await db
			.insert(productVariants)
			.values({
				productId: productRow.id,
				sku: `NOC-DROP-${suffix}-OS`,
				colorName: "Obsidian",
				colorHex: "#111111",
				sizeLabel: "OS",
				priceIdr: 2_500_000,
				stockQuantity: 1,
				reservedQuantity: 0,
				weightGrams: 1200,
				lengthCm: 40,
				widthCm: 30,
				heightCm: 10,
				isActive: true,
			})
			.returning({ id: productVariants.id });
		createdVariantIds.push(lastSku.id);

		const service = createCheckoutService({
			resolveShippingQuote: createStubShippingQuoteResolver(17543, 30_000),
			paymentGateway: null,
		});

		const testApp = new Hono<AuthEnv>();
		testApp.onError(errorHandler);
		testApp.route(
			"/api/checkout",
			createCheckoutRoute({
				service,
				authMiddleware: createTestAuthMiddleware(() => customer),
			}),
		);

		const shippingAddress = {
			recipientName: "Flash Buyer",
			recipientPhone: "081200001111",
			addressLine: "Jl. Senopati No. 1",
			rajaongkirSubdistrictId: 17545,
			provinceName: "DKI Jakarta",
			cityName: "Jakarta Selatan",
			districtName: "Kebayoran Baru",
			subdistrictName: "Senayan",
			postalCode: "12190",
		};

		const responses = await Promise.all(
			Array.from({ length: 100 }, (_, index) =>
				testApp.request("/api/checkout", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"Idempotency-Key": `race-${suffix}-${String(index).padStart(3, "0")}`,
					},
					body: JSON.stringify({
						shippingAddress,
						items: [{ variantId: lastSku.id, quantity: 1 }],
						courierCode: "jne",
						courierService: "REG",
					}),
				}),
			),
		);

		const successes: CheckoutResponse[] = [];
		const conflicts: number[] = [];
		const unexpectedStatuses: number[] = [];

		for (const res of responses) {
			if (res.status === 201) {
				const data = (await res.json()) as CheckoutResponse;
				successes.push(data);
				createdOrderIds.push(data.order.id);
			} else if (res.status === 409) {
				conflicts.push(res.status);
			} else {
				unexpectedStatuses.push(res.status);
			}
		}

		assert.deepEqual(unexpectedStatuses, []);
		assert.equal(successes.length, 1);
		assert.equal(conflicts.length, 99);

		const [finalVariant] = await db
			.select()
			.from(productVariants)
			.where(eq(productVariants.id, lastSku.id));
		assert.equal(finalVariant.stockQuantity, 1);
		assert.equal(finalVariant.reservedQuantity, 1);
	} finally {
		if (createdOrderIds.length > 0) {
			await db
				.delete(stockMovements)
				.where(inArray(stockMovements.referenceId, createdOrderIds));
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

test("TASK-304 DoD: concurrent checkouts with reverse-ordered multi-SKU items complete without PostgreSQL deadlocks", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const createdUserIds: string[] = [];
	const createdCategoryIds: string[] = [];
	const createdProductIds: string[] = [];
	const createdVariantIds: string[] = [];
	const createdOrderIds: string[] = [];

	try {
		const [customer] = await db
			.insert(users)
			.values({
				name: "Deadlock Test Buyer",
				email: `deadlock-${suffix}@noctura.test`,
				role: "customer",
			})
			.returning({ id: users.id, email: users.email, name: users.name });
		createdUserIds.push(customer.id);

		const [categoryRow] = await db
			.insert(categories)
			.values({
				name: `Deadlock Cat ${suffix}`,
				slug: `deadlock-cat-${suffix}`,
			})
			.returning({ id: categories.id });
		createdCategoryIds.push(categoryRow.id);

		const [productRow] = await db
			.insert(products)
			.values({
				categoryId: categoryRow.id,
				parentSku: `NOC-DL-${suffix}`,
				name: "Noctura Twin Set",
				slug: `noctura-dl-${suffix}`,
				description: "Deadlock test product",
				genderAudience: "unisex",
				basePriceIdr: 400_000,
				status: "published",
			})
			.returning({ id: products.id });
		createdProductIds.push(productRow.id);

		const insertedVariants = await db
			.insert(productVariants)
			.values([
				{
					productId: productRow.id,
					sku: `NOC-DL-${suffix}-1`,
					colorName: "Ivory",
					colorHex: "#F5F5DC",
					sizeLabel: "S",
					priceIdr: 400_000,
					stockQuantity: 20,
					reservedQuantity: 0,
					weightGrams: 350,
					lengthCm: 30,
					widthCm: 22,
					heightCm: 4,
					isActive: true,
				},
				{
					productId: productRow.id,
					sku: `NOC-DL-${suffix}-2`,
					colorName: "Charcoal",
					colorHex: "#36454F",
					sizeLabel: "L",
					priceIdr: 420_000,
					stockQuantity: 20,
					reservedQuantity: 0,
					weightGrams: 380,
					lengthCm: 30,
					widthCm: 22,
					heightCm: 4,
					isActive: true,
				},
			])
			.returning({ id: productVariants.id });

		const [firstVariant, secondVariant] = [...insertedVariants].sort((a, b) =>
			a.id.localeCompare(b.id),
		);
		createdVariantIds.push(firstVariant.id, secondVariant.id);

		const service = createCheckoutService({
			resolveShippingQuote: createStubShippingQuoteResolver(17543, 20_000),
			paymentGateway: null,
		});

		const testApp = new Hono<AuthEnv>();
		testApp.onError(errorHandler);
		testApp.route(
			"/api/checkout",
			createCheckoutRoute({
				service,
				authMiddleware: createTestAuthMiddleware(() => customer),
			}),
		);

		const shippingAddress = {
			recipientName: "Deadlock Tester",
			recipientPhone: "081233344455",
			addressLine: "Jl. Asia Afrika No. 10",
			rajaongkirSubdistrictId: 17545,
			provinceName: "Jawa Barat",
			cityName: "Bandung",
			districtName: "Sumur Bandung",
			subdistrictName: "Braga",
			postalCode: "40111",
		};

		const results = await Promise.all(
			Array.from({ length: 20 }, (_, index) => {
				const orderedItems =
					index % 2 === 0
						? [
								{ variantId: firstVariant.id, quantity: 1 },
								{ variantId: secondVariant.id, quantity: 1 },
							]
						: [
								{ variantId: secondVariant.id, quantity: 1 },
								{ variantId: firstVariant.id, quantity: 1 },
							];

				return testApp.request("/api/checkout", {
					method: "POST",
					headers: {
						"Content-Type": "application/json",
						"Idempotency-Key": `dl-${suffix}-${String(index).padStart(2, "0")}`,
					},
					body: JSON.stringify({
						shippingAddress,
						items: orderedItems,
						courierCode: "jne",
						courierService: "REG",
					}),
				});
			}),
		);

		for (const res of results) {
			assert.equal(res.status, 201);
			const body = (await res.json()) as CheckoutResponse;
			createdOrderIds.push(body.order.id);
		}

		const finalVariants = await db
			.select()
			.from(productVariants)
			.where(inArray(productVariants.id, [firstVariant.id, secondVariant.id]));
		assert.equal(finalVariants.length, 2);
		for (const variant of finalVariants) {
			assert.equal(variant.reservedQuantity, 20);
		}
	} finally {
		if (createdOrderIds.length > 0) {
			await db
				.delete(stockMovements)
				.where(inArray(stockMovements.referenceId, createdOrderIds));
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
