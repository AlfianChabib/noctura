import {
	queryOptions,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import {
	getApiErrorMessage,
	getIsomorphicApi,
} from "@/lib/queries/isomorphic-api";
import { orderKeys } from "@/lib/queries/orders";
import type {
	AdminOrderDetailResponse,
	AdminOrderDto,
	AdminOrderListQuery,
	AdminOrderMutationResponse,
	AdminOrdersListResponse,
	ShipOrderInput,
} from "@/shared/schemas/orders";

export const adminOrdersKeys = {
	all: ["admin", "orders"] as const,
	lists: () => [...adminOrdersKeys.all, "list"] as const,
	list: (filter: AdminOrderListQuery) =>
		[...adminOrdersKeys.lists(), filter] as const,
	details: () => [...adminOrdersKeys.all, "detail"] as const,
	detail: (orderId: string) => [...adminOrdersKeys.details(), orderId] as const,
};

function toAdminOrdersQueryParams(filter: AdminOrderListQuery) {
	return {
		status: filter.status,
		sort: filter.sort,
		page: String(filter.page),
		limit: String(filter.limit),
		search: filter.search,
	};
}

export function adminOrdersQueryOptions(filter: AdminOrderListQuery) {
	return queryOptions({
		queryKey: adminOrdersKeys.list(filter),
		staleTime: 1000 * 10,
		queryFn: async (): Promise<AdminOrdersListResponse> => {
			const client = await getIsomorphicApi();
			const res = await client.admin.orders.$get({
				query: toAdminOrdersQueryParams(filter),
			});
			if (!res.ok) {
				throw new Error(
					await getApiErrorMessage(res, "Gagal memuat daftar pesanan admin."),
				);
			}
			return (await res.json()) as AdminOrdersListResponse;
		},
	});
}

export function adminOrderDetailQueryOptions(orderId: string) {
	return queryOptions({
		queryKey: adminOrdersKeys.detail(orderId),
		enabled: Boolean(orderId),
		staleTime: 1000 * 10,
		queryFn: async (): Promise<AdminOrderDetailResponse> => {
			const client = await getIsomorphicApi();
			const res = await client.admin.orders[":id"].$get({
				param: { id: orderId },
			});
			if (!res.ok) {
				throw new Error(
					await getApiErrorMessage(res, "Gagal memuat rincian pesanan."),
				);
			}
			return (await res.json()) as AdminOrderDetailResponse;
		},
	});
}

export function useStartOrderPackingMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (
			orderId: string,
		): Promise<AdminOrderMutationResponse> => {
			const res = await api.admin.orders[":id"].pack.$patch({
				param: { id: orderId },
			});
			if (!res.ok) {
				throw new Error(
					await getApiErrorMessage(
						res,
						"Gagal mengubah status pesanan menjadi sedang dikemas.",
					),
				);
			}
			return (await res.json()) as AdminOrderMutationResponse;
		},
		onSuccess: async (_data, orderId) => {
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: adminOrdersKeys.all }),
				queryClient.invalidateQueries({ queryKey: orderKeys.detail(orderId) }),
				queryClient.invalidateQueries({ queryKey: orderKeys.lists() }),
			]);
		},
	});
}

export function useShipOrderMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async ({
			orderId,
			payload,
		}: {
			orderId: string;
			payload: ShipOrderInput;
		}): Promise<AdminOrderMutationResponse> => {
			const res = await api.admin.orders[":id"].ship.$patch({
				param: { id: orderId },
				json: payload,
			});
			if (!res.ok) {
				throw new Error(
					await getApiErrorMessage(
						res,
						"Gagal menyimpan nomor resi AWB dan mengirim pesanan.",
					),
				);
			}
			return (await res.json()) as AdminOrderMutationResponse;
		},
		onSuccess: async (_data, variables) => {
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: adminOrdersKeys.all }),
				queryClient.invalidateQueries({
					queryKey: adminOrdersKeys.detail(variables.orderId),
				}),
				queryClient.invalidateQueries({ queryKey: orderKeys.lists() }),
			]);
		},
	});
}

export type AdminOrderRow = AdminOrderDto;
