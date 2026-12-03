import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { db } from "@/db";
import { productVariants } from "@/db/schema/catalog";
import { shippingRateCache } from "@/db/schema/logistics";
import type {
	RawDestinationItem,
	RawDomesticCostItem,
	ShippingService,
	ShippingServiceDeps,
} from "@/server/types/shipping";
import {
	type DestinationSearchQuery,
	type DestinationSearchResponse,
	type ShippingDestination,
	type ShippingQuoteRequest,
	type ShippingQuoteResponse,
	type ShippingRateOption,
	type ShippingWeightSummary,
	SUPPORTED_COURIERS,
	type SupportedCourier,
	shippingRateOptionSchema,
} from "@/shared/schemas/shipping";
import {
	CARGO_VOLUMETRIC_DIVISOR,
	calculatePackageWeight,
	DEFAULT_REGULAR_DIVISOR,
	isCargoService,
	type ParcelItemDimensionInput,
} from "@/shared/utils/volumetric-calculator";
import { createRajaOngkirClient } from "../lib/rajaongkir-client";
import {
	buildEstimatedFallbackRates,
	buildRateIdentity,
	buildShippingRateCacheKey,
	createInMemoryDestinationCache,
	DESTINATION_CACHE_TTL_MS,
	normalizeDestinationItem,
	normalizeDomesticCostItem,
	resolveApiKey,
	resolveOriginSubdistrictId,
	SHIPPING_RATE_CACHE_TTL_MS,
} from "../lib/shipping-helpers";

const cachedRatesPayloadSchema = z.object({
	rates: z.array(shippingRateOptionSchema),
});

export function createShippingService(
	deps: ShippingServiceDeps = {},
): ShippingService {
	const database = deps.db ?? db;
	const rajaongkirClient = createRajaOngkirClient({
		fetchFn: deps.fetchFn,
		getConfig: deps.getConfig,
	});
	const getConfig = rajaongkirClient.getConfig;
	const destinationCache =
		deps.destinationCache ?? createInMemoryDestinationCache();
	const now = deps.now ?? (() => new Date());

	async function readRateCache(
		cacheKey: string,
		referenceTime: Date,
		options: { allowStale?: boolean } = {},
	): Promise<{
		rates: ShippingRateOption[];
		createdAt: Date;
		expiresAt: Date;
	} | null> {
		const whereClause = options.allowStale
			? eq(shippingRateCache.cacheKey, cacheKey)
			: and(
					eq(shippingRateCache.cacheKey, cacheKey),
					gt(shippingRateCache.expiresAt, referenceTime),
				);

		const [cachedRow] = await database
			.select({
				ratesPayload: shippingRateCache.ratesPayload,
				createdAt: shippingRateCache.createdAt,
				expiresAt: shippingRateCache.expiresAt,
			})
			.from(shippingRateCache)
			.where(whereClause)
			.orderBy(desc(shippingRateCache.createdAt))
			.limit(1);

		if (!cachedRow) {
			return null;
		}

		const parsedPayload = cachedRatesPayloadSchema.safeParse(
			cachedRow.ratesPayload,
		);
		if (!parsedPayload.success) {
			return null;
		}

		return {
			rates: parsedPayload.data.rates,
			createdAt: cachedRow.createdAt,
			expiresAt: cachedRow.expiresAt,
		};
	}

	async function writeRateCache(
		cacheKey: string,
		rates: ShippingRateOption[],
		createdAt: Date,
		expiresAt: Date,
	): Promise<void> {
		await database
			.insert(shippingRateCache)
			.values({
				cacheKey,
				ratesPayload: { rates },
				expiresAt,
				createdAt,
			})
			.onConflictDoUpdate({
				target: shippingRateCache.cacheKey,
				set: {
					ratesPayload: { rates },
					expiresAt,
					createdAt,
				},
			});
	}

	async function fetchDomesticRatesFromUpstream(params: {
		originSubdistrictId: number;
		destinationSubdistrictId: number;
		weightGrams: number;
		couriers: readonly string[];
		volumetricByDivisor: { regular: number; cargo: number };
		actualWeightGrams: number;
	}): Promise<ShippingRateOption[]> {
		const rawRates = await rajaongkirClient.postForm<RawDomesticCostItem[]>(
			"calculate/domestic-cost",
			{
				origin: String(params.originSubdistrictId),
				destination: String(params.destinationSubdistrictId),
				weight: String(params.weightGrams),
				courier: params.couriers.join(":"),
				price: "lowest",
			},
			"menghitung ongkos kirim",
		);

		const list = Array.isArray(rawRates) ? rawRates : [];
		return list
			.map((row) =>
				normalizeDomesticCostItem(
					row,
					params.volumetricByDivisor,
					params.actualWeightGrams,
				),
			)
			.filter((item): item is ShippingRateOption => item !== null);
	}

	async function loadVariantParcelItems(
		items: ShippingQuoteRequest["items"],
	): Promise<ParcelItemDimensionInput[]> {
		const quantityByVariantId = new Map<string, number>();
		for (const item of items) {
			quantityByVariantId.set(
				item.variantId,
				(quantityByVariantId.get(item.variantId) ?? 0) + item.quantity,
			);
		}

		const uniqueVariantIds = Array.from(quantityByVariantId.keys());
		const variantRows = await database
			.select({
				id: productVariants.id,
				weightGrams: productVariants.weightGrams,
				lengthCm: productVariants.lengthCm,
				widthCm: productVariants.widthCm,
				heightCm: productVariants.heightCm,
				isActive: productVariants.isActive,
			})
			.from(productVariants)
			.where(inArray(productVariants.id, uniqueVariantIds));

		const variantMap = new Map(variantRows.map((row) => [row.id, row]));

		const parcelItems: ParcelItemDimensionInput[] = [];
		for (const [variantId, quantity] of quantityByVariantId.entries()) {
			const variant = variantMap.get(variantId);
			if (!variant?.isActive) {
				throw new HTTPException(400, {
					message: `Varian produk '${variantId}' tidak ditemukan atau tidak aktif.`,
				});
			}

			parcelItems.push({
				weightGrams: variant.weightGrams,
				lengthCm: variant.lengthCm,
				widthCm: variant.widthCm,
				heightCm: variant.heightCm,
				quantity,
			});
		}

		return parcelItems;
	}

	return {
		async searchDestinations(
			query: DestinationSearchQuery,
		): Promise<DestinationSearchResponse> {
			const normalizedSearch = query.search.trim();
			const cacheKey = `dest:${normalizedSearch.toLowerCase()}:${query.limit}:${query.offset}`;

			const cached = await destinationCache.get(cacheKey);
			if (cached) {
				return {
					items: cached,
					cacheHit: true,
				};
			}

			const searchParams = new URLSearchParams({
				search: normalizedSearch,
				limit: String(query.limit),
				offset: String(query.offset),
			});

			const rawData = await rajaongkirClient.request<RawDestinationItem[]>(
				`destination/domestic-destination?${searchParams.toString()}`,
				{ method: "GET" },
				"mencari wilayah tujuan",
			);

			const normalizedItems = (Array.isArray(rawData) ? rawData : [])
				.map(normalizeDestinationItem)
				.filter((item): item is ShippingDestination => item !== null);

			await destinationCache.set(
				cacheKey,
				normalizedItems,
				DESTINATION_CACHE_TTL_MS,
			);

			return {
				items: normalizedItems,
				cacheHit: false,
			};
		},

		async getShippingQuote(
			input: ShippingQuoteRequest,
		): Promise<ShippingQuoteResponse> {
			const config = getConfig();
			resolveApiKey(config);
			const originSubdistrictId = resolveOriginSubdistrictId(config);
			const parcelItems = await loadVariantParcelItems(input.items);

			const regularWeight = calculatePackageWeight(parcelItems, {
				divisor: DEFAULT_REGULAR_DIVISOR,
			});
			const cargoWeight = calculatePackageWeight(parcelItems, {
				divisor: CARGO_VOLUMETRIC_DIVISOR,
			});

			const weightSummary: ShippingWeightSummary = {
				rawActualWeightGrams: regularWeight.rawActualWeightGrams,
				actualWeightGrams: regularWeight.actualWeightGrams,
				packagingWeightBufferGrams: regularWeight.packagingWeightBufferGrams,
				parcelDimensionsCm: regularWeight.parcelDimensionsCm,
				regularVolumetricWeightGrams: regularWeight.volumetricWeightGrams,
				cargoVolumetricWeightGrams: cargoWeight.volumetricWeightGrams,
				chargeableWeightGrams: regularWeight.chargeableWeightGrams,
				weightBucket500g: regularWeight.weightBucket500g,
			};

			const selectedCouriers: SupportedCourier[] = Array.from(
				new Set(input.couriers ?? SUPPORTED_COURIERS),
			).sort() as SupportedCourier[];

			const referenceTime = now();
			const primaryCacheKey = buildShippingRateCacheKey(
				originSubdistrictId,
				input.destinationSubdistrictId,
				regularWeight.weightBucket500g,
				selectedCouriers,
				undefined,
				cargoWeight.weightBucket500g,
			);

			const cached = await readRateCache(primaryCacheKey, referenceTime);
			if (cached) {
				const sortedCachedRates = [...cached.rates].sort(
					(a, b) => a.costIdr - b.costIdr,
				);
				return {
					originSubdistrictId,
					destinationSubdistrictId: input.destinationSubdistrictId,
					weightSummary,
					rates: sortedCachedRates,
					cacheHit: true,
					cachedAt: cached.createdAt.toISOString(),
					expiresAt: cached.expiresAt.toISOString(),
				};
			}

			const volumetricByDivisor = {
				regular: regularWeight.volumetricWeightGrams,
				cargo: cargoWeight.volumetricWeightGrams,
			};

			let regularRates: ShippingRateOption[] = [];
			let upstreamFailureReason: string | null = null;

			try {
				regularRates = await fetchDomesticRatesFromUpstream({
					originSubdistrictId,
					destinationSubdistrictId: input.destinationSubdistrictId,
					weightGrams: regularWeight.weightBucket500g,
					couriers: selectedCouriers,
					volumetricByDivisor,
					actualWeightGrams: regularWeight.actualWeightGrams,
				});
			} catch (error) {
				if (
					error instanceof HTTPException &&
					(error.status === 502 || error.status === 504)
				) {
					upstreamFailureReason = error.message;
				} else {
					throw error;
				}
			}

			if (upstreamFailureReason || regularRates.length === 0) {
				const selectedSet = new Set<string>(selectedCouriers);
				const staleDirect = await readRateCache(
					primaryCacheKey,
					referenceTime,
					{
						allowStale: true,
					},
				);
				const staleFullKey =
					selectedCouriers.length < SUPPORTED_COURIERS.length
						? buildShippingRateCacheKey(
								originSubdistrictId,
								input.destinationSubdistrictId,
								regularWeight.weightBucket500g,
								SUPPORTED_COURIERS,
								undefined,
								cargoWeight.weightBucket500g,
							)
						: null;
				const staleFull =
					!staleDirect && staleFullKey
						? await readRateCache(staleFullKey, referenceTime, {
								allowStale: true,
							})
						: null;
				const staleMatch = staleDirect ?? staleFull;
				const staleRates = staleMatch
					? staleMatch.rates
							.filter((rate) =>
								selectedSet.has(rate.courierCode.trim().toLowerCase()),
							)
							.map((rate) => ({ ...rate, isFallback: true }))
							.sort((a, b) => a.costIdr - b.costIdr)
					: [];

				if (staleMatch && staleRates.length > 0) {
					return {
						originSubdistrictId,
						destinationSubdistrictId: input.destinationSubdistrictId,
						weightSummary,
						rates: staleRates,
						cacheHit: true,
						cachedAt: staleMatch.createdAt.toISOString(),
						expiresAt: staleMatch.expiresAt.toISOString(),
						fallbackUsed: true,
						fallbackSource: "stale_cache",
						fallbackReason:
							upstreamFailureReason ??
							"RajaOngkir tidak mengembalikan tarif live; menggunakan tarif cache terakhir.",
					};
				}

				const estimatedRates = buildEstimatedFallbackRates({
					couriers: selectedCouriers,
					weightBucket500g: regularWeight.weightBucket500g,
					regularVolumetricWeightGrams: regularWeight.volumetricWeightGrams,
					actualWeightGrams: regularWeight.actualWeightGrams,
				});

				return {
					originSubdistrictId,
					destinationSubdistrictId: input.destinationSubdistrictId,
					weightSummary,
					rates: estimatedRates,
					cacheHit: false,
					cachedAt: referenceTime.toISOString(),
					expiresAt: referenceTime.toISOString(),
					fallbackUsed: true,
					fallbackSource: "estimated_flat_rate",
					fallbackReason:
						upstreamFailureReason ??
						"Layanan RajaOngkir mengalami latensi tinggi; menampilkan estimasi tarif cadangan.",
				};
			}

			const mergedRates = new Map<string, ShippingRateOption>(
				regularRates.map((rate) => [buildRateIdentity(rate), rate]),
			);

			// Re-quote ground cargo services at D=4000 weight when their 500g bucket exceeds regular
			const cargoCouriers = Array.from(
				new Set(
					regularRates
						.filter((rate) => isCargoService(rate.courierCode, rate.service))
						.map((rate) => rate.courierCode),
				),
			).sort();

			if (
				cargoCouriers.length > 0 &&
				cargoWeight.weightBucket500g > regularWeight.weightBucket500g
			) {
				const cargoCacheKey = buildShippingRateCacheKey(
					originSubdistrictId,
					input.destinationSubdistrictId,
					cargoWeight.weightBucket500g,
					cargoCouriers,
					"cargo",
				);

				const cachedCargo = await readRateCache(cargoCacheKey, referenceTime);
				let cargoRates = cachedCargo?.rates ?? null;
				if (!cargoRates) {
					try {
						cargoRates = await fetchDomesticRatesFromUpstream({
							originSubdistrictId,
							destinationSubdistrictId: input.destinationSubdistrictId,
							weightGrams: cargoWeight.weightBucket500g,
							couriers: cargoCouriers,
							volumetricByDivisor,
							actualWeightGrams: regularWeight.actualWeightGrams,
						});
						await writeRateCache(
							cargoCacheKey,
							cargoRates,
							referenceTime,
							new Date(referenceTime.getTime() + SHIPPING_RATE_CACHE_TTL_MS),
						);
					} catch (error) {
						if (
							!(
								error instanceof HTTPException &&
								(error.status === 502 || error.status === 504)
							)
						) {
							throw error;
						}
					}
				}

				for (const rate of cargoRates ?? []) {
					if (isCargoService(rate.courierCode, rate.service)) {
						mergedRates.set(buildRateIdentity(rate), rate);
					}
				}
			}

			const sortedRates = Array.from(mergedRates.values()).sort(
				(a, b) => a.costIdr - b.costIdr,
			);

			const expiresAt = new Date(
				referenceTime.getTime() + SHIPPING_RATE_CACHE_TTL_MS,
			);
			await writeRateCache(
				primaryCacheKey,
				sortedRates,
				referenceTime,
				expiresAt,
			);

			return {
				originSubdistrictId,
				destinationSubdistrictId: input.destinationSubdistrictId,
				weightSummary,
				rates: sortedRates,
				cacheHit: false,
				cachedAt: referenceTime.toISOString(),
				expiresAt: expiresAt.toISOString(),
			};
		},
	};
}

export const shippingService = createShippingService();
