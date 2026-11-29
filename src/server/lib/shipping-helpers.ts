import { HTTPException } from "hono/http-exception";
import type {
	RajaOngkirConfig,
	RawDestinationItem,
	RawDomesticCostItem,
	SyncDestinationCache,
} from "@/server/types/shipping";
import {
	type ShippingDestination,
	type ShippingRateOption,
	shippingDestinationSchema,
} from "@/shared/schemas/shipping";
import {
	CARGO_VOLUMETRIC_DIVISOR,
	resolveVolumetricDivisor,
} from "@/shared/utils/volumetric-calculator";

export const DEFAULT_RAJAONGKIR_BASE_URL =
	"https://rajaongkir.komerce.id/api/v1/";
export const DESTINATION_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const SHIPPING_RATE_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
export const RAJAONGKIR_TIMEOUT_MS = 8000;

/**
 * Creates a bounded in-memory TTL + LRU cache for RajaOngkir destination searches.
 */
export function createInMemoryDestinationCache({
	maxEntries = 500,
	now = () => Date.now(),
}: {
	maxEntries?: number;
	now?: () => number;
} = {}): SyncDestinationCache {
	const store = new Map<
		string,
		{ items: ShippingDestination[]; expiresAtMs: number }
	>();

	return {
		get(key: string): ShippingDestination[] | null {
			const entry = store.get(key);
			if (!entry) {
				return null;
			}
			if (entry.expiresAtMs <= now()) {
				store.delete(key);
				return null;
			}
			// Refresh insertion order to maintain LRU eviction behavior
			store.delete(key);
			store.set(key, entry);
			return entry.items;
		},

		set(key: string, items: ShippingDestination[], ttlMs: number): void {
			if (store.has(key)) {
				store.delete(key);
			} else if (store.size >= maxEntries) {
				const oldestKey = store.keys().next().value;
				if (oldestKey !== undefined) {
					store.delete(oldestKey);
				}
			}

			store.set(key, {
				items,
				expiresAtMs: now() + ttlMs,
			});
		},
	};
}

/**
 * Builds deterministic cache key matching `{origin_id}:{destination_id}:{weight_bucket_500g}:{courier_list}`.
 */
export function buildShippingRateCacheKey(
	originSubdistrictId: number,
	destinationSubdistrictId: number,
	weightBucket500g: number,
	couriers: readonly string[],
	scopePrefix?: string,
	cargoWeightBucket500g?: number,
): string {
	const normalizedCouriers = Array.from(
		new Set(couriers.map((c) => c.trim().toLowerCase()).filter(Boolean)),
	).sort();
	const courierList = normalizedCouriers.join(":");
	const scope = scopePrefix ? `${scopePrefix}:` : "";
	const weightSegment =
		cargoWeightBucket500g !== undefined &&
		cargoWeightBucket500g > weightBucket500g
			? `${weightBucket500g}c${cargoWeightBucket500g}`
			: `${weightBucket500g}`;
	return `${originSubdistrictId}:${destinationSubdistrictId}:${weightSegment}:${scope}${courierList}`.slice(
		0,
		128,
	);
}

export function normalizeBaseUrl(rawUrl?: string): string {
	const resolved = (rawUrl || DEFAULT_RAJAONGKIR_BASE_URL).trim();
	return resolved.endsWith("/") ? resolved : `${resolved}/`;
}

export function resolveApiKey(config: Partial<RajaOngkirConfig>): string {
	const apiKey = config.apiKey?.trim();
	if (!apiKey) {
		throw new HTTPException(500, {
			message:
				"Integrasi RajaOngkir belum dikonfigurasi (RAJAONGKIR_API_KEY kosong).",
		});
	}
	return apiKey;
}

export function resolveOriginSubdistrictId(
	config: Partial<RajaOngkirConfig>,
): number {
	const originId = config.originSubdistrictId;
	if (!originId || !Number.isInteger(originId) || originId <= 0) {
		throw new HTTPException(500, {
			message:
				"Origin gudang RajaOngkir belum dikonfigurasi (RAJAONGKIR_ORIGIN_SUBDISTRICT_ID).",
		});
	}
	return originId;
}

export function normalizeDestinationItem(
	raw: RawDestinationItem,
): ShippingDestination | null {
	const numericId = Number(raw.id);
	if (!Number.isInteger(numericId) || numericId <= 0) {
		return null;
	}

	const subdistrictName = String(
		raw.subdistrict_name ?? raw.subdistrict ?? "",
	).trim();
	const districtName = String(raw.district_name ?? raw.district ?? "").trim();
	const cityName = String(raw.city_name ?? raw.city ?? "").trim();
	const provinceName = String(raw.province_name ?? raw.province ?? "").trim();
	const zipCode = String(raw.zip_code ?? "").trim();
	const fallbackLabel = [
		subdistrictName,
		districtName,
		cityName,
		provinceName,
		zipCode,
	]
		.filter(Boolean)
		.join(", ");

	const parsed = shippingDestinationSchema.safeParse({
		id: numericId,
		label: String(raw.label ?? fallbackLabel).trim() || fallbackLabel,
		province_name: provinceName,
		city_name: cityName,
		district_name: districtName,
		subdistrict_name: subdistrictName,
		zip_code: zipCode,
	});

	return parsed.success ? parsed.data : null;
}

export function extractCostValue(raw: RawDomesticCostItem): {
	costIdr: number | null;
	etd: string;
} {
	if (typeof raw.cost === "number" && Number.isFinite(raw.cost)) {
		return {
			costIdr: Math.max(0, Math.round(raw.cost)),
			etd: String(raw.etd ?? "").trim(),
		};
	}

	if (typeof raw.price === "number" && Number.isFinite(raw.price)) {
		return {
			costIdr: Math.max(0, Math.round(raw.price)),
			etd: String(raw.etd ?? "").trim(),
		};
	}

	if (raw.cost && typeof raw.cost === "object") {
		const nested = raw.cost as { value?: unknown; etd?: unknown };
		const numericCost = Number(nested.value);
		if (Number.isFinite(numericCost)) {
			return {
				costIdr: Math.max(0, Math.round(numericCost)),
				etd: String(nested.etd ?? raw.etd ?? "").trim(),
			};
		}
	}

	return { costIdr: null, etd: String(raw.etd ?? "").trim() };
}

export function normalizeDomesticCostItem(
	raw: RawDomesticCostItem,
	volumetricByDivisor: { regular: number; cargo: number },
	actualWeightGrams: number,
): ShippingRateOption | null {
	const courierCode = String(raw.code ?? "")
		.trim()
		.toLowerCase();
	const service = String(raw.service ?? raw.service_code ?? "").trim();
	if (!courierCode || !service) {
		return null;
	}

	const { costIdr, etd } = extractCostValue(raw);
	if (costIdr === null) {
		return null;
	}

	const divisorUsed = resolveVolumetricDivisor(courierCode, service);
	const volumetricWeightGrams =
		divisorUsed === CARGO_VOLUMETRIC_DIVISOR
			? volumetricByDivisor.cargo
			: volumetricByDivisor.regular;

	return {
		courierCode,
		courierName: String(raw.name ?? courierCode.toUpperCase()).trim(),
		service,
		description: String(raw.description ?? service).trim(),
		costIdr,
		etd,
		divisorUsed,
		volumetricWeightGrams,
		chargeableWeightGrams: Math.max(actualWeightGrams, volumetricWeightGrams),
	};
}

export function buildRateIdentity(
	rate: Pick<ShippingRateOption, "courierCode" | "service">,
): string {
	return `${rate.courierCode.toLowerCase()}:${rate.service.toUpperCase()}`;
}
