export const PACKAGING_DIMENSION_BUFFER_CM = 2;
export const PACKAGING_WEIGHT_BUFFER_GRAMS = 100;
export const DEFAULT_REGULAR_DIVISOR = 6000;
export const CARGO_VOLUMETRIC_DIVISOR = 4000;
export const WEIGHT_BUCKET_STEP_GRAMS = 500;

/**
 * Configurable volumetric divisors per courier and service code.
 * Standard domestic air/regular services use 6000; ground cargo services use 4000.
 */
export const COURIER_VOLUMETRIC_DIVISORS: Record<
	string,
	{ defaultDivisor: number; services?: Record<string, number> }
> = {
	jne: {
		defaultDivisor: DEFAULT_REGULAR_DIVISOR,
		services: {
			JTR: CARGO_VOLUMETRIC_DIVISOR,
			JTR18: CARGO_VOLUMETRIC_DIVISOR,
			JTR25: CARGO_VOLUMETRIC_DIVISOR,
			JTR50: CARGO_VOLUMETRIC_DIVISOR,
			"JTR<130": CARGO_VOLUMETRIC_DIVISOR,
			"JTR>130": CARGO_VOLUMETRIC_DIVISOR,
		},
	},
	jnt: {
		defaultDivisor: DEFAULT_REGULAR_DIVISOR,
		services: {
			JNT_CARGO: CARGO_VOLUMETRIC_DIVISOR,
			CARGO: CARGO_VOLUMETRIC_DIVISOR,
		},
	},
	sicepat: {
		defaultDivisor: DEFAULT_REGULAR_DIVISOR,
		services: {
			GOKIL: CARGO_VOLUMETRIC_DIVISOR,
		},
	},
	lion: {
		defaultDivisor: DEFAULT_REGULAR_DIVISOR,
		services: {
			BIGPACK: CARGO_VOLUMETRIC_DIVISOR,
		},
	},
	pos: {
		defaultDivisor: DEFAULT_REGULAR_DIVISOR,
		services: {
			KARGO: CARGO_VOLUMETRIC_DIVISOR,
			"POS KARGO": CARGO_VOLUMETRIC_DIVISOR,
			"PAKET JUMBO": CARGO_VOLUMETRIC_DIVISOR,
		},
	},
};

export interface ParcelItemDimensionInput {
	weightGrams: number;
	lengthCm: number;
	widthCm: number;
	heightCm: number;
	quantity: number;
}

export interface ParcelDimensionsCm {
	lengthCm: number;
	widthCm: number;
	heightCm: number;
}

export interface ParcelMetrics {
	rawActualWeightGrams: number;
	actualWeightGrams: number;
	packagingWeightBufferGrams: number;
	parcelDimensionsCm: ParcelDimensionsCm;
}

export interface PackageWeightOptions {
	courierCode?: string;
	serviceCode?: string;
	divisor?: number;
	customDivisorMap?: Record<
		string,
		{ defaultDivisor: number; services?: Record<string, number> }
	>;
}

export interface PackageWeightResult extends ParcelMetrics {
	divisor: number;
	volumetricWeightGrams: number;
	chargeableWeightGrams: number;
	weightBucket500g: number;
}

function assertPositiveFinite(value: number, label: string): void {
	if (!Number.isFinite(value) || value <= 0) {
		throw new RangeError(`${label} harus berupa angka positif yang valid.`);
	}
}

/**
 * Resolves the volumetric divisor `D` for a given courier and service code.
 */
export function resolveVolumetricDivisor(
	courierCode?: string,
	serviceCode?: string,
	customDivisorMap = COURIER_VOLUMETRIC_DIVISORS,
): number {
	if (!courierCode) {
		return DEFAULT_REGULAR_DIVISOR;
	}

	const normalizedCourier = courierCode.trim().toLowerCase();
	const courierRule = customDivisorMap[normalizedCourier];
	if (!courierRule) {
		return DEFAULT_REGULAR_DIVISOR;
	}

	if (serviceCode && courierRule.services) {
		const normalizedService = serviceCode.trim().toUpperCase();
		const exactServiceDivisor = courierRule.services[normalizedService];
		if (exactServiceDivisor !== undefined) {
			return exactServiceDivisor;
		}
		if (
			normalizedService.includes("CARGO") ||
			normalizedService.includes("KARGO")
		) {
			return CARGO_VOLUMETRIC_DIVISOR;
		}
	}

	return courierRule.defaultDivisor;
}

/**
 * Returns true when a courier/service combination applies ground cargo volumetric rules.
 */
export function isCargoService(
	courierCode: string,
	serviceCode: string,
	customDivisorMap = COURIER_VOLUMETRIC_DIVISORS,
): boolean {
	return (
		resolveVolumetricDivisor(courierCode, serviceCode, customDivisorMap) ===
		CARGO_VOLUMETRIC_DIVISOR
	);
}

/**
 * Aggregates item weights and dimensions into a single outer fashion parcel
 * with cardboard/polymailer packaging buffers (+2 cm per side, +100 g weight).
 */
export function aggregateParcelMetrics(
	items: readonly ParcelItemDimensionInput[],
): ParcelMetrics {
	if (items.length === 0) {
		throw new RangeError(
			"Daftar item tidak boleh kosong saat menghitung dimensi paket.",
		);
	}

	let rawActualWeightGrams = 0;
	let maxLengthCm = 0;
	let maxWidthCm = 0;
	let stackedHeightCm = 0;

	for (const item of items) {
		assertPositiveFinite(item.weightGrams, "Berat item (gram)");
		assertPositiveFinite(item.lengthCm, "Panjang item (cm)");
		assertPositiveFinite(item.widthCm, "Lebar item (cm)");
		assertPositiveFinite(item.heightCm, "Tinggi item (cm)");
		assertPositiveFinite(item.quantity, "Kuantitas item");

		rawActualWeightGrams += Math.round(item.weightGrams * item.quantity);

		// Normalize item orientation [smallest, middle, largest] and stack flat along smallest axis
		const [smallestSide, middleSide, largestSide] = [
			item.lengthCm,
			item.widthCm,
			item.heightCm,
		].sort((a, b) => a - b);

		if (largestSide > maxLengthCm) maxLengthCm = largestSide;
		if (middleSide > maxWidthCm) maxWidthCm = middleSide;
		stackedHeightCm += smallestSide * item.quantity;
	}

	return {
		rawActualWeightGrams,
		actualWeightGrams: rawActualWeightGrams + PACKAGING_WEIGHT_BUFFER_GRAMS,
		packagingWeightBufferGrams: PACKAGING_WEIGHT_BUFFER_GRAMS,
		parcelDimensionsCm: {
			lengthCm: Math.ceil(maxLengthCm) + PACKAGING_DIMENSION_BUFFER_CM,
			widthCm: Math.ceil(maxWidthCm) + PACKAGING_DIMENSION_BUFFER_CM,
			heightCm: Math.ceil(stackedHeightCm) + PACKAGING_DIMENSION_BUFFER_CM,
		},
	};
}

/**
 * Computes volumetric weight in grams: ceil(((P * L * T) / D) * 1000).
 */
export function calculateVolumetricWeightGrams(
	dimensions: ParcelDimensionsCm,
	divisor: number = DEFAULT_REGULAR_DIVISOR,
): number {
	assertPositiveFinite(dimensions.lengthCm, "Panjang paket (cm)");
	assertPositiveFinite(dimensions.widthCm, "Lebar paket (cm)");
	assertPositiveFinite(dimensions.heightCm, "Tinggi paket (cm)");
	assertPositiveFinite(divisor, "Pembagi volumetrik");

	const volumeCm3 =
		dimensions.lengthCm * dimensions.widthCm * dimensions.heightCm;
	return Math.ceil((volumeCm3 / divisor) * 1000);
}

/**
 * Rounds weight up to the nearest 500g bucket for deterministic rate cache keys.
 */
export function bucketWeight500g(weightGrams: number): number {
	assertPositiveFinite(weightGrams, "Berat paket (gram)");
	return (
		Math.ceil(weightGrams / WEIGHT_BUCKET_STEP_GRAMS) * WEIGHT_BUCKET_STEP_GRAMS
	);
}

/**
 * Computes full parcel weight breakdown including packaging buffers,
 * volumetric weight, chargeable weight = max(actual, volumetric), and 500g cache bucket.
 */
export function calculatePackageWeight(
	items: readonly ParcelItemDimensionInput[],
	options: PackageWeightOptions = {},
): PackageWeightResult {
	const metrics = aggregateParcelMetrics(items);
	const divisor =
		options.divisor ??
		resolveVolumetricDivisor(
			options.courierCode,
			options.serviceCode,
			options.customDivisorMap,
		);

	const volumetricWeightGrams = calculateVolumetricWeightGrams(
		metrics.parcelDimensionsCm,
		divisor,
	);
	const chargeableWeightGrams = Math.max(
		metrics.actualWeightGrams,
		volumetricWeightGrams,
	);

	return {
		...metrics,
		divisor,
		volumetricWeightGrams,
		chargeableWeightGrams,
		weightBucket500g: bucketWeight500g(chargeableWeightGrams),
	};
}
