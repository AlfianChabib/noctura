import { z } from "zod";

export const DISCOUNT_TYPES = [
	"percentage",
	"fixed_amount",
	"free_shipping",
] as const;

export type VoucherDiscountType = (typeof DISCOUNT_TYPES)[number];

export const MAX_VOUCHER_CODE_LENGTH = 40;

export const voucherValidateInputSchema = z.strictObject({
	code: z
		.string({ error: "Kode voucher wajib diisi." })
		.trim()
		.min(1, "Kode voucher wajib diisi.")
		.max(
			MAX_VOUCHER_CODE_LENGTH,
			`Kode voucher maksimal ${MAX_VOUCHER_CODE_LENGTH} karakter.`,
		)
		.toUpperCase(),
	subtotalIdr: z
		.number({ error: "Subtotal belanja harus berupa angka." })
		.int({ error: "Subtotal belanja harus berupa bilangan bulat." })
		.nonnegative({ error: "Subtotal belanja tidak boleh negatif." }),
	shippingCostIdr: z
		.number({ error: "Ongkos kirim harus berupa angka." })
		.int({ error: "Ongkos kirim harus berupa bilangan bulat." })
		.nonnegative({ error: "Ongkos kirim tidak boleh negatif." }),
});

export type VoucherValidateInput = z.infer<typeof voucherValidateInputSchema>;

export interface VoucherDiscountCalculationInput {
	discountType: VoucherDiscountType;
	discountValue: number;
	maxDiscountIdr: number | null;
	subtotalIdr: number;
	shippingCostIdr: number;
}

export interface VoucherDiscountCalculationResult {
	discountIdr: number;
	grandTotalIdr: number;
}

export function calculateVoucherDiscount({
	discountType,
	discountValue,
	maxDiscountIdr,
	subtotalIdr,
	shippingCostIdr,
}: VoucherDiscountCalculationInput): VoucherDiscountCalculationResult {
	const safeSubtotal = Math.max(0, Math.trunc(subtotalIdr));
	const safeShipping = Math.max(0, Math.trunc(shippingCostIdr));
	const safeValue = Math.max(0, Math.trunc(discountValue));
	const safeMaxDiscount =
		maxDiscountIdr !== null && maxDiscountIdr !== undefined
			? Math.max(0, Math.trunc(maxDiscountIdr))
			: null;

	let rawDiscount = 0;

	switch (discountType) {
		case "percentage": {
			const calculated = Math.floor((safeSubtotal * safeValue) / 100);
			const cappedByMax =
				safeMaxDiscount !== null
					? Math.min(calculated, safeMaxDiscount)
					: calculated;
			rawDiscount = Math.min(cappedByMax, safeSubtotal);
			break;
		}
		case "fixed_amount": {
			rawDiscount = Math.min(safeValue, safeSubtotal);
			break;
		}
		case "free_shipping": {
			rawDiscount =
				safeMaxDiscount !== null
					? Math.min(safeShipping, safeMaxDiscount)
					: safeShipping;
			break;
		}
	}

	const discountIdr = Math.max(
		0,
		Math.min(rawDiscount, safeSubtotal + safeShipping),
	);
	const grandTotalIdr = Math.max(0, safeSubtotal - discountIdr + safeShipping);

	return {
		discountIdr,
		grandTotalIdr,
	};
}

export interface VoucherValidateResponse {
	valid: true;
	voucherId: string;
	code: string;
	discountType: VoucherDiscountType;
	discountValue: number;
	minOrderIdr: number;
	maxDiscountIdr: number | null;
	subtotalIdr: number;
	shippingCostIdr: number;
	discountIdr: number;
	grandTotalIdr: number;
	remainingGlobalQuota: number | null;
	remainingUserQuota: number;
	endsAt: string;
}

export interface VoucherOrderSnapshot {
	voucherId: string;
	voucherCodeSnapshot: string;
	discountType: VoucherDiscountType;
	discountIdr: number;
	grandTotalIdr: number;
}
