import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { cartKeys } from "@/lib/queries/cart";
import { orderKeys } from "@/lib/queries/orders";
import type {
	CheckoutInput,
	CheckoutResponse,
	InsufficientStockVariant,
} from "@/shared/schemas/checkout";
import type { RetryPaymentResponse } from "@/shared/schemas/payment";

export const checkoutKeys = {
	all: ["checkout"] as const,
	submit: () => [...checkoutKeys.all, "submit"] as const,
	retryPayment: (orderId: string) =>
		[...checkoutKeys.all, "retry-payment", orderId] as const,
};

export class CheckoutApiError extends Error {
	readonly status: number;
	readonly code?: string;
	readonly insufficientVariants?: InsufficientStockVariant[];
	readonly orderId?: string;
	readonly orderNumber?: string;

	constructor(
		message: string,
		status: number,
		options?: {
			code?: string;
			insufficientVariants?: InsufficientStockVariant[];
			orderId?: string;
			orderNumber?: string;
		},
	) {
		super(message);
		this.name = "CheckoutApiError";
		this.status = status;
		this.code = options?.code;
		this.insufficientVariants = options?.insufficientVariants;
		this.orderId = options?.orderId;
		this.orderNumber = options?.orderNumber;
	}
}

export interface SubmitCheckoutVariables {
	input: CheckoutInput;
	idempotencyKey: string;
}

async function parseCheckoutApiError(
	res: { status: number; json(): Promise<unknown> },
	fallbackMessage: string,
): Promise<CheckoutApiError> {
	const body = (await res.json().catch(() => null)) as {
		message?: string;
		error?:
			| string
			| {
					message?: string;
					code?: string;
					details?: {
						insufficientVariants?: InsufficientStockVariant[];
						orderId?: string;
						orderNumber?: string;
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
		fallbackMessage;

	return new CheckoutApiError(message, res.status, {
		code: nestedError?.code,
		insufficientVariants: nestedError?.details?.insufficientVariants,
		orderId: nestedError?.details?.orderId,
		orderNumber: nestedError?.details?.orderNumber,
	});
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
		throw await parseCheckoutApiError(
			res,
			`Checkout gagal diproses (HTTP ${res.status}).`,
		);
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
			void queryClient.invalidateQueries({ queryKey: orderKeys.lists() });
		},
	});
}

export async function retryOrderPaymentApi(
	orderId: string,
): Promise<RetryPaymentResponse> {
	const res = await api.orders[":id"]["retry-payment"].$post({
		param: { id: orderId },
	});

	if (!res.ok) {
		throw await parseCheckoutApiError(
			res,
			`Gagal membuat ulang token pembayaran (HTTP ${res.status}).`,
		);
	}

	return (await res.json()) as RetryPaymentResponse;
}

export function useRetryPaymentMutation() {
	return useMutation({
		mutationFn: (orderId: string) => retryOrderPaymentApi(orderId),
	});
}
