import "dotenv/config";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { inArray } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { db } from "@/db";
import { users } from "@/db/schema/auth";
import {
	categories,
	products,
	productVariants,
	stockMovements,
} from "@/db/schema/catalog";
import { payments, shipments } from "@/db/schema/logistics";
import { orders } from "@/db/schema/orders";
import type { AuthEnv } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createCheckoutRoute } from "@/server/routes/checkout";
import { createCheckoutService } from "@/server/services/checkout.service";
import type { SnapPaymentGateway } from "@/server/types/checkout";
import type { CheckoutResponse } from "@/shared/schemas/checkout";
import type { ShippingQuoteResponse } from "@/shared/schemas/shipping";
import {
	DEFAULT_REPORT_PATH,
	parseSimulationCliArgs,
	resolveSafeWorkspacePath,
	runFlashSaleSimulation,
} from "../../scripts/simulate-flash-sale";

function createStubShippingQuoteResolver() {
	return async (input: {
		destinationSubdistrictId: number;
		items: Array<{ variantId: string; quantity: number }>;
	}): Promise<ShippingQuoteResponse> => ({
		originSubdistrictId: 17543,
		destinationSubdistrictId: input.destinationSubdistrictId,
		weightSummary: {
			rawActualWeightGrams: 700,
			actualWeightGrams: 800,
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
				costIdr: 24_000,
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

function createMappedAuthMiddleware(
	usersById: ReadonlyMap<string, { id: string; email: string; name: string }>,
): MiddlewareHandler<AuthEnv> {
	return async (c, next) => {
		const userId = c.req.header("x-test-user-id");
		const actor = userId ? usersById.get(userId) : undefined;
		if (!actor) {
			return c.json(
				{ error: "Unauthorized", message: "Invalid test user" },
				401,
			);
		}
		c.set("user", {
			id: actor.id,
			email: actor.email,
			name: actor.name,
			phone: "081234567890",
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
			id: `sess-${actor.id}`,
			userId: actor.id,
			token: `tok-${actor.id}`,
			expiresAt: new Date(Date.now() + 3600_000),
			createdAt: new Date(),
			updatedAt: new Date(),
			ipAddress: "127.0.0.1",
			userAgent: "concurrency-checkout-test",
			impersonatedBy: null,
		} as AuthEnv["Variables"]["session"]);
		await next();
	};
}

test("TASK-701: 100 concurrent checkouts vs 5 stock yield 0% overselling, 5 HTTP 201 + Snap tokens, 95 HTTP 409, zero deadlocks, and full auto-release", async () => {
	const result = await runFlashSaleSimulation({
		concurrency: 100,
		stockQuantity: 5,
		driver: "neon",
		reportOutPath: DEFAULT_REPORT_PATH,
		verifyAutoRelease: true,
	});

	assert.equal(result.http201Count, 5);
	assert.equal(result.snapTokensIssuedCount, 5);
	assert.equal(result.http409Count, 95);
	assert.equal(result.errorCodes.INSUFFICIENT_STOCK, 95);
	assert.equal(result.unexpectedStatusCount, 0);
	assert.deepEqual(result.unexpectedStatuses, []);
	assert.equal(result.deadlockCount, 0);

	assert.equal(result.finalStockQuantity, 5);
	assert.equal(result.finalReservedQuantity, 5);
	assert.equal(result.oversellUnits, 0);
	assert.equal(result.oversellRatePercent, 0);

	assert.equal(result.persistedOrdersCount, 5);
	assert.equal(result.persistedOrderItemsQtySum, 5);
	assert.equal(result.persistedPaymentsCount, 5);
	assert.equal(result.reserveMovementsQtySum, -5);
	assert.ok(
		result.amortizedTxMs < 250,
		`Expected amortized tx time < 250ms, got ${result.amortizedTxMs}ms`,
	);

	assert.ok(result.autoRelease?.executed);
	assert.equal(result.autoRelease.cancelledOrderCount, 5);
	assert.equal(result.autoRelease.releasedVariantUnits, 5);
	assert.equal(result.autoRelease.midtransCancelledCount, 5);
	assert.equal(result.autoRelease.finalStockQuantity, 5);
	assert.equal(result.autoRelease.finalReservedQuantity, 0);
	assert.equal(result.autoRelease.releaseMovementsCount, 5);
	assert.equal(result.autoRelease.releaseMovementsQtySum, 5);

	assert.ok(result.reportPath);
	const reportAbsPath = path.resolve(process.cwd(), result.reportPath);
	const reportText = await readFile(reportAbsPath, "utf8");
	assert.match(reportText, /PASS/);
	assert.match(reportText, /0\.00%/);
	assert.doesNotMatch(reportText, /postgresql:\/\//i);
	assert.doesNotMatch(reportText, /MIDTRANS_SERVER_KEY/);
	assert.doesNotMatch(reportText, /BETTER_AUTH_SECRET/);
});

test("TASK-701: 200 concurrent stress burst vs 5 stock sustains 0% overselling and zero deadlocks", async () => {
	const result = await runFlashSaleSimulation({
		concurrency: 200,
		stockQuantity: 5,
		driver: "neon",
		reportOutPath: null,
		verifyAutoRelease: true,
	});

	assert.equal(result.http201Count, 5);
	assert.equal(result.snapTokensIssuedCount, 5);
	assert.equal(result.http409Count, 195);
	assert.equal(result.errorCodes.INSUFFICIENT_STOCK, 195);
	assert.equal(result.unexpectedStatusCount, 0);
	assert.equal(result.deadlockCount, 0);
	assert.equal(result.finalStockQuantity, 5);
	assert.equal(result.finalReservedQuantity, 5);
	assert.equal(result.oversellUnits, 0);
	assert.equal(result.oversellRatePercent, 0);
	assert.ok(
		result.amortizedTxMs < 250,
		`Expected amortized tx time < 250ms under 200 concurrency, got ${result.amortizedTxMs}ms`,
	);
	assert.equal(result.autoRelease?.finalReservedQuantity, 0);
});

test("TASK-701: reverse-ordered multi-SKU concurrency and idempotency-key race replay avoid deadlocks and double-reservation", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const createdUserIds: string[] = [];
	const createdCategoryIds: string[] = [];
	const createdProductIds: string[] = [];
	const createdVariantIds: string[] = [];
	const createdOrderIds: string[] = [];

	try {
		const insertedUsers = await db
			.insert(users)
			.values(
				Array.from({ length: 20 }, (_, idx) => ({
					name: `Multi SKU Buyer ${idx + 1}`,
					email: `multi-${suffix}-${idx + 1}@noctura.test`,
					role: "customer" as const,
				})),
			)
			.returning({ id: users.id, email: users.email, name: users.name });

		const usersById = new Map<
			string,
			{ id: string; email: string; name: string }
		>();
		for (const user of insertedUsers) {
			createdUserIds.push(user.id);
			usersById.set(user.id, user);
		}

		const [categoryRow] = await db
			.insert(categories)
			.values({
				name: `Multi SKU Cat ${suffix}`,
				slug: `multi-sku-cat-${suffix}`,
			})
			.returning({ id: categories.id });
		createdCategoryIds.push(categoryRow.id);

		const [productRow] = await db
			.insert(products)
			.values({
				categoryId: categoryRow.id,
				parentSku: `NOC-MS-${suffix}`,
				name: "Noctura Linen Set",
				slug: `noctura-linen-set-${suffix}`,
				description: "Multi-SKU deadlock verification set",
				genderAudience: "unisex",
				basePriceIdr: 450_000,
				status: "published",
			})
			.returning({ id: products.id });
		createdProductIds.push(productRow.id);

		const insertedVariants = await db
			.insert(productVariants)
			.values([
				{
					productId: productRow.id,
					sku: `NOC-MS-${suffix}-SAGE-M`,
					colorName: "Sage",
					colorHex: "#8A9A5B",
					sizeLabel: "M",
					priceIdr: 450_000,
					stockQuantity: 30,
					reservedQuantity: 0,
					weightGrams: 350,
					lengthCm: 30,
					widthCm: 22,
					heightCm: 6,
					isActive: true,
				},
				{
					productId: productRow.id,
					sku: `NOC-MS-${suffix}-OAT-L`,
					colorName: "Oatmeal",
					colorHex: "#DDD6CC",
					sizeLabel: "L",
					priceIdr: 470_000,
					stockQuantity: 30,
					reservedQuantity: 0,
					weightGrams: 380,
					lengthCm: 30,
					widthCm: 22,
					heightCm: 6,
					isActive: true,
				},
			])
			.returning({ id: productVariants.id });

		const [variantA, variantB] = [...insertedVariants].sort((a, b) =>
			a.id.localeCompare(b.id),
		);
		createdVariantIds.push(variantA.id, variantB.id);

		const snapGateway: SnapPaymentGateway = {
			async createSnapTransaction(req) {
				return {
					midtransOrderId: `${req.orderNumber}-A${req.attempt}`,
					snapToken: `snap-tok-${req.orderNumber}`,
					snapRedirectUrl: `https://app.sandbox.midtrans.com/snap/v2/vtweb/${req.orderNumber}`,
					expiresAt: req.reservedUntil,
				};
			},
		};

		const service = createCheckoutService({
			resolveShippingQuote: createStubShippingQuoteResolver(),
			paymentGateway: snapGateway,
		});

		const testApp = new Hono<AuthEnv>();
		testApp.onError(errorHandler);
		testApp.route(
			"/api/checkout",
			createCheckoutRoute({
				service,
				authMiddleware: createMappedAuthMiddleware(usersById),
			}),
		);

		const shippingAddress = {
			recipientName: "Multi SKU Buyer",
			recipientPhone: "081234567890",
			addressLine: "Jl. Braga No. 12",
			rajaongkirSubdistrictId: 17545,
			provinceName: "Jawa Barat",
			cityName: "Bandung",
			districtName: "Sumur Bandung",
			subdistrictName: "Braga",
			postalCode: "40111",
		};

		let releaseBarrier!: () => void;
		const barrier = new Promise<void>((resolve) => {
			releaseBarrier = resolve;
		});

		const jobs = [
			...insertedUsers.map((buyer, idx) => ({
				buyer,
				idempotencyKey: `ms-${suffix}-${String(idx).padStart(2, "0")}`,
				items:
					idx % 2 === 0
						? [
								{ variantId: variantA.id, quantity: 1 },
								{ variantId: variantB.id, quantity: 1 },
							]
						: [
								{ variantId: variantB.id, quantity: 1 },
								{ variantId: variantA.id, quantity: 1 },
							],
			})),
			// 4 concurrent idempotency collisions for buyer[0]..buyer[3]
			...[0, 1, 2, 3].map((idx) => ({
				buyer: insertedUsers[idx],
				idempotencyKey: `ms-${suffix}-${String(idx).padStart(2, "0")}`,
				items: [
					{ variantId: variantA.id, quantity: 1 },
					{ variantId: variantB.id, quantity: 1 },
				],
			})),
		];

		const promises = jobs.map(async (job) => {
			await barrier;
			const res = await testApp.request("/api/checkout", {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"x-test-user-id": job.buyer.id,
					"Idempotency-Key": job.idempotencyKey,
				},
				body: JSON.stringify({
					shippingAddress,
					items: job.items,
					courierCode: "jne",
					courierService: "REG",
					isFlashSale: true,
				}),
			});
			const body = (await res.json()) as CheckoutResponse;
			return { status: res.status, body };
		});

		releaseBarrier();
		const results = await Promise.all(promises);

		const distinctOrderIds = new Set<string>();
		for (const item of results) {
			assert.ok(
				item.status === 201 || item.status === 200,
				`Expected HTTP 200/201 without deadlock or 500, got ${item.status}`,
			);
			if (item.body?.order?.id) {
				distinctOrderIds.add(item.body.order.id);
			}
		}

		createdOrderIds.push(...distinctOrderIds);
		assert.equal(distinctOrderIds.size, 20);

		const variantsAfter = await db
			.select({
				id: productVariants.id,
				stockQuantity: productVariants.stockQuantity,
				reservedQuantity: productVariants.reservedQuantity,
			})
			.from(productVariants)
			.where(inArray(productVariants.id, [variantA.id, variantB.id]));

		assert.equal(variantsAfter.length, 2);
		for (const variant of variantsAfter) {
			assert.equal(variant.stockQuantity, 30);
			assert.equal(variant.reservedQuantity, 20);
		}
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

test("TASK-701: simulation CLI parser and report path guard reject invalid arguments and path traversal", () => {
	const parsed = parseSimulationCliArgs([
		"--concurrency=200",
		"--stock=5",
		"--driver=pg",
		"--pool-max=15",
		"--report-out=docs/custom-report.md",
	]);
	assert.equal(parsed.help, false);
	assert.equal(parsed.options.concurrency, 200);
	assert.equal(parsed.options.stockQuantity, 5);
	assert.equal(parsed.options.driver, "pg");
	assert.equal(parsed.options.poolMax, 15);
	assert.equal(parsed.options.reportOutPath, "docs/custom-report.md");

	assert.throws(() => parseSimulationCliArgs(["--concurrency=5"]));
	assert.throws(() => parseSimulationCliArgs(["--driver=sqlite"]));
	assert.throws(() => parseSimulationCliArgs(["--unknown-flag"]));
	assert.throws(() => resolveSafeWorkspacePath("../outside.md"));
	assert.throws(() => resolveSafeWorkspacePath("."));
	assert.ok(
		resolveSafeWorkspacePath("docs/concurrency-load-test-report.md").endsWith(
			path.join("docs", "concurrency-load-test-report.md"),
		),
	);
});
