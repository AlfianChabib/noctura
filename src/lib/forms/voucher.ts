import {
	type ValidateVoucherApiOptions,
	validateVoucherApi,
} from "@/lib/queries/vouchers";
import {
	MAX_VOUCHER_CODE_LENGTH,
	type VoucherValidateInput,
	type VoucherValidateResponse,
} from "@/shared/schemas/voucher";

export const DEFAULT_VOUCHER_DEBOUNCE_MS = 500;

export type VoucherValidateFn = (
	input: VoucherValidateInput,
	options?: ValidateVoucherApiOptions,
) => Promise<VoucherValidateResponse>;

export interface CreateVoucherAsyncValidatorOptions {
	getSubtotalIdr: () => number;
	getShippingCostIdr: () => number;
	validateFn?: VoucherValidateFn;
	onApply?: (voucher: VoucherValidateResponse) => void;
	onClear?: () => void;
}

/**
 * Builds the debounced TanStack Form `onChangeAsync` validator for voucher codes.
 */
export function createVoucherAsyncValidator({
	getSubtotalIdr,
	getShippingCostIdr,
	validateFn = validateVoucherApi,
	onApply,
	onClear,
}: CreateVoucherAsyncValidatorOptions) {
	return async ({
		value,
		signal,
	}: {
		value: string;
		signal?: AbortSignal;
	}): Promise<string | undefined> => {
		const normalizedCode = value.trim().toUpperCase();
		if (!normalizedCode) {
			onClear?.();
			return undefined;
		}

		if (normalizedCode.length > MAX_VOUCHER_CODE_LENGTH) {
			onClear?.();
			return `Kode voucher maksimal ${MAX_VOUCHER_CODE_LENGTH} karakter.`;
		}

		try {
			const result = await validateFn(
				{
					code: normalizedCode,
					subtotalIdr: getSubtotalIdr(),
					shippingCostIdr: getShippingCostIdr(),
				},
				{ signal },
			);
			onApply?.(result);
			return undefined;
		} catch (error) {
			if (error instanceof Error && error.name === "AbortError") {
				return undefined;
			}
			onClear?.();
			return error instanceof Error
				? error.message
				: "Kode voucher tidak valid.";
		}
	};
}
