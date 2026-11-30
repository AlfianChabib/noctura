import {
	keepPreviousData,
	queryOptions,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useCallback } from "react";
import {
	getApiErrorMessage,
	getIsomorphicApi,
} from "@/lib/queries/isomorphic-api";
import type {
	CustomerOrdersListResponse,
	OrderDetailResponse,
	OrderListQuery,
} from "@/shared/schemas/orders";
import type { OrderTrackingResponse } from "@/shared/schemas/tracking";

export const orderKeys = {
	all: ["orders"] as const,
	lists: () => [...orderKeys.all, "list"] as const,
	list: (filter: OrderListQuery) => [...orderKeys.lists(), filter] as const,
	details: () => [...orderKeys.all, "detail"] as const,
	detail: (orderId: string) => [...orderKeys.details(), orderId] as const,
	tracking: (orderId: string) =>
		[...orderKeys.detail(orderId), "tracking"] as const,
};

export class OrderApiError extends Error {
	readonly status: number;

	constructor(message: string, status: number) {
		super(message);
		this.name = "OrderApiError";
		this.status = status;
	}
}

export type { CustomerOrdersListResponse, OrderDetailResponse };

function toOrdersQueryParams(filter: OrderListQuery) {
	return {
		status: filter.status,
		page: String(filter.page),
		limit: String(filter.limit),
	};
}

export const ordersListQueryOptions = (filter: OrderListQuery) =>
	queryOptions({
		queryKey: orderKeys.list(filter),
		staleTime: 1000 * 15,
		queryFn: async (): Promise<CustomerOrdersListResponse> => {
			const client = await getIsomorphicApi();
			const res = await client.orders.$get({
				query: toOrdersQueryParams(filter),
			});
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal memuat daftar pesanan.",
				);
				throw new OrderApiError(message, res.status);
			}
			return (await res.json()) as CustomerOrdersListResponse;
		},
	});

export function useOrdersListQuery(filter: OrderListQuery) {
	return useQuery({
		...ordersListQueryOptions(filter),
		placeholderData: keepPreviousData,
	});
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

export const orderTrackingQueryOptions = (orderId: string, enabled = true) =>
	queryOptions({
		queryKey: orderKeys.tracking(orderId),
		enabled: Boolean(orderId) && enabled,
		staleTime: 1000 * 60 * 5,
		queryFn: async (): Promise<OrderTrackingResponse> => {
			const client = await getIsomorphicApi();
			const res = await client.orders[":id"].tracking.$get({
				param: { id: orderId },
			});
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal memuat pelacakan resi pengiriman.",
				);
				throw new OrderApiError(message, res.status);
			}
			return (await res.json()) as OrderTrackingResponse;
		},
	});

export function useOrderTrackingQuery(orderId: string, enabled = true) {
	return useQuery(orderTrackingQueryOptions(orderId, enabled));
}

export function useOrderPrefetchers() {
	const queryClient = useQueryClient();

	const prefetchOrdersPage = useCallback(
		(filter: OrderListQuery) => {
			void queryClient.prefetchQuery(ordersListQueryOptions(filter));
		},
		[queryClient],
	);

	const prefetchOrderDetail = useCallback(
		(orderId: string) => {
			if (!orderId) return;
			void queryClient.prefetchQuery(orderDetailQueryOptions(orderId));
		},
		[queryClient],
	);

	return {
		prefetchOrdersPage,
		prefetchOrderDetail,
	};
}
