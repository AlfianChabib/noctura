import { z } from "zod";
import type { ShippingAddressSnapshot } from "@/db/schema/orders";
import { checkoutConsentsSchema } from "./privacy";
import {
	courierCodeSchema,
	MAX_QUOTE_ITEM_QUANTITY,
	MAX_QUOTE_ITEMS,
} from "./shipping";
import { MAX_VOUCHER_CODE_LENGTH } from "./voucher";

export const IDEMPOTENCY_KEY_MIN_LENGTH = 8;
export const IDEMPOTENCY_KEY_MAX_LENGTH = 64;
export const MAX_CHECKOUT_NOTES_LENGTH = 500;

export const checkoutHeaderSchema = z.object({
	"idempotency-key": z
		.string({ error: "Header Idempotency-Key wajib disertakan." })
		.trim()
		.min(
			IDEMPOTENCY_KEY_MIN_LENGTH,
			`Header Idempotency-Key minimal ${IDEMPOTENCY_KEY_MIN_LENGTH} karakter.`,
		)
		.max(
			IDEMPOTENCY_KEY_MAX_LENGTH,
			`Header Idempotency-Key maksimal ${IDEMPOTENCY_KEY_MAX_LENGTH} karakter.`,
		)
		.regex(
			/^[A-Za-z0-9._:-]+$/,
			"Header Idempotency-Key hanya boleh berisi huruf, angka, titik, garis bawah, titik dua, atau tanda hubung.",
		),
});

export type CheckoutHeaders = z.infer<typeof checkoutHeaderSchema>;

export const shippingAddressInputSchema = z.strictObject({
	recipientName: z
		.string({ error: "Nama penerima wajib diisi." })
		.trim()
		.min(2, "Nama penerima minimal 2 karakter.")
		.max(120, "Nama penerima maksimal 120 karakter."),
	recipientPhone: z
		.string({ error: "Nomor telepon penerima wajib diisi." })
		.trim()
		.min(8, "Nomor telepon penerima minimal 8 karakter.")
		.max(20, "Nomor telepon penerima maksimal 20 karakter."),
	addressLine: z
		.string({ error: "Alamat lengkap wajib diisi." })
		.trim()
		.min(5, "Alamat lengkap minimal 5 karakter.")
		.max(500, "Alamat lengkap maksimal 500 karakter."),
	rajaongkirSubdistrictId: z
		.number({ error: "ID kelurahan RajaOngkir wajib berupa angka." })
		.int({ error: "ID kelurahan RajaOngkir harus berupa bilangan bulat." })
		.positive({ error: "ID kelurahan RajaOngkir harus lebih besar dari 0." }),
	rajaongkirDistrictId: z.number().int().positive().optional(),
	provinceName: z
		.string({ error: "Nama provinsi wajib diisi." })
		.trim()
		.min(2, "Nama provinsi wajib diisi.")
		.max(100, "Nama provinsi maksimal 100 karakter."),
	cityName: z
		.string({ error: "Nama kota/kabupaten wajib diisi." })
		.trim()
		.min(2, "Nama kota/kabupaten wajib diisi.")
		.max(100, "Nama kota/kabupaten maksimal 100 karakter."),
	districtName: z
		.string({ error: "Nama kecamatan wajib diisi." })
		.trim()
		.min(2, "Nama kecamatan wajib diisi.")
		.max(100, "Nama kecamatan maksimal 100 karakter."),
	subdistrictName: z
		.string({ error: "Nama kelurahan/desa wajib diisi." })
		.trim()
		.min(2, "Nama kelurahan/desa wajib diisi.")
		.max(100, "Nama kelurahan/desa maksimal 100 karakter."),
	postalCode: z
		.string({ error: "Kode pos wajib diisi." })
		.trim()
		.min(4, "Kode pos minimal 4 karakter.")
		.max(10, "Kode pos maksimal 10 karakter."),
	pinPointLat: z.number().min(-90).max(90).nullable().optional(),
	pinPointLng: z.number().min(-180).max(180).nullable().optional(),
});

export type ShippingAddressInput = z.infer<typeof shippingAddressInputSchema>;

export const checkoutItemInputSchema = z.strictObject({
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

export type CheckoutItemInput = z.infer<typeof checkoutItemInputSchema>;

export const checkoutInputSchema = z
	.strictObject({
		addressId: z
			.uuid({ error: "Address ID harus berupa UUID yang valid." })
			.optional(),
		shippingAddress: shippingAddressInputSchema.optional(),
		items: z
			.array(checkoutItemInputSchema)
			.min(1, "Minimal 1 item varian diperlukan untuk checkout.")
			.max(
				MAX_QUOTE_ITEMS,
				`Maksimal ${MAX_QUOTE_ITEMS} varian berbeda dalam satu checkout.`,
			)
			.optional(),
		courierCode: courierCodeSchema,
		courierService: z
			.string({ error: "Layanan kurir wajib dipilih." })
			.trim()
			.min(1, "Layanan kurir wajib dipilih.")
			.max(50, "Nama layanan kurir maksimal 50 karakter."),
		voucherCode: z
			.string()
			.trim()
			.min(1, "Kode voucher tidak boleh kosong.")
			.max(
				MAX_VOUCHER_CODE_LENGTH,
				`Kode voucher maksimal ${MAX_VOUCHER_CODE_LENGTH} karakter.`,
			)
			.toUpperCase()
			.optional(),
		customerNotes: z
			.string()
			.trim()
			.max(
				MAX_CHECKOUT_NOTES_LENGTH,
				`Catatan pesanan maksimal ${MAX_CHECKOUT_NOTES_LENGTH} karakter.`,
			)
			.optional(),
		isFlashSale: z.boolean().optional(),
		consents: checkoutConsentsSchema.optional(),
	})
	.superRefine((data, ctx) => {
		const hasAddressId = data.addressId !== undefined;
		const hasInlineAddress = data.shippingAddress !== undefined;

		if (!hasAddressId && !hasInlineAddress) {
			ctx.addIssue({
				code: "custom",
				path: ["addressId"],
				message:
					"Pilih alamat tersimpan (addressId) atau lengkapi alamat pengiriman (shippingAddress).",
			});
		}

		if (hasAddressId && hasInlineAddress) {
			ctx.addIssue({
				code: "custom",
				path: ["shippingAddress"],
				message:
					"Gunakan salah satu: addressId atau shippingAddress, bukan keduanya sekaligus.",
			});
		}
	});

export type CheckoutInput = z.infer<typeof checkoutInputSchema>;

export type InsufficientStockReason =
	| "insufficient_stock"
	| "out_of_stock"
	| "unavailable";

export interface InsufficientStockVariant {
	variantId: string;
	sku: string | null;
	productName: string | null;
	colorName: string | null;
	sizeLabel: string | null;
	requestedQuantity: number;
	availableQuantity: number;
	reason: InsufficientStockReason;
}

export interface CheckoutOrderItemResponse {
	id: string;
	variantId: string;
	skuSnapshot: string;
	productNameSnapshot: string;
	colorSnapshot: string;
	sizeSnapshot: string;
	unitPriceIdr: number;
	quantity: number;
	subtotalIdr: number;
	weightGramsSnapshot: number;
	dimensionsCmSnapshot: {
		lengthCm: number;
		widthCm: number;
		heightCm: number;
	};
	imageUrl?: string | null;
	productSlug?: string | null;
	colorHex?: string | null;
}

export interface CheckoutShipmentResponse {
	id: string;
	direction: "outbound" | "exchange_outbound";
	shipmentStatus:
		| "preparing"
		| "ready_to_ship"
		| "in_transit"
		| "out_for_delivery"
		| "delivered"
		| "returned_to_sender";
	originSubdistrictId: number;
	destinationSubdistrictId: number;
	courierCode: string;
	courierService: string;
	etd: string | null;
	actualWeightGrams: number;
	volumetricWeightGrams: number;
	chargeableWeightGrams: number;
	shippingCostIdr: number;
	awbNumber?: string | null;
	shippedAt?: string | null;
	deliveredAt?: string | null;
}

export interface CheckoutPaymentResponse {
	id: string;
	midtransOrderId: string;
	snapToken: string;
	snapRedirectUrl: string;
	grossAmountIdr: number;
	midtransStatus: string;
	expiresAt: string;
	paymentType?: string | null;
	acquiringBank?: string | null;
	vaNumber?: string | null;
	settledAt?: string | null;
}

export interface CheckoutOrderResponse {
	id: string;
	orderNumber: string;
	idempotencyKey: string;
	userId: string | null;
	orderStatus: string;
	paymentStatus: string;
	subtotalIdr: number;
	discountIdr: number;
	shippingCostIdr: number;
	grandTotalIdr: number;
	voucherId: string | null;
	voucherCodeSnapshot: string | null;
	customerEmailSnapshot: string;
	shippingAddressSnapshot: ShippingAddressSnapshot;
	customerNotes: string | null;
	reservedUntil: string;
	paidAt?: string | null;
	completedAt?: string | null;
	cancelledAt?: string | null;
	cancelReason?: string | null;
	createdAt: string;
	items: CheckoutOrderItemResponse[];
	shipment: CheckoutShipmentResponse;
	payment: CheckoutPaymentResponse | null;
}

export interface CheckoutResponse {
	idempotentReplay: boolean;
	order: CheckoutOrderResponse;
}
