import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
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
import { type AuthEnv, requireRole } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createInventoryRoute } from "@/server/routes/inventory";
import { catalogService } from "@/server/services/catalog.service";
import { createCheckoutService } from "@/server/services/checkout.service";
import { createMidtransService } from "@/server/services/midtrans.service";
import {
	computeMidtransSignature,
	createWebhookHandlerService,
} from "@/server/services/webhook-handler.service";
import type { StockCleanerLogger } from "@/server/types/stock-cleaner";
import {
	AUTO_EXPIRED_CANCEL_REASON,
	AUTO_EXPIRED_MOVEMENT_NOTES,
	createStockCleanerWorker,
} from "@/server/workers/stock-cleaner.worker";
import type { ShippingQuoteResponse } from "@/shared/schemas/shipping";
import { parseWorkerCliArgs } from "../scripts/run-stock-worker";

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

function createSpyLogger(): {
	logger: StockCleanerLogger;
	infoLogs: Array<{ message: string; meta?: Record<string, unknown> }>;
	warnLogs: Array<{ message: string; meta?: Record<string, unknown> }>;
	errorLogs: Array<{ message: string; meta?: Record<string, unknown> }>;
} {
	const infoLogs: Array<{ message: string; meta?: Record<string, unknown> }> =
		[];
	const warnLogs: Array<{ message: string; meta?: Record<string, unknown> }> =
		[];
	const errorLogs: Array<{ message: string; meta?: Record<string, unknown> }> =
		[];

	return {
		infoLogs,
		warnLogs,
		errorLogs,
		logger: {
			info(message, meta) {
				infoLogs.push({ message, meta });
			},
			warn(message, meta) {
				warnLogs.push({ message, meta });
			},
			error(message, meta) {
				errorLogs.push({ message, meta });
			},
		},
	};
}

function createTestUserMiddleware(
	role: "customer" | "warehouse_staff" | "admin",
): MiddlewareHandler<AuthEnv> {
	return async (c, next) => {
		c.set("user", {
			id: "00000000-0000-4000-8000-000000000010",
			email: `${role}@noctura.test`,
			name: `Test ${role}`,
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
			id: "00000000-0000-4000-8000-000000000011",
			userId: "00000000-0000-4000-8000-000000000010",
			token: "test-session-token",
			expiresAt: new Date(Date.now() + 3600_000),
			createdAt: new Date(),
			updatedAt: new Date(),
			ipAddress: "127.0.0.1",
			userAgent: "stock-cleaner-test",
			impersonatedBy: null,
		} as AuthEnv["Variables"]["session"]);
		await next();
	};
}

test("TASK-307: releases expired stock, restores PDP availability and voucher quota, cancels Midtrans Snap, and guards against late webhooks", async (t) => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const createdOrderIds: string[] = [];
	const createdMidtransOrderIds: string[] = [];
	const createdVariantIds: string[] = [];
	const createdProductIds: string[] = [];
	const createdCategoryIds: string[] = [];
	const createdVoucherIds: string[] = [];
	const createdUserIds: string[] = [];

	t.after(async () => {
		if (createdMidtransOrderIds.length > 0) {
			await db
				.delete(paymentWebhookLogs)
				.where(
					inArray(paymentWebhookLogs.midtransOrderId, createdMidtransOrderIds),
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
	});

	const [buyer] = await db
		.insert(users)
		.values({
			name: "Rina Kusuma",
			email: `cleaner-buyer-${suffix}@noctura.test`,
			phone: "081234567890",
			role: "customer",
		})
		.returning({ id: users.id, email: users.email, name: users.name });
	createdUserIds.push(buyer.id);

	const [category] = await db
		.insert(categories)
		.values({
			name: `Cleaner Cat ${suffix}`,
			slug: `cleaner-cat-${suffix}`,
		})
		.returning({ id: categories.id });
	createdCategoryIds.push(category.id);

	const productSlug = `noctura-linen-blazer-${suffix}`;
	const [product] = await db
		.insert(products)
		.values({
			categoryId: category.id,
			parentSku: `NOC-SC-${suffix}`,
			name: "Noctura Linen Blazer",
			slug: productSlug,
			description: "Tailored linen blazer",
			genderAudience: "women",
			basePriceIdr: 450_000,
			status: "published",
		})
		.returning({ id: products.id });
	createdProductIds.push(product.id);

	const [variant] = await db
		.insert(productVariants)
		.values({
			productId: product.id,
			sku: `NOC-SC-${suffix}-M`,
			colorName: "Sand",
			colorHex: "#D6C5B3",
			sizeLabel: "M",
			priceIdr: 450_000,
			stockQuantity: 5,
			reservedQuantity: 0,
			weightGrams: 400,
			lengthCm: 30,
			widthCm: 24,
			heightCm: 6,
			isActive: true,
		})
		.returning({ id: productVariants.id });
	createdVariantIds.push(variant.id);

	const checkoutTime = new Date("2026-11-30T08:00:00.000Z");
	const [voucher] = await db
		.insert(vouchers)
		.values({
			code: `CLEANER-${suffix.toUpperCase()}`,
			discountType: "fixed_amount",
			discountValue: 50_000,
			minOrderIdr: 100_000,
			usageLimit: 5,
			usagePerUser: 1,
			usedCount: 0,
			startsAt: new Date("2026-11-01T00:00:00.000Z"),
			endsAt: new Date("2026-12-31T00:00:00.000Z"),
			isActive: true,
		})
		.returning({ id: vouchers.id, code: vouchers.code });
	createdVoucherIds.push(voucher.id);

	const midtransCalls: Array<{
		url: string;
		method?: string;
		auth?: string;
	}> = [];
	const midtransServerKey = "SB-Mid-server-cleaner-key";
	const signatureKey = "sig-cleaner-test-2026";

	const stubMidtrans = createMidtransService({
		getConfig: () => ({
			isProduction: false,
			serverKey: midtransServerKey,
		}),
		now: () => checkoutTime,
		fetchFn: (async (input, init) => {
			const url = String(input);
			const headers = new Headers(init?.headers);
			midtransCalls.push({
				url,
				method: init?.method,
				auth: headers.get("Authorization") ?? undefined,
			});

			if (url.endsWith("/snap/v1/transactions")) {
				return new Response(
					JSON.stringify({
						token: `snap-tok-${suffix}`,
						redirect_url: `https://app.sandbox.midtrans.com/snap/v4/redirection/${suffix}`,
					}),
					{ status: 201, headers: { "Content-Type": "application/json" } },
				);
			}

			if (url.includes("/v2/") && url.endsWith("/cancel")) {
				return new Response(
					JSON.stringify({
						status_code: "200",
						status_message: "Success, transaction is canceled",
						transaction_status: "cancel",
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}

			throw new Error(`Unexpected Midtrans URL: ${url}`);
		}) as typeof fetch,
	});

	const checkoutSvc = createCheckoutService({
		paymentGateway: stubMidtrans,
		resolveShippingQuote: createStubShippingQuoteResolver(),
		now: () => checkoutTime,
	});

	const checkoutRes = await checkoutSvc.createCheckout(
		{
			id: buyer.id,
			email: buyer.email,
			name: buyer.name,
			phone: "081234567890",
		},
		{
			shippingAddress: {
				recipientName: "Rina Kusuma",
				recipientPhone: "081234567890",
				addressLine: "Jl. Kemang Raya No. 10",
				rajaongkirSubdistrictId: 17545,
				provinceName: "DKI Jakarta",
				cityName: "Jakarta Selatan",
				districtName: "Mampang Prapatan",
				subdistrictName: "Bangka",
				postalCode: "12730",
			},
			items: [{ variantId: variant.id, quantity: 2 }],
			courierCode: "jne",
			courierService: "REG",
			voucherCode: voucher.code,
		},
		`sc-idem-${suffix}`,
	);

	createdOrderIds.push(checkoutRes.order.id);
	assert.ok(checkoutRes.order.payment);
	createdMidtransOrderIds.push(checkoutRes.order.payment.midtransOrderId);

	// Before expiry: PDP must reflect reserved stock (5 - 2 = 3 available)
	const pdpBefore = await catalogService.getProductBySlug(productSlug);
	const variantBefore = pdpBefore.variants.find((v) => v.id === variant.id);
	assert.equal(variantBefore?.availableQuantity, 3);

	const [voucherAfterCheckout] = await db
		.select({ usedCount: vouchers.usedCount })
		.from(vouchers)
		.where(eq(vouchers.id, voucher.id));
	assert.equal(voucherAfterCheckout.usedCount, 1);

	// Expire reservation timestamp in DB (reserved_until = 09:00, worker runs at 10:00)
	const expiredAt = new Date("2026-11-30T09:00:00.000Z");
	await db
		.update(orders)
		.set({ reservedUntil: expiredAt })
		.where(eq(orders.id, checkoutRes.order.id));

	const spy = createSpyLogger();
	const workerRunAt = new Date("2026-11-30T10:00:00.000Z");
	const cleaner = createStockCleanerWorker({
		midtransGateway: stubMidtrans,
		now: () => workerRunAt,
		logger: spy.logger,
	});

	// Dry-run first must report eligible order without mutating DB or calling Midtrans
	const dryResult = await cleaner.run({ dryRun: true });
	assert.equal(dryResult.dryRun, true);
	assert.ok(
		dryResult.cancelledOrders.some((o) => o.id === checkoutRes.order.id),
	);
	assert.equal(
		midtransCalls.filter((c) => c.url.endsWith("/cancel")).length,
		0,
	);

	// Real worker run
	const result = await cleaner.run({ batchSize: 20, maxBatches: 5 });
	assert.equal(result.dryRun, false);
	assert.ok(result.cancelledOrderCount >= 1);
	const cancelledSummary = result.cancelledOrders.find(
		(o) => o.id === checkoutRes.order.id,
	);
	assert.ok(cancelledSummary);
	assert.equal(cancelledSummary.releasedUnits, 2);
	assert.equal(result.midtransCancelledCount >= 1, true);

	// Verify Midtrans POST /v2/{midtrans_order_id}/cancel was invoked with Basic auth
	const cancelCalls = midtransCalls.filter((c) => c.url.endsWith("/cancel"));
	assert.equal(cancelCalls.length, 1);
	assert.equal(
		cancelCalls[0]?.url,
		`https://api.sandbox.midtrans.com/v2/${encodeURIComponent(checkoutRes.order.payment.midtransOrderId)}/cancel`,
	);
	assert.equal(cancelCalls[0]?.method, "POST");
	assert.ok(cancelCalls[0]?.auth?.startsWith("Basic "));

	// Verify DB order, payment, stock_movements, voucher, and PDP availability
	const [orderAfter] = await db
		.select()
		.from(orders)
		.where(eq(orders.id, checkoutRes.order.id));
	assert.equal(orderAfter.orderStatus, "cancelled");
	assert.equal(orderAfter.paymentStatus, "expired");
	assert.equal(orderAfter.cancelReason, AUTO_EXPIRED_CANCEL_REASON);
	assert.ok(orderAfter.cancelledAt);

	const [paymentAfter] = await db
		.select()
		.from(payments)
		.where(eq(payments.id, checkoutRes.order.payment.id));
	assert.equal(paymentAfter.midtransStatus, "cancel");

	const [variantAfter] = await db
		.select()
		.from(productVariants)
		.where(eq(productVariants.id, variant.id));
	assert.equal(variantAfter.stockQuantity, 5);
	assert.equal(variantAfter.reservedQuantity, 0);

	// Acceptance Criteria: Released stock is immediately visible on PDP
	const pdpAfter = await catalogService.getProductBySlug(productSlug);
	const variantPdpAfter = pdpAfter.variants.find((v) => v.id === variant.id);
	assert.equal(variantPdpAfter?.availableQuantity, 5);

	const releaseMovements = await db
		.select()
		.from(stockMovements)
		.where(
			and(
				eq(stockMovements.referenceId, checkoutRes.order.id),
				eq(stockMovements.movementType, "release"),
			),
		);
	assert.equal(releaseMovements.length, 1);
	assert.equal(releaseMovements[0]?.quantityDelta, 2);
	assert.equal(releaseMovements[0]?.notes, AUTO_EXPIRED_MOVEMENT_NOTES);
	assert.equal(releaseMovements[0]?.actorId, null);

	const [voucherAfterRelease] = await db
		.select({ usedCount: vouchers.usedCount })
		.from(vouchers)
		.where(eq(vouchers.id, voucher.id));
	assert.equal(voucherAfterRelease.usedCount, 0);

	// Acceptance Criteria: Execution logs clearly record cancelled count
	const completionLog = spy.infoLogs.find((entry) =>
		entry.message.includes("cancelled"),
	);
	assert.ok(completionLog);
	assert.equal(
		completionLog.meta?.cancelledOrderCount,
		result.cancelledOrderCount,
	);

	// Late Midtrans cancel/expire webhook after worker cancellation must be idempotently ignored
	const webhookSvc = createWebhookHandlerService({
		getSignatureKeys: () => ({ currentKey: signatureKey }),
		now: () => new Date("2026-11-30T10:05:00.000Z"),
	});
	const grossStr = `${checkoutRes.order.grandTotalIdr}.00`;
	const lateWebhookRes = await webhookSvc.handleMidtransNotification({
		order_id: checkoutRes.order.payment.midtransOrderId,
		status_code: "200",
		gross_amount: grossStr,
		transaction_status: "cancel",
		signature_key: computeMidtransSignature({
			orderId: checkoutRes.order.payment.midtransOrderId,
			statusCode: "200",
			grossAmount: grossStr,
			secretKey: signatureKey,
		}),
	});
	assert.equal(lateWebhookRes.action, "ignored_out_of_order");

	const [voucherFinal] = await db
		.select({ usedCount: vouchers.usedCount })
		.from(vouchers)
		.where(eq(vouchers.id, voucher.id));
	assert.equal(voucherFinal.usedCount, 0);
});

test("TASK-307: FOR UPDATE SKIP LOCKED skips locked in-flight orders without blocking and leaves non-expired orders intact", async (t) => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const createdOrderIds: string[] = [];
	const createdVariantIds: string[] = [];
	const createdProductIds: string[] = [];
	const createdCategoryIds: string[] = [];
	const createdUserIds: string[] = [];

	t.after(async () => {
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
	});

	const [buyer] = await db
		.insert(users)
		.values({
			name: "Budi Santoso",
			email: `skip-lock-${suffix}@noctura.test`,
			phone: "081311122233",
			role: "customer",
		})
		.returning({ id: users.id, email: users.email, name: users.name });
	createdUserIds.push(buyer.id);

	const [category] = await db
		.insert(categories)
		.values({
			name: `SkipLock Cat ${suffix}`,
			slug: `skiplock-cat-${suffix}`,
		})
		.returning({ id: categories.id });
	createdCategoryIds.push(category.id);

	const [product] = await db
		.insert(products)
		.values({
			categoryId: category.id,
			parentSku: `NOC-SL-${suffix}`,
			name: "Noctura Trench Coat",
			slug: `noctura-trench-${suffix}`,
			description: "Cotton trench coat",
			genderAudience: "unisex",
			basePriceIdr: 800_000,
			status: "published",
		})
		.returning({ id: products.id });
	createdProductIds.push(product.id);

	const [variant] = await db
		.insert(productVariants)
		.values({
			productId: product.id,
			sku: `NOC-SL-${suffix}-L`,
			colorName: "Olive",
			colorHex: "#556B2F",
			sizeLabel: "L",
			priceIdr: 800_000,
			stockQuantity: 10,
			reservedQuantity: 0,
			weightGrams: 700,
			lengthCm: 35,
			widthCm: 28,
			heightCm: 8,
			isActive: true,
		})
		.returning({ id: productVariants.id });
	createdVariantIds.push(variant.id);

	const checkoutTime = new Date("2026-11-30T08:00:00.000Z");
	const checkoutSvc = createCheckoutService({
		paymentGateway: null,
		resolveShippingQuote: createStubShippingQuoteResolver(),
		now: () => checkoutTime,
	});

	const shippingAddress = {
		recipientName: "Budi Santoso",
		recipientPhone: "081311122233",
		addressLine: "Jl. Sudirman No. 50",
		rajaongkirSubdistrictId: 17545,
		provinceName: "DKI Jakarta",
		cityName: "Jakarta Selatan",
		districtName: "Kebayoran Baru",
		subdistrictName: "Senayan",
		postalCode: "12190",
	};

	const orderLocked = await checkoutSvc.createCheckout(
		{ id: buyer.id, email: buyer.email, name: buyer.name },
		{
			shippingAddress,
			items: [{ variantId: variant.id, quantity: 1 }],
			courierCode: "jne",
			courierService: "REG",
		},
		`sl-1-${suffix}`,
	);
	const orderUnlocked = await checkoutSvc.createCheckout(
		{ id: buyer.id, email: buyer.email, name: buyer.name },
		{
			shippingAddress,
			items: [{ variantId: variant.id, quantity: 2 }],
			courierCode: "jne",
			courierService: "REG",
		},
		`sl-2-${suffix}`,
	);
	const orderActive = await checkoutSvc.createCheckout(
		{ id: buyer.id, email: buyer.email, name: buyer.name },
		{
			shippingAddress,
			items: [{ variantId: variant.id, quantity: 3 }],
			courierCode: "jne",
			courierService: "REG",
		},
		`sl-3-${suffix}`,
	);
	createdOrderIds.push(
		orderLocked.order.id,
		orderUnlocked.order.id,
		orderActive.order.id,
	);

	// Expire orderLocked & orderUnlocked, keep orderActive in the future
	await db
		.update(orders)
		.set({ reservedUntil: new Date("2026-11-30T09:00:00.000Z") })
		.where(inArray(orders.id, [orderLocked.order.id, orderUnlocked.order.id]));
	await db
		.update(orders)
		.set({ reservedUntil: new Date("2026-11-30T15:00:00.000Z") })
		.where(eq(orders.id, orderActive.order.id));

	let signalLockAcquired!: () => void;
	const lockAcquired = new Promise<void>((resolve) => {
		signalLockAcquired = resolve;
	});
	let releaseLock!: () => void;
	const lockReleased = new Promise<void>((resolve) => {
		releaseLock = resolve;
	});

	// Hold an active FOR UPDATE lock on orderLocked in a separate transaction
	const lockHolderTx = db.transaction(async (tx) => {
		await tx
			.select({ id: orders.id })
			.from(orders)
			.where(eq(orders.id, orderLocked.order.id))
			.for("update");
		signalLockAcquired();
		await lockReleased;
	});

	await lockAcquired;

	const spy = createSpyLogger();
	const cleaner = createStockCleanerWorker({
		midtransGateway: null,
		now: () => new Date("2026-11-30T10:00:00.000Z"),
		logger: spy.logger,
	});

	try {
		const firstRun = await cleaner.run({ batchSize: 50, maxBatches: 1 });
		const firstCancelledIds = new Set(
			firstRun.cancelledOrders.map((order) => order.id),
		);
		assert.equal(firstCancelledIds.has(orderUnlocked.order.id), true);
		assert.equal(firstCancelledIds.has(orderLocked.order.id), false);
		assert.equal(firstCancelledIds.has(orderActive.order.id), false);
	} finally {
		releaseLock();
		await lockHolderTx;
	}

	// Once lock is released, next worker run picks up orderLocked cleanly
	const secondRun = await cleaner.run({ batchSize: 50, maxBatches: 1 });
	const secondCancelledIds = new Set(
		secondRun.cancelledOrders.map((order) => order.id),
	);
	assert.equal(secondCancelledIds.has(orderLocked.order.id), true);
	assert.equal(secondCancelledIds.has(orderActive.order.id), false);

	// Only orderActive's 3 units remain reserved
	const [variantFinal] = await db
		.select({ reservedQuantity: productVariants.reservedQuantity })
		.from(productVariants)
		.where(eq(productVariants.id, variant.id));
	assert.equal(variantFinal.reservedQuantity, 3);
});

test("TASK-307: Midtrans cancel API maps 404/412/failures gracefully, Hono route enforces RBAC, and CLI parser validates flags", async () => {
	const midtrans404 = createMidtransService({
		getConfig: () => ({ isProduction: false, serverKey: "SB-test" }),
		fetchFn: (async () =>
			new Response(
				JSON.stringify({
					status_code: "404",
					status_message: "Transaction doesn't exist.",
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			)) as typeof fetch,
	});
	const res404 = await midtrans404.cancelPaymentTransaction("INV-TEST-A1");
	assert.equal(res404.outcome, "not_found_on_gateway");

	const midtrans412 = createMidtransService({
		getConfig: () => ({ isProduction: true, serverKey: "Mid-prod" }),
		fetchFn: (async (url) => {
			assert.equal(
				String(url),
				"https://api.midtrans.com/v2/INV-TEST-A2/cancel",
			);
			return new Response(
				JSON.stringify({
					status_code: "412",
					status_message:
						"Merchant cannot modify the status of the transaction",
				}),
				{ status: 412, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch,
	});
	const res412 = await midtrans412.cancelPaymentTransaction("INV-TEST-A2");
	assert.equal(res412.outcome, "already_finalized");

	const midtransErr = createMidtransService({
		getConfig: () => ({ isProduction: false, serverKey: "SB-test" }),
		fetchFn: (async () => {
			throw new Error("ECONNRESET");
		}) as typeof fetch,
	});
	const resErr = await midtransErr.cancelPaymentTransaction("INV-TEST-A3");
	assert.equal(resErr.outcome, "failed");

	// Hono route authorization + execution
	const stubWorker = {
		async run(options?: { dryRun?: boolean; batchSize?: number }) {
			return {
				runId: "run-stub-1",
				dryRun: Boolean(options?.dryRun),
				startedAt: "2026-11-30T10:00:00.000Z",
				finishedAt: "2026-11-30T10:00:00.050Z",
				durationMs: 50,
				batchesProcessed: 1,
				cancelledOrderCount: 0,
				releasedVariantUnits: 0,
				midtransCancelledCount: 0,
				midtransSkippedCount: 0,
				midtransFailedCount: 0,
				cancelledOrders: [],
				midtransCancelOutcomes: [],
			};
		},
	};

	const customerApp = new Hono<AuthEnv>();
	customerApp.onError(errorHandler);
	customerApp.route(
		"/api/admin/inventory",
		createInventoryRoute({
			cleanerWorker: stubWorker,
			adjustMiddleware: async (c, next) => {
				await createTestUserMiddleware("customer")(c, async () => {});
				return requireRole(["warehouse_staff"])(c, next);
			},
		}),
	);

	const forbiddenRes = await customerApp.request(
		"/api/admin/inventory/release-expired",
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ dryRun: true }),
		},
	);
	assert.equal(forbiddenRes.status, 403);

	const staffApp = new Hono<AuthEnv>();
	staffApp.onError(errorHandler);
	staffApp.route(
		"/api/admin/inventory",
		createInventoryRoute({
			cleanerWorker: stubWorker,
			adjustMiddleware: createTestUserMiddleware("warehouse_staff"),
		}),
	);

	const okRes = await staffApp.request("/api/admin/inventory/release-expired", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ dryRun: true, batchSize: 25 }),
	});
	assert.equal(okRes.status, 200);
	const okBody = (await okRes.json()) as { runId: string; dryRun: boolean };
	assert.equal(okBody.runId, "run-stub-1");
	assert.equal(okBody.dryRun, true);

	// CLI arg parser
	assert.deepEqual(
		parseWorkerCliArgs(["--dry-run", "--batch-size=25", "--max-batches=3"]),
		{
			help: false,
			options: { dryRun: true, batchSize: 25, maxBatches: 3 },
		},
	);
	assert.throws(() => parseWorkerCliArgs(["--batch-size=0"]));
	assert.throws(() => parseWorkerCliArgs(["--unknown"]));
});
