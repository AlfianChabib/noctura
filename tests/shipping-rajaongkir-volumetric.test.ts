import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { eq, inArray, like } from "drizzle-orm";
import { Hono } from "hono";
import { testClient } from "hono/testing";
import { db } from "@/db";
import { categories, products, productVariants } from "@/db/schema/catalog";
import { shippingRateCache } from "@/db/schema/logistics";
import { DEFAULT_DESTINATION_DEBOUNCE_MS } from "@/hooks/use-destination-search";
import { api } from "@/lib/api-client";
import { destinationSearchQueryOptions } from "@/lib/queries/shipping";
import { type AppType, app } from "@/server/app";
import {
	buildShippingRateCacheKey,
	createInMemoryDestinationCache,
} from "@/server/lib/shipping-helpers";
import { errorHandler } from "@/server/middleware/error-handler";
import { createShippingRoute } from "@/server/routes/shipping";
import { createShippingService } from "@/server/services/shipping.service";
import {
	destinationSearchQuerySchema,
	type ShippingQuoteResponse,
	shippingQuoteRequestSchema,
} from "@/shared/schemas/shipping";
import {
	aggregateParcelMetrics,
	bucketWeight500g,
	calculatePackageWeight,
	calculateVolumetricWeightGrams,
	resolveVolumetricDivisor,
} from "@/shared/utils/volumetric-calculator";

test("TASK-302: volumetric calculator handles bulky fashion items, buffers, stacking, and courier divisors", () => {
	// Sneakers box from PRD: 1100g, 33 x 22 x 13 cm
	const sneakers = [
		{
			weightGrams: 1100,
			lengthCm: 33,
			widthCm: 22,
			heightCm: 13,
			quantity: 1,
		},
	];

	const regularResult = calculatePackageWeight(sneakers, {
		courierCode: "jne",
		serviceCode: "REG",
	});
	assert.equal(regularResult.rawActualWeightGrams, 1100);
	assert.equal(regularResult.actualWeightGrams, 1200);
	assert.deepEqual(regularResult.parcelDimensionsCm, {
		lengthCm: 35,
		widthCm: 24,
		heightCm: 15,
	});
	assert.equal(regularResult.divisor, 6000);
	assert.equal(regularResult.volumetricWeightGrams, 2100);
	assert.equal(regularResult.chargeableWeightGrams, 2100);
	assert.equal(regularResult.weightBucket500g, 2500);

	// Cargo service applies D = 4000 -> 3150g volumetric weight
	const cargoResult = calculatePackageWeight(sneakers, {
		courierCode: "jne",
		serviceCode: "JTR",
	});
	assert.equal(cargoResult.divisor, 4000);
	assert.equal(cargoResult.volumetricWeightGrams, 3150);
	assert.equal(cargoResult.chargeableWeightGrams, 3150);
	assert.equal(cargoResult.weightBucket500g, 3500);

	// Compact heavy garment: actual weight beats volumetric weight
	const heavyDenim = calculatePackageWeight([
		{
			weightGrams: 3200,
			lengthCm: 30,
			widthCm: 22,
			heightCm: 4,
			quantity: 1,
		},
	]);
	assert.equal(heavyDenim.actualWeightGrams, 3300);
	assert.equal(heavyDenim.chargeableWeightGrams, 3300);
	assert.equal(heavyDenim.weightBucket500g, 3500);

	// Multi-item stacking normalizes orientation and adds packaging buffer once
	const multiMetrics = aggregateParcelMetrics([
		{
			weightGrams: 1100,
			lengthCm: 13,
			widthCm: 33,
			heightCm: 22,
			quantity: 2,
		},
		{
			weightGrams: 250,
			lengthCm: 25,
			widthCm: 20,
			heightCm: 3,
			quantity: 1,
		},
	]);
	assert.equal(multiMetrics.rawActualWeightGrams, 2450);
	assert.equal(multiMetrics.actualWeightGrams, 2550);
	assert.deepEqual(multiMetrics.parcelDimensionsCm, {
		lengthCm: 35,
		widthCm: 24,
		heightCm: 31, // (13 * 2) + 3 + 2 buffer
	});

	assert.equal(resolveVolumetricDivisor("sicepat", "GOKIL"), 4000);
	assert.equal(resolveVolumetricDivisor("lion", "BIGPACK"), 4000);
	assert.equal(resolveVolumetricDivisor("pos", "POS KARGO"), 4000);
	assert.equal(resolveVolumetricDivisor("jnt", "EZ"), 6000);
	assert.equal(
		calculateVolumetricWeightGrams(
			{ lengthCm: 35, widthCm: 24, heightCm: 15 },
			6000,
		),
		2100,
	);
	assert.equal(bucketWeight500g(1200), 1500);
	assert.equal(bucketWeight500g(1500), 1500);

	assert.throws(() => aggregateParcelMetrics([]), RangeError);
});

test("TASK-302: Zod v4 shipping schemas enforce valid search queries and quote payloads", () => {
	const validQuery = destinationSearchQuerySchema.safeParse({
		search: "  kebayoran baru  ",
		limit: "20",
	});
	assert.equal(validQuery.success, true);
	if (validQuery.success) {
		assert.equal(validQuery.data.search, "kebayoran baru");
		assert.equal(validQuery.data.limit, 20);
		assert.equal(validQuery.data.offset, 0);
	}

	assert.equal(
		destinationSearchQuerySchema.safeParse({ search: "a" }).success,
		false,
	);

	const validQuote = shippingQuoteRequestSchema.safeParse({
		destinationSubdistrictId: 34167,
		items: [{ variantId: "11111111-1111-4111-8111-111111111111", quantity: 2 }],
		couriers: ["jne", "jnt"],
	});
	assert.equal(validQuote.success, true);

	assert.equal(
		shippingQuoteRequestSchema.safeParse({
			destinationSubdistrictId: 0,
			items: [
				{ variantId: "11111111-1111-4111-8111-111111111111", quantity: 1 },
			],
		}).success,
		false,
	);

	assert.equal(
		shippingQuoteRequestSchema.safeParse({
			destinationSubdistrictId: 34167,
			items: [{ variantId: "bad-uuid", quantity: 1 }],
		}).success,
		false,
	);

	assert.equal(
		shippingQuoteRequestSchema.safeParse({
			destinationSubdistrictId: 34167,
			items: [
				{ variantId: "11111111-1111-4111-8111-111111111111", quantity: 1 },
			],
			couriers: ["invalid-courier"],
		}).success,
		false,
	);
});

test("TASK-302: Hono shipping routes expose typed RPC and destination search caches for 24h", async () => {
	assert.equal(typeof api.shipping.destinations.$get, "function");
	assert.equal(typeof api.shipping.quote.$post, "function");

	const rootClient = testClient<AppType>(app);
	assert.equal(typeof rootClient.api.shipping.destinations.$get, "function");
	assert.equal(typeof rootClient.api.shipping.quote.$post, "function");

	// Validation error on short search via main app
	const invalidSearchRes = await app.request(
		"/api/shipping/destinations?search=a",
	);
	assert.equal(invalidSearchRes.status, 400);

	// Frontend query options & debounce constant verification
	assert.equal(DEFAULT_DESTINATION_DEBOUNCE_MS, 400);
	assert.equal(destinationSearchQueryOptions("a").enabled, false);
	assert.equal(destinationSearchQueryOptions("kebayoran").enabled, true);

	// In-memory LRU + TTL cache test
	let currentMs = 1_000_000;
	const memCache = createInMemoryDestinationCache({
		maxEntries: 2,
		now: () => currentMs,
	});
	const sampleDest = [
		{
			id: 17492,
			label: "SENOPATI, KEBAYORAN BARU, JAKARTA SELATAN, DKI JAKARTA, 12190",
			province_name: "DKI JAKARTA",
			city_name: "JAKARTA SELATAN",
			district_name: "KEBAYORAN BARU",
			subdistrict_name: "SENOPATI",
			zip_code: "12190",
		},
	];
	memCache.set("k1", sampleDest, 1000);
	assert.equal(memCache.get("k1")?.length, 1);
	currentMs += 1500;
	assert.equal(memCache.get("k1"), null);

	// Mocked RajaOngkir direct destination search through Hono route
	let upstreamCalls = 0;
	let capturedKeyHeader = "";
	let capturedUrl = "";

	const service = createShippingService({
		getConfig: () => ({
			apiKey: "test-komerce-key",
			baseUrl: "https://rajaongkir.komerce.id/api/v1/",
			originSubdistrictId: 5779,
		}),
		fetchFn: async (input, init) => {
			upstreamCalls += 1;
			capturedUrl = String(input);
			capturedKeyHeader = new Headers(init?.headers).get("key") ?? "";
			return new Response(
				JSON.stringify({
					meta: { code: 200, status: "success", message: "OK" },
					data: sampleDest,
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		},
	});

	const testApp = new Hono()
		.onError(errorHandler)
		.route("/api/shipping", createShippingRoute({ service }));

	const firstRes = await testApp.request(
		"/api/shipping/destinations?search=Senopati",
	);
	assert.equal(firstRes.status, 200);
	const firstBody = (await firstRes.json()) as {
		items: typeof sampleDest;
		cacheHit: boolean;
	};
	assert.equal(firstBody.cacheHit, false);
	assert.equal(firstBody.items.length, 1);
	assert.equal(firstBody.items[0]?.id, 17492);
	assert.equal(capturedKeyHeader, "test-komerce-key");
	assert.ok(
		capturedUrl.includes("/destination/domestic-destination?search=Senopati"),
	);

	// Second call with different casing hits 24h cache
	const secondRes = await testApp.request(
		"/api/shipping/destinations?search=%20senopati%20",
	);
	assert.equal(secondRes.status, 200);
	const secondBody = (await secondRes.json()) as {
		items: typeof sampleDest;
		cacheHit: boolean;
	};
	assert.equal(secondBody.cacheHit, true);
	assert.equal(upstreamCalls, 1);

	// Missing API key returns 500 and upstream error returns 502
	const unconfiguredApp = new Hono().onError(errorHandler).route(
		"/api/shipping",
		createShippingRoute({
			service: createShippingService({
				getConfig: () => ({}),
			}),
		}),
	);
	const missingKeyRes = await unconfiguredApp.request(
		"/api/shipping/destinations?search=jakarta",
	);
	assert.equal(missingKeyRes.status, 500);

	const failingUpstreamApp = new Hono().onError(errorHandler).route(
		"/api/shipping",
		createShippingRoute({
			service: createShippingService({
				getConfig: () => ({
					apiKey: "test-key",
					originSubdistrictId: 5779,
				}),
				fetchFn: async () =>
					new Response(
						JSON.stringify({
							meta: { code: 401, status: false, message: "Invalid API key" },
						}),
						{ status: 401, headers: { "Content-Type": "application/json" } },
					),
			}),
		}),
	);
	const upstreamErrorRes = await failingUpstreamApp.request(
		"/api/shipping/destinations?search=jakarta",
	);
	assert.equal(upstreamErrorRes.status, 502);
});

test("TASK-302: End-to-end shipping quote computes volumetric weight from DB variants and cuts >70% API hits via shipping_rate_cache", async () => {
	const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
	const testOriginId = 990001;
	const testDestinationId = 990002;
	const createdCategoryIds: string[] = [];
	const createdProductIds: string[] = [];
	const createdVariantIds: string[] = [];

	try {
		const [category] = await db
			.insert(categories)
			.values({
				name: `Footwear ${suffix}`,
				slug: `footwear-${suffix}`,
				sortOrder: 1,
			})
			.returning({ id: categories.id });
		assert.ok(category);
		createdCategoryIds.push(category.id);

		const [product] = await db
			.insert(products)
			.values({
				categoryId: category.id,
				parentSku: `NK-SNK-${suffix}`,
				name: `Noctura Leather Sneaker ${suffix}`,
				slug: `noctura-leather-sneaker-${suffix}`,
				brand: "Noctura",
				description: "Architectural leather sneakers",
				genderAudience: "unisex",
				basePriceIdr: 2450000,
				status: "published",
			})
			.returning({ id: products.id });
		assert.ok(product);
		createdProductIds.push(product.id);

		const [sneakerVariant] = await db
			.insert(productVariants)
			.values({
				productId: product.id,
				sku: `NK-SNK-BLK-42-${suffix}`,
				colorName: "Obsidian",
				colorHex: "#111111",
				sizeLabel: "42",
				priceIdr: 2450000,
				stockQuantity: 10,
				reservedQuantity: 0,
				weightGrams: 1100,
				lengthCm: 33,
				widthCm: 22,
				heightCm: 13,
				isActive: true,
			})
			.returning({ id: productVariants.id });
		assert.ok(sneakerVariant);
		createdVariantIds.push(sneakerVariant.id);

		const upstreamRequests: Array<{
			url: string;
			contentType: string;
			key: string;
			bodyParams: URLSearchParams;
		}> = [];

		const service = createShippingService({
			db,
			getConfig: () => ({
				apiKey: "live-test-key",
				baseUrl: "https://rajaongkir.komerce.id/api/v1/",
				originSubdistrictId: testOriginId,
			}),
			fetchFn: async (input, init) => {
				const headers = new Headers(init?.headers);
				const bodyParams = new URLSearchParams(String(init?.body ?? ""));
				upstreamRequests.push({
					url: String(input),
					contentType: headers.get("Content-Type") ?? "",
					key: headers.get("key") ?? "",
					bodyParams,
				});

				const weightSent = Number(bodyParams.get("weight") ?? "0");
				const isCargoBatch = weightSent >= 3500;

				const mockRates = isCargoBatch
					? [
							{
								code: "jne",
								name: "JNE",
								service: "JTR",
								description: "JNE Trucking",
								cost: 45000,
								etd: "3-5 hari",
							},
						]
					: [
							{
								code: "sicepat",
								name: "SiCepat",
								service: "REG",
								description: "Layanan Reguler",
								cost: 18000,
								etd: "1-2 hari",
							},
							{
								code: "jne",
								name: "JNE",
								service: "YES",
								description: "Yakin Esok Sampai",
								cost: 34000,
								etd: "1 hari",
							},
							{
								code: "jnt",
								name: "J&T Express",
								service: "EZ",
								description: "Reguler",
								cost: 16500,
								etd: "2-3 hari",
							},
							{
								code: "jne",
								name: "JNE",
								service: "JTR",
								description: "JNE Trucking",
								cost: 28000,
								etd: "3-5 hari",
							},
						];

				return new Response(
					JSON.stringify({
						meta: { code: 200, status: true, message: "Success" },
						data: mockRates,
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		});

		const testApp = new Hono()
			.onError(errorHandler)
			.route("/api/shipping", createShippingRoute({ service }));

		// 1st call (cache miss): fetches regular bucket 2500g + cargo JTR bucket 3500g
		const firstQuoteRes = await testApp.request("/api/shipping/quote", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				destinationSubdistrictId: testDestinationId,
				items: [{ variantId: sneakerVariant.id, quantity: 1 }],
				couriers: ["jne", "jnt", "sicepat"],
			}),
		});
		assert.equal(firstQuoteRes.status, 200);
		const firstQuote = (await firstQuoteRes.json()) as ShippingQuoteResponse;

		assert.equal(firstQuote.cacheHit, false);
		assert.equal(firstQuote.originSubdistrictId, testOriginId);
		assert.equal(firstQuote.destinationSubdistrictId, testDestinationId);
		assert.equal(firstQuote.weightSummary.actualWeightGrams, 1200);
		assert.equal(firstQuote.weightSummary.regularVolumetricWeightGrams, 2100);
		assert.equal(firstQuote.weightSummary.cargoVolumetricWeightGrams, 3150);
		assert.equal(firstQuote.weightSummary.chargeableWeightGrams, 2100);
		assert.equal(firstQuote.weightSummary.weightBucket500g, 2500);

		// Verify x-www-form-urlencoded request and volumetric weights sent
		assert.equal(upstreamRequests.length, 2);
		assert.equal(
			upstreamRequests[0]?.contentType,
			"application/x-www-form-urlencoded",
		);
		assert.equal(upstreamRequests[0]?.key, "live-test-key");
		assert.equal(upstreamRequests[0]?.bodyParams.get("weight"), "2500");
		assert.equal(upstreamRequests[1]?.bodyParams.get("weight"), "3500");

		// Rates must be sorted ascending by costIdr, and JNE JTR updated to 45000 (cargo weight)
		assert.deepEqual(
			firstQuote.rates.map((r) => ({
				courier: r.courierCode,
				service: r.service,
				costIdr: r.costIdr,
				divisorUsed: r.divisorUsed,
			})),
			[
				{ courier: "jnt", service: "EZ", costIdr: 16500, divisorUsed: 6000 },
				{
					courier: "sicepat",
					service: "REG",
					costIdr: 18000,
					divisorUsed: 6000,
				},
				{ courier: "jne", service: "YES", costIdr: 34000, divisorUsed: 6000 },
				{ courier: "jne", service: "JTR", costIdr: 45000, divisorUsed: 4000 },
			],
		);

		const primaryKey = buildShippingRateCacheKey(
			testOriginId,
			testDestinationId,
			2500,
			["jne", "jnt", "sicepat"],
			undefined,
			3500,
		);
		const [persistedCache] = await db
			.select()
			.from(shippingRateCache)
			.where(eq(shippingRateCache.cacheKey, primaryKey))
			.limit(1);
		assert.ok(persistedCache);

		// Simulate 8 additional repeat requests (including reordered couriers)
		const callsAfterMiss = upstreamRequests.length;
		for (let i = 0; i < 8; i++) {
			const cachedRes = await testApp.request("/api/shipping/quote", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					destinationSubdistrictId: testDestinationId,
					items: [{ variantId: sneakerVariant.id, quantity: 1 }],
					couriers: ["sicepat", "jne", "jnt"],
				}),
			});
			assert.equal(cachedRes.status, 200);
			const cachedBody = (await cachedRes.json()) as ShippingQuoteResponse;
			assert.equal(cachedBody.cacheHit, true);
			assert.equal(cachedBody.rates.length, 4);
		}

		// Zero new upstream calls during repeated cached quotes (>70% hit savings verified)
		assert.equal(upstreamRequests.length, callsAfterMiss);
	} finally {
		await db
			.delete(shippingRateCache)
			.where(like(shippingRateCache.cacheKey, `${testOriginId}:%`));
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
	}
});
