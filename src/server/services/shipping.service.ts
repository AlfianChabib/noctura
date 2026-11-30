import { and, eq, gt, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { db } from "@/db";
import { productVariants } from "@/db/schema/catalog";
import { shippingRateCache } from "@/db/schema/logistics";
import { env } from "@/env";
import type {
	RajaOngkirConfig,
	RajaOngkirEnvelope,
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
import {
	buildRateIdentity,
	buildShippingRateCacheKey,
	createInMemoryDestinationCache,
	DEFAULT_RAJAONGKIR_BASE_URL,
	DESTINATION_CACHE_TTL_MS,
	normalizeBaseUrl,
	normalizeDestinationItem,
	normalizeDomesticCostItem,
	RAJAONGKIR_TIMEOUT_MS,
	resolveApiKey,
	resolveOriginSubdistrictId,
	SHIPPING_RATE_CACHE_TTL_MS,
} from "../lib/shipping-helpers";

const cachedRatesPayloadSchema = z.object({
	rates: z.array(shippingRateOptionSchema),
});

function defaultGetConfig(): Partial<RajaOngkirConfig> {
	return {
		apiKey: env.RAJAONGKIR_API_KEY,
		baseUrl: env.RAJAONGKIR_BASE_URL ?? DEFAULT_RAJAONGKIR_BASE_URL,
		originSubdistrictId: env.RAJAONGKIR_ORIGIN_SUBDISTRICT_ID,
	};
}

export function createShippingService(
	deps: ShippingServiceDeps = {},
): ShippingService {
	const database = deps.db ?? db;
	const fetchFn = deps.fetchFn ?? fetch;
	const getConfig = deps.getConfig ?? defaultGetConfig;
	const destinationCache =
		deps.destinationCache ?? createInMemoryDestinationCache();
	const now = deps.now ?? (() => new Date());

	async function callRajaOngkir<T>(
		path: string,
		init: RequestInit,
		contextLabel: string,
	): Promise<T> {
		const config = getConfig();
		const apiKey = resolveApiKey(config);
		const baseUrl = normalizeBaseUrl(config.baseUrl);
		const targetUrl = new URL(path.replace(/^\/+/, ""), baseUrl).toString();

		const headers = new Headers(init.headers);
		headers.set("key", apiKey);

		let response: Response;
		try {
			response = await fetchFn(targetUrl, {
				...init,
				headers,
				signal: init.signal ?? AbortSignal.timeout(RAJAONGKIR_TIMEOUT_MS),
			});
			console.log(response, "rajaongkir response");
		} catch (error) {
			const isTimeout =
				error instanceof Error &&
				(error.name === "TimeoutError" || error.name === "AbortError");
			throw new HTTPException(isTimeout ? 504 : 502, {
				message: isTimeout
					? `Permintaan ${contextLabel} ke RajaOngkir melebihi batas waktu.`
					: `Gagal menghubungi layanan RajaOngkir saat ${contextLabel}.`,
			});
		}

		const payload = (await response
			.json()
			.catch(() => null)) as RajaOngkirEnvelope<T> | null;

		const metaCode = Number(payload?.meta?.code);
		const hasMetaError =
			payload?.meta?.status === false ||
			payload?.meta?.status === "error" ||
			(Number.isFinite(metaCode) && metaCode >= 400);

		if (!response.ok || hasMetaError) {
			const upstreamMessage =
				typeof payload?.meta?.message === "string" && payload.meta.message
					? payload.meta.message
					: `RajaOngkir mengembalikan status HTTP ${response.status}.`;
			throw new HTTPException(502, {
				message: `Gagal ${contextLabel}: ${upstreamMessage}`,
			});
		}

		return (payload?.data ?? ([] as unknown)) as T;
	}

	async function readRateCache(
		cacheKey: string,
		referenceTime: Date,
	): Promise<{
		rates: ShippingRateOption[];
		createdAt: Date;
		expiresAt: Date;
	} | null> {
		const [cachedRow] = await database
			.select({
				ratesPayload: shippingRateCache.ratesPayload,
				createdAt: shippingRateCache.createdAt,
				expiresAt: shippingRateCache.expiresAt,
			})
			.from(shippingRateCache)
			.where(
				and(
					eq(shippingRateCache.cacheKey, cacheKey),
					gt(shippingRateCache.expiresAt, referenceTime),
				),
			)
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
		const formBody = new URLSearchParams({
			origin: String(params.originSubdistrictId),
			destination: String(params.destinationSubdistrictId),
			weight: String(params.weightGrams),
			courier: params.couriers.join(":"),
			price: "lowest",
		});

		const rawRates = await callRajaOngkir<RawDomesticCostItem[]>(
			"calculate/domestic-cost",
			{
				method: "POST",
				headers: {
					"Content-Type": "application/x-www-form-urlencoded",
				},
				body: formBody.toString(),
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

			const rawData = await callRajaOngkir<RawDestinationItem[]>(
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

			const regularRates = await fetchDomesticRatesFromUpstream({
				originSubdistrictId,
				destinationSubdistrictId: input.destinationSubdistrictId,
				weightGrams: regularWeight.weightBucket500g,
				couriers: selectedCouriers,
				volumetricByDivisor,
				actualWeightGrams: regularWeight.actualWeightGrams,
			});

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
				const cargoRates =
					cachedCargo?.rates ??
					(await fetchDomesticRatesFromUpstream({
						originSubdistrictId,
						destinationSubdistrictId: input.destinationSubdistrictId,
						weightGrams: cargoWeight.weightBucket500g,
						couriers: cargoCouriers,
						volumetricByDivisor,
						actualWeightGrams: regularWeight.actualWeightGrams,
					}));

				if (!cachedCargo) {
					await writeRateCache(
						cargoCacheKey,
						cargoRates,
						referenceTime,
						new Date(referenceTime.getTime() + SHIPPING_RATE_CACHE_TTL_MS),
					);
				}

				for (const rate of cargoRates) {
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
