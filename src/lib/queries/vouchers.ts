import { useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { getApiErrorMessage } from "@/lib/queries/isomorphic-api";
import type {
	VoucherValidateInput,
	VoucherValidateResponse,
} from "@/shared/schemas/voucher";

export const voucherKeys = {
	all: ["vouchers"] as const,
	validations: () => [...voucherKeys.all, "validate"] as const,
};

export class VoucherApiError extends Error {
	readonly status: number;

	constructor(message: string, status: number) {
		super(message);
		this.name = "VoucherApiError";
		this.status = status;
	}
}

export interface ValidateVoucherApiOptions {
	signal?: AbortSignal;
}

export async function validateVoucherApi(
	input: VoucherValidateInput,
	options?: ValidateVoucherApiOptions,
): Promise<VoucherValidateResponse> {
	const res = await api.vouchers.validations.$post(
		{ json: input },
		options?.signal ? { init: { signal: options.signal } } : undefined,
	);

	if (!res.ok) {
		const message = await getApiErrorMessage(
			res,
			"Kode voucher tidak dapat diterapkan.",
		);
		throw new VoucherApiError(message, res.status);
	}

	return (await res.json()) as VoucherValidateResponse;
}

export function useValidateVoucherMutation() {
	return useMutation({
		mutationKey: voucherKeys.validations(),
		mutationFn: (input: VoucherValidateInput) => validateVoucherApi(input),
	});
}
