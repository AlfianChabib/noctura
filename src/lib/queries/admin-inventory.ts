import {
	queryOptions,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { adminCatalogKeys } from "@/lib/queries/admin-catalog";
import {
	getApiErrorMessage,
	getIsomorphicApi,
} from "@/lib/queries/isomorphic-api";
import type {
	InventoryFilter,
	StockAdjustmentInput,
	StockMovementFilter,
} from "@/shared/schemas/inventory";

export const adminInventoryKeys = {
	all: ["admin", "inventory"] as const,
	lists: () => [...adminInventoryKeys.all, "list"] as const,
	list: (filter: InventoryFilter) =>
		[...adminInventoryKeys.lists(), filter] as const,
	movements: () => [...adminInventoryKeys.all, "movements"] as const,
	movementsList: (filter: StockMovementFilter) =>
		[...adminInventoryKeys.movements(), filter] as const,
};

function toInventoryQueryParams(filter: InventoryFilter) {
	return {
		page: String(filter.page),
		limit: String(filter.limit),
		stockStatus: filter.stockStatus,
		sort: filter.sort,
		...(filter.search ? { search: filter.search } : {}),
	};
}

function toMovementQueryParams(filter: StockMovementFilter) {
	return {
		page: String(filter.page),
		limit: String(filter.limit),
		...(filter.variantId ? { variantId: filter.variantId } : {}),
		...(filter.movementType ? { movementType: filter.movementType } : {}),
	};
}

export function adminInventoryQueryOptions(filter: InventoryFilter) {
	return queryOptions({
		queryKey: adminInventoryKeys.list(filter),
		staleTime: 1000 * 10,
		queryFn: async () => {
			const client = await getIsomorphicApi();
			const res = await client.admin.inventory.$get({
				query: toInventoryQueryParams(filter),
			});
			if (!res.ok) {
				throw new Error(
					await getApiErrorMessage(res, "Gagal memuat daftar inventori SKU."),
				);
			}
			return res.json();
		},
	});
}

export function stockMovementsQueryOptions(filter: StockMovementFilter) {
	return queryOptions({
		queryKey: adminInventoryKeys.movementsList(filter),
		staleTime: 1000 * 10,
		queryFn: async () => {
			const client = await getIsomorphicApi();
			const res = await client.admin.inventory.movements.$get({
				query: toMovementQueryParams(filter),
			});
			if (!res.ok) {
				throw new Error(
					await getApiErrorMessage(res, "Gagal memuat riwayat mutasi stok."),
				);
			}
			return res.json();
		},
	});
}

export function useAdjustStockMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (payload: StockAdjustmentInput) => {
			const res = await api.admin.inventory.adjust.$patch({
				json: payload,
			});
			if (!res.ok) {
				throw new Error(
					await getApiErrorMessage(res, "Gagal menyesuaikan stok SKU."),
				);
			}
			return res.json();
		},
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: adminInventoryKeys.all }),
				queryClient.invalidateQueries({ queryKey: adminCatalogKeys.all }),
			]);
		},
	});
}

export type AdminInventoryData = Awaited<
	ReturnType<
		NonNullable<ReturnType<typeof adminInventoryQueryOptions>["queryFn"]>
	>
>;
export type AdminInventoryRow = AdminInventoryData["items"][number];
export type AdminInventorySummary = AdminInventoryData["summary"];

export type StockMovementsData = Awaited<
	ReturnType<
		NonNullable<ReturnType<typeof stockMovementsQueryOptions>["queryFn"]>
	>
>;
export type StockMovementRow = StockMovementsData["items"][number];
