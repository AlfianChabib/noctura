import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { cartKeys } from "@/lib/queries/cart";
import type {
	CheckoutInput,
	CheckoutResponse,
	InsufficientStockVariant,
} from "@/shared/schemas/checkout";

export const checkoutKeys = {
	all: ["checkout"] as const,
	submit: () => [...checkoutKeys.all, "submit"] as const,
};

export class CheckoutApiError extends Error {
	readonly status: number;
	readonly code?: string;
	readonly insufficientVariants?: InsufficientStockVariant[];

	constructor(
		message: string,
		status: number,
		options?: {
			code?: string;
			insufficientVariants?: InsufficientStockVariant[];
		},
	) {
		super(message);
		this.name = "CheckoutApiError";
		this.status = status;
		this.code = options?.code;
		this.insufficientVariants = options?.insufficientVariants;
	}
}

export interface SubmitCheckoutVariables {
	input: CheckoutInput;
	idempotencyKey: string;
}

export async function submitCheckoutApi({
	input,
	idempotencyKey,
}: SubmitCheckoutVariables): Promise<CheckoutResponse> {
	const res = await api.checkout.$post({
		header: {
			"idempotency-key": idempotencyKey,
		},
		json: input,
	});

	if (!res.ok) {
		const body = (await res.json().catch(() => null)) as {
			message?: string;
			error?:
				| string
				| {
						message?: string;
						code?: string;
						details?: {
							insufficientVariants?: InsufficientStockVariant[];
						};
				  };
		} | null;

		const nestedError =
			typeof body?.error === "object" && body.error !== null
				? body.error
				: undefined;
		const message =
			body?.message ||
			nestedError?.message ||
			(typeof body?.error === "string" ? body.error : undefined) ||
			`Checkout gagal diproses (HTTP ${res.status}).`;

		throw new CheckoutApiError(message, res.status, {
			code: nestedError?.code,
			insufficientVariants: nestedError?.details?.insufficientVariants,
		});
	}

	return (await res.json()) as CheckoutResponse;
}

export function useCheckoutMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationKey: checkoutKeys.submit(),
		mutationFn: (variables: SubmitCheckoutVariables) =>
			submitCheckoutApi(variables),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: cartKeys.all });
		},
	});
}
