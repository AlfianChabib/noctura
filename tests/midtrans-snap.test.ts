import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { eq, inArray } from "drizzle-orm";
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
import { payments, shipments } from "@/db/schema/logistics";
import { orders, vouchers } from "@/db/schema/orders";
import { api } from "@/lib/api-client";
import { type AppType, app } from "@/server/app";
import type { AuthEnv } from "@/server/middleware/auth";
import {
	ApiDomainError,
	errorHandler,
} from "@/server/middleware/error-handler";
import { createCheckoutRoute } from "@/server/routes/checkout";
import { createPaymentsRoute } from "@/server/routes/payments";
import { createCheckoutService } from "@/server/services/checkout.service";
import {
	buildMidtransBasicAuthHeader,
	buildSnapTransactionPayload,
	computeNextPaymentAttempt,
	createMidtransService,
	MIDTRANS_PRODUCTION_SNAP_API_URL,
	MIDTRANS_SANDBOX_SNAP_API_URL,
	resolveMidtransSnapApiUrl,
	sanitizeSnapItemName,
} from "@/server/services/midtrans.service";
import type { SnapPaymentRequest } from "@/server/types/checkout";
import type { MidtransSnapTransactionPayload } from "@/server/types/midtrans";
import type { CheckoutResponse } from "@/shared/schemas/checkout";
import type { RetryPaymentResponse } from "@/shared/schemas/payment";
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
			userAgent: "midtrans-snap-test",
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
			rawActualWeightGrams: 500,
			actualWeightGrams: 600,
			packagingWeightBufferGrams: 100,
			parcelDimensionsCm: { lengthCm: 32, widthCm: 24, heightCm: 8 },
			regularVolumetricWeightGrams: 1024,
			cargoVolumetricWeightGrams: 1536,
			chargeableWeightGrams: 1024,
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
				chargeableWeightGrams: 1024,
			},
		],
		cacheHit: true,
		cachedAt: new Date().toISOString(),
		expiresAt: new Date(Date.now() + 3600_000).toISOString(),
	});
}

function createSampleSnapRequest(
	overrides: Partial<SnapPaymentRequest> = {},
): SnapPaymentRequest {
	return {
		orderId: "11111111-1111-4111-8111-111111111111",
		orderNumber: "INV-261129-001",
		attempt: 1,
		subtotalIdr: 900_000,
		shippingCostIdr: 25_000,
		discountIdr: 100_000,
		grandTotalIdr: 825_000,
		items: [
			{
				variantId: "22222222-2222-4222-8222-222222222222",
				sku: "NOC-COAT-BLK-M",
				name: "Noctura | Cashmere Trench Coat | Limited Edition Autumn 2026",
				unitPriceIdr: 450_000,
				quantity: 2,
			},
		],
		customer: {
			name: "Siti Rahmawati Putri",
			email: "siti@noctura.test",
			phone: "081234567890",
			shippingAddress: {
				recipientName: "Siti Rahmawati",
				recipientPhone: "081234567890",
				addressLine: "Jl. Senopati No. 18",
				rajaongkirSubdistrictId: 17545,
				provinceName: "DKI Jakarta",
				cityName: "Jakarta Selatan",
				districtName: "Kebayoran Baru",
				subdistrictName: "Senayan",
				postalCode: "12190",
			},
		},
		reservedUntil: new Date("2026-11-30T10:00:00.000Z"),
		...overrides,
	};
}

test("TASK-305: payload builder sanitizes pipe characters, enforces item/gross reconciliation, and resolves Snap endpoints", () => {
	assert.equal(
		sanitizeSnapItemName("Jaket | Kulit | Noctura   Premium"),
		"Jaket Kulit Noctura Premium",
	);
	assert.equal(sanitizeSnapItemName("|||"), "Produk Noctura");
	assert.equal(sanitizeSnapItemName("A".repeat(70)).length, 50);

	assert.equal(
		resolveMidtransSnapApiUrl({ isProduction: false }),
		MIDTRANS_SANDBOX_SNAP_API_URL,
	);
	assert.equal(
		resolveMidtransSnapApiUrl({ isProduction: true }),
		MIDTRANS_PRODUCTION_SNAP_API_URL,
	);
	assert.equal(
		buildMidtransBasicAuthHeader("SB-Mid-server-secret"),
		`Basic ${Buffer.from("SB-Mid-server-secret:").toString("base64")}`,
	);

	const referenceTime = new Date("2026-11-29T10:00:00.000Z");
	const { midtransOrderId, payload } = buildSnapTransactionPayload(
		createSampleSnapRequest(),
		referenceTime,
	);

	assert.equal(midtransOrderId, "INV-261129-001-A1");
	assert.equal(payload.transaction_details.order_id, "INV-261129-001-A1");
	assert.equal(payload.transaction_details.gross_amount, 825_000);

	const itemsSum = payload.item_details.reduce(
		(sum, item) => sum + item.price * item.quantity,
		0,
	);
	assert.equal(itemsSum, payload.transaction_details.gross_amount);

	const productItem = payload.item_details[0];
	assert.equal(productItem?.name.includes("|"), false);
	assert.ok((productItem?.name.length ?? 0) <= 50);
	assert.deepEqual(payload.item_details[1], {
		id: "SHIPPING",
		name: "Ongkos Kirim",
		price: 25_000,
		quantity: 1,
	});
	assert.deepEqual(payload.item_details[2], {
		id: "DISCOUNT",
		name: "Diskon Voucher",
		price: -100_000,
		quantity: 1,
	});

	assert.equal(payload.customer_details.first_name, "Siti");
	assert.equal(payload.customer_details.last_name, "Rahmawati Putri");
	assert.equal(payload.customer_details.shipping_address.country_code, "IDN");
	assert.equal(payload.customer_details.billing_address.country_code, "IDN");
	assert.equal(payload.expiry.unit, "minute");
	assert.equal(payload.expiry.duration, 1440);
	assert.equal(payload.expiry.start_time, "2026-11-29 17:00:00 +0700");

	assert.throws(
		() =>
			buildSnapTransactionPayload(
				createSampleSnapRequest({ grandTotalIdr: 999_999 }),
				referenceTime,
			),
		(err) =>
			err instanceof ApiDomainError && err.code === "PAYMENT_AMOUNT_MISMATCH",
	);

	assert.throws(
		() =>
			buildSnapTransactionPayload(
				createSampleSnapRequest({ grandTotalIdr: 0 }),
				referenceTime,
			),
		(err) =>
			err instanceof ApiDomainError && err.code === "INVALID_PAYMENT_AMOUNT",
	);

	assert.equal(
		computeNextPaymentAttempt([
			{ midtransOrderId: "INV-261129-001-A1" },
			{ midtransOrderId: "INV-261129-001-A2" },
		]),
		3,
	);
});

test("TASK-305: Midtrans HTTP client sends Basic Auth, parses Snap response, and surfaces upstream errors", async () => {
	const fixedNow = new Date("2026-11-29T10:00:00.000Z");
	let capturedUrl = "";
	let capturedAuth = "";
	let capturedBody: MidtransSnapTransactionPayload | undefined;

	const svc = createMidtransService({
		now: () => fixedNow,
		getConfig: () => ({
			isProduction: false,
			serverKey: "SB-Mid-server-TESTKEY",
		}),
		fetchFn: async (input, init) => {
			capturedUrl = String(input);
			const headers = new Headers(init?.headers);
			capturedAuth = headers.get("Authorization") ?? "";
			capturedBody = JSON.parse(
				String(init?.body ?? "{}"),
			) as MidtransSnapTransactionPayload;
			return new Response(
				JSON.stringify({
					token: "11111111-snap-token-a1",
					redirect_url:
						"https://app.sandbox.midtrans.com/snap/v4/redirection/11111111-snap-token-a1",
					extra_field: "preserved",
				}),
				{ status: 201, headers: { "Content-Type": "application/json" } },
			);
		},
	});

	const result = await svc.createSnapTransaction(createSampleSnapRequest());
	assert.equal(capturedUrl, MIDTRANS_SANDBOX_SNAP_API_URL);
	assert.equal(
		capturedAuth,
		`Basic ${Buffer.from("SB-Mid-server-TESTKEY:").toString("base64")}`,
	);
	assert.ok(capturedBody);
	assert.equal(
		(capturedBody as MidtransSnapTransactionPayload).transaction_details
			.gross_amount,
		825_000,
	);
	assert.equal(result.midtransOrderId, "INV-261129-001-A1");
	assert.equal(result.snapToken, "11111111-snap-token-a1");
	assert.equal(
		result.snapRedirectUrl,
		"https://app.sandbox.midtrans.com/snap/v4/redirection/11111111-snap-token-a1",
	);

	const failingSvc = createMidtransService({
		now: () => fixedNow,
		getConfig: () => ({
			isProduction: false,
			serverKey: "SB-Mid-server-TESTKEY",
		}),
		fetchFn: async () =>
			new Response(
				JSON.stringify({
					error_messages: [
						"transaction_details.order_id has already been utilized",
					],
				}),
				{ status: 400, headers: { "Content-Type": "application/json" } },
			),
	});

	await assert.rejects(
		() => failingSvc.createSnapTransaction(createSampleSnapRequest()),
		(err) =>
			err instanceof ApiDomainError &&
			err.status === 502 &&
			err.code === "MIDTRANS_API_ERROR",
	);
});

test("TASK-305 DoD: checkout creates -A1 Snap payment, retry-payment creates -A2/-A3 preserving order_number, and guards expired/paid orders", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	let currentNow = new Date("2026-11-29T10:00:00.000Z");
	const createdUserIds: string[] = [];
	const createdCategoryIds: string[] = [];
	const createdProductIds: string[] = [];
	const createdVariantIds: string[] = [];
	const createdVoucherIds: string[] = [];
	const createdOrderIds: string[] = [];

	let activeUser!: {
		id: string;
		email: string;
		name: string;
		phone?: string | null;
	};
	const sentMidtransPayloads: MidtransSnapTransactionPayload[] = [];

	// Validate live Hono route guards & RPC client shape
	const unauthRetry = await app.request(
		"/api/orders/11111111-1111-4111-8111-111111111111/retry-payment",
		{ method: "POST" },
	);
	assert.equal(unauthRetry.status, 401);
	assert.equal(typeof api.orders[":id"]["retry-payment"].$post, "function");
	const rpcClient = testClient<AppType>(app);
	assert.equal(
		typeof rpcClient.api.orders[":id"]["retry-payment"].$post,
		"function",
	);

	try {
		const [customerA, customerB] = await db
			.insert(users)
			.values([
				{
					name: "Rania Putri",
					email: `midtrans-a-${suffix}@noctura.test`,
					phone: "081288899900",
					role: "customer",
				},
				{
					name: "Dimas Pratama",
					email: `midtrans-b-${suffix}@noctura.test`,
					phone: "081355544433",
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

		const [categoryRow] = await db
			.insert(categories)
			.values({
				name: `Midtrans Cat ${suffix}`,
				slug: `midtrans-cat-${suffix}`,
			})
			.returning({ id: categories.id });
		createdCategoryIds.push(categoryRow.id);

		const [productRow] = await db
			.insert(products)
			.values({
				categoryId: categoryRow.id,
				parentSku: `NOC-MT-${suffix}`,
				name: "Noctura | Silk Dress | Midnight",
				slug: `noctura-mt-${suffix}`,
				description: "Silk evening dress",
				genderAudience: "women",
				basePriceIdr: 600_000,
				status: "published",
			})
			.returning({ id: products.id });
		createdProductIds.push(productRow.id);

		const [variantRow] = await db
			.insert(productVariants)
			.values({
				productId: productRow.id,
				sku: `NOC-MT-${suffix}-M`,
				colorName: "Midnight",
				colorHex: "#191970",
				sizeLabel: "M",
				priceIdr: 600_000,
				stockQuantity: 10,
				reservedQuantity: 0,
				weightGrams: 400,
				lengthCm: 30,
				widthCm: 22,
				heightCm: 5,
				isActive: true,
			})
			.returning({ id: productVariants.id });
		createdVariantIds.push(variantRow.id);

		const voucherCode = `SNAP50_${suffix.toUpperCase()}`;
		const [voucherRow] = await db
			.insert(vouchers)
			.values({
				code: voucherCode,
				discountType: "fixed_amount",
				discountValue: 50_000,
				minOrderIdr: 200_000,
				usageLimit: 10,
				usagePerUser: 1,
				usedCount: 0,
				startsAt: new Date(currentNow.getTime() - 3600_000),
				endsAt: new Date(currentNow.getTime() + 86_400_000),
				isActive: true,
			})
			.returning({ id: vouchers.id });
		createdVoucherIds.push(voucherRow.id);

		let tokenCounter = 0;
		const midtransSvc = createMidtransService({
			now: () => currentNow,
			getConfig: () => ({
				isProduction: false,
				serverKey: "SB-Mid-server-INTEGRATION",
			}),
			fetchFn: async (_url, init) => {
				tokenCounter += 1;
				const parsedBody = JSON.parse(
					String(init?.body ?? "{}"),
				) as MidtransSnapTransactionPayload;
				sentMidtransPayloads.push(parsedBody);
				const token = `snap-token-${suffix}-${tokenCounter}`;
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
			now: () => currentNow,
		});

		const testApp = new Hono<AuthEnv>();
		testApp.onError(errorHandler);
		const authMiddleware = createTestAuthMiddleware(() => activeUser);
		testApp.route(
			"/api/checkout",
			createCheckoutRoute({ service: checkoutSvc, authMiddleware }),
		);
		testApp.route(
			"/api",
			createPaymentsRoute({ service: midtransSvc, authMiddleware }),
		);

		const checkoutRes = await testApp.request("/api/checkout", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Idempotency-Key": `mt-idem-${suffix}`,
			},
			body: JSON.stringify({
				shippingAddress: {
					recipientName: "Rania Putri",
					recipientPhone: "081288899900",
					addressLine: "Jl. Dharmawangsa No. 5",
					rajaongkirSubdistrictId: 17545,
					provinceName: "DKI Jakarta",
					cityName: "Jakarta Selatan",
					districtName: "Kebayoran Baru",
					subdistrictName: "Pulo",
					postalCode: "12160",
				},
				items: [{ variantId: variantRow.id, quantity: 2 }],
				courierCode: "jne",
				courierService: "REG",
				voucherCode,
			}),
		});

		assert.equal(checkoutRes.status, 201);
		const checkoutBody = (await checkoutRes.json()) as CheckoutResponse;
		createdOrderIds.push(checkoutBody.order.id);

		// 2 * 600_000 + 25_000 - 50_000 = 1_175_000
		assert.equal(checkoutBody.order.grandTotalIdr, 1_175_000);
		assert.ok(checkoutBody.order.payment);
		assert.equal(
			checkoutBody.order.payment.midtransOrderId,
			`${checkoutBody.order.orderNumber}-A1`,
		);
		assert.equal(checkoutBody.order.payment.midtransStatus, "initiated");
		assert.equal(checkoutBody.order.payment.grossAmountIdr, 1_175_000);
		assert.equal(
			sentMidtransPayloads[0]?.transaction_details.gross_amount,
			1_175_000,
		);
		assert.equal(
			sentMidtransPayloads[0]?.item_details[0]?.name.includes("|"),
			false,
		);

		// Retry payment -> -A2 while order_number remains unchanged
		const retry2Res = await testApp.request(
			`/api/orders/${checkoutBody.order.id}/retry-payment`,
			{ method: "POST" },
		);
		assert.equal(retry2Res.status, 201);
		const retry2Body = (await retry2Res.json()) as RetryPaymentResponse;
		assert.equal(retry2Body.attempt, 2);
		assert.equal(retry2Body.orderNumber, checkoutBody.order.orderNumber);
		assert.equal(
			retry2Body.payment.midtransOrderId,
			`${checkoutBody.order.orderNumber}-A2`,
		);
		assert.notEqual(
			retry2Body.payment.snapToken,
			checkoutBody.order.payment.snapToken,
		);

		// Retry payment again -> -A3
		const retry3Res = await testApp.request(
			`/api/orders/${checkoutBody.order.id}/retry-payment`,
			{ method: "POST" },
		);
		assert.equal(retry3Res.status, 201);
		const retry3Body = (await retry3Res.json()) as RetryPaymentResponse;
		assert.equal(retry3Body.attempt, 3);
		assert.equal(
			retry3Body.payment.midtransOrderId,
			`${checkoutBody.order.orderNumber}-A3`,
		);

		// Invalid UUID param -> 400
		const badUuidRes = await testApp.request(
			"/api/orders/not-a-uuid/retry-payment",
			{ method: "POST" },
		);
		assert.equal(badUuidRes.status, 400);

		// Cross-user retry -> 404
		activeUser = customerB;
		const crossUserRes = await testApp.request(
			`/api/orders/${checkoutBody.order.id}/retry-payment`,
			{ method: "POST" },
		);
		assert.equal(crossUserRes.status, 404);

		// Expired reservation -> 409 RESERVATION_EXPIRED
		activeUser = customerA;
		currentNow = new Date(
			new Date(checkoutBody.order.reservedUntil).getTime() + 1000,
		);
		const expiredRes = await testApp.request(
			`/api/orders/${checkoutBody.order.id}/retry-payment`,
			{ method: "POST" },
		);
		assert.equal(expiredRes.status, 409);
		const expiredErr = (await expiredRes.json()) as {
			error: { code: string };
		};
		assert.equal(expiredErr.error.code, "RESERVATION_EXPIRED");

		// Reset clock, mark payment as settlement, verify 409 ORDER_ALREADY_PAID
		currentNow = new Date("2026-11-29T10:05:00.000Z");
		await db
			.update(payments)
			.set({ midtransStatus: "settlement", settledAt: currentNow })
			.where(eq(payments.id, retry3Body.payment.id));

		const alreadyPaidRes = await testApp.request(
			`/api/orders/${checkoutBody.order.id}/retry-payment`,
			{ method: "POST" },
		);
		assert.equal(alreadyPaidRes.status, 409);
		const alreadyPaidErr = (await alreadyPaidRes.json()) as {
			error: { code: string };
		};
		assert.equal(alreadyPaidErr.error.code, "ORDER_ALREADY_PAID");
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
