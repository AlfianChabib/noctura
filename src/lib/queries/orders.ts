import { queryOptions, useQuery } from "@tanstack/react-query";
import {
	getApiErrorMessage,
	getIsomorphicApi,
} from "@/lib/queries/isomorphic-api";
import type { CheckoutOrderResponse } from "@/shared/schemas/checkout";

export const orderKeys = {
	all: ["orders"] as const,
	detail: (orderId: string) => [...orderKeys.all, "detail", orderId] as const,
};

export class OrderApiError extends Error {
	readonly status: number;

	constructor(message: string, status: number) {
		super(message);
		this.name = "OrderApiError";
		this.status = status;
	}
}

export interface OrderDetailResponse {
	order: CheckoutOrderResponse;
}

export const orderDetailQueryOptions = (orderId: string) =>
	queryOptions({
		queryKey: orderKeys.detail(orderId),
		enabled: Boolean(orderId),
		staleTime: 1000 * 15,
		queryFn: async (): Promise<OrderDetailResponse> => {
			const client = await getIsomorphicApi();
			const res = await client.orders[":id"].$get({
				param: { id: orderId },
			});
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal memuat detail pesanan.",
				);
				throw new OrderApiError(message, res.status);
			}
			return (await res.json()) as OrderDetailResponse;
		},
	});

export function useOrderDetailQuery(orderId: string) {
	return useQuery(orderDetailQueryOptions(orderId));
}
