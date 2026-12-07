import type { SortingState } from "@tanstack/react-table";
import {
	type AdminProductSortOption,
	GENDER_AUDIENCES,
	PRODUCT_STATUSES,
	type ProductStatus,
} from "@/shared/schemas/catalog";

export const PRODUCT_STATUS_OPTIONS = PRODUCT_STATUSES.map((value) => ({
	value,
	label: value.toUpperCase(),
}));

export const PRODUCT_GENDER_OPTIONS = GENDER_AUDIENCES.map((value) => ({
	value,
	label: value.toUpperCase(),
}));

export function sortToProductTableSorting(
	sort: AdminProductSortOption,
): SortingState {
	switch (sort) {
		case "price_asc":
			return [{ id: "price", desc: false }];
		case "price_desc":
			return [{ id: "price", desc: true }];
		case "stock_asc":
			return [{ id: "stock", desc: false }];
		case "stock_desc":
			return [{ id: "stock", desc: true }];
		case "newest":
			return [{ id: "updatedAt", desc: false }];
		default:
			return [{ id: "updatedAt", desc: true }];
	}
}

export function productTableSortingToApiSort(
	sorting: SortingState,
): AdminProductSortOption {
	const first = sorting[0];
	if (!first) return "updated_desc";
	if (first.id === "price") {
		return first.desc ? "price_desc" : "price_asc";
	}
	if (first.id === "stock") {
		return first.desc ? "stock_desc" : "stock_asc";
	}
	return first.desc ? "updated_desc" : "newest";
}

export function getProductStatusBadgeVariant(status: ProductStatus) {
	if (status === "published") return "success";
	if (status === "draft") return "warning";
	return "muted";
}
