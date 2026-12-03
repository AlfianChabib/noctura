import { z } from "zod";

export const SUPPORTED_COURIERS = [
	"jne",
	"jnt",
	"sicepat",
	"lion",
	"pos",
] as const;

export type SupportedCourier = (typeof SUPPORTED_COURIERS)[number];

export const DEFAULT_DESTINATION_SEARCH_LIMIT = 15;
export const MAX_DESTINATION_SEARCH_LIMIT = 50;
export const MAX_QUOTE_ITEMS = 50;
export const MAX_QUOTE_ITEM_QUANTITY = 99;

export const courierCodeSchema = z.enum(SUPPORTED_COURIERS, {
	error: "Kurir harus salah satu dari: jne, jnt, sicepat, lion, atau pos.",
});

export const destinationSearchQuerySchema = z.object({
	search: z
		.string({ error: "Parameter pencarian wilayah wajib diisi." })
		.trim()
		.min(2, "Kata kunci pencarian minimal 2 karakter.")
		.max(100, "Kata kunci pencarian maksimal 100 karakter."),
	limit: z
		.union([z.literal("").transform(() => undefined), z.coerce.number()])
		.pipe(
			z
				.int({ error: "Limit harus berupa bilangan bulat." })
				.min(1, "Limit minimal 1.")
				.max(
					MAX_DESTINATION_SEARCH_LIMIT,
					`Limit maksimal ${MAX_DESTINATION_SEARCH_LIMIT}.`,
				)
				.default(DEFAULT_DESTINATION_SEARCH_LIMIT),
		)
		.optional()
		.transform((val) => val ?? DEFAULT_DESTINATION_SEARCH_LIMIT),
	offset: z
		.union([z.literal("").transform(() => undefined), z.coerce.number()])
		.pipe(
			z
				.int({ error: "Offset harus berupa bilangan bulat." })
				.min(0, "Offset tidak boleh negatif.")
				.max(500, "Offset maksimal 500.")
				.default(0),
		)
		.optional()
		.transform((val) => val ?? 0),
});

export type DestinationSearchQuery = z.infer<
	typeof destinationSearchQuerySchema
>;

export const shippingDestinationSchema = z.object({
	id: z.number().int().positive(),
	label: z.string(),
	province_name: z.string(),
	city_name: z.string(),
	district_name: z.string(),
	subdistrict_name: z.string(),
	zip_code: z.string(),
});

export type ShippingDestination = z.infer<typeof shippingDestinationSchema>;

export interface DestinationSearchResponse {
	items: ShippingDestination[];
	cacheHit: boolean;
}

export const shippingQuoteItemSchema = z.strictObject({
	variantId: z.uuid({ error: "Variant ID harus berupa UUID yang valid." }),
	quantity: z
		.number({ error: "Kuantitas item harus berupa angka." })
		.int({ error: "Kuantitas item harus berupa bilangan bulat." })
		.min(1, "Kuantitas item minimal 1.")
		.max(
			MAX_QUOTE_ITEM_QUANTITY,
			`Kuantitas item maksimal ${MAX_QUOTE_ITEM_QUANTITY}.`,
		),
});

export type ShippingQuoteItem = z.infer<typeof shippingQuoteItemSchema>;

export const shippingQuoteRequestSchema = z.strictObject({
	destinationSubdistrictId: z
		.number({ error: "ID kelurahan tujuan wajib berupa angka." })
		.int({ error: "ID kelurahan tujuan harus berupa bilangan bulat." })
		.positive({ error: "ID kelurahan tujuan harus lebih besar dari 0." }),
	items: z
		.array(shippingQuoteItemSchema)
		.min(1, "Minimal 1 item varian diperlukan untuk menghitung ongkos kirim.")
		.max(
			MAX_QUOTE_ITEMS,
			`Maksimal ${MAX_QUOTE_ITEMS} varian berbeda dalam satu permintaan ongkos kirim.`,
		),
	couriers: z
		.array(courierCodeSchema)
		.min(1, "Pilih minimal 1 kurir.")
		.max(10, "Maksimal 10 kurir dalam satu permintaan.")
		.optional(),
});

export type ShippingQuoteRequest = z.infer<typeof shippingQuoteRequestSchema>;

export const shippingRateOptionSchema = z.object({
	courierCode: z.string(),
	courierName: z.string(),
	service: z.string(),
	description: z.string(),
	costIdr: z.number().int().nonnegative(),
	etd: z.string(),
	divisorUsed: z.number().int().positive(),
	volumetricWeightGrams: z.number().int().positive(),
	chargeableWeightGrams: z.number().int().positive(),
	isFallback: z.boolean().optional(),
});

export type ShippingRateOption = z.infer<typeof shippingRateOptionSchema>;

export interface ShippingWeightSummary {
	rawActualWeightGrams: number;
	actualWeightGrams: number;
	packagingWeightBufferGrams: number;
	parcelDimensionsCm: {
		lengthCm: number;
		widthCm: number;
		heightCm: number;
	};
	regularVolumetricWeightGrams: number;
	cargoVolumetricWeightGrams: number;
	chargeableWeightGrams: number;
	weightBucket500g: number;
}

export interface ShippingQuoteResponse {
	originSubdistrictId: number;
	destinationSubdistrictId: number;
	weightSummary: ShippingWeightSummary;
	rates: ShippingRateOption[];
	cacheHit: boolean;
	cachedAt: string;
	expiresAt: string;
	fallbackUsed?: boolean;
	fallbackSource?: "stale_cache" | "estimated_flat_rate";
	fallbackReason?: string;
}
