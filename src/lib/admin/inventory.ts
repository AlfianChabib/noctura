import type { SortingState } from "@tanstack/react-table";
import type {
	InventorySortOption,
	InventoryStockStatus,
	StockMovementType,
} from "@/shared/schemas/inventory";
import {
	LOW_STOCK_THRESHOLD,
	type StockAvailabilityStatus,
} from "@/shared/utils/stock";

export const STOCK_STATUS_LABELS: Record<InventoryStockStatus, string> = {
	all: "Semua Status",
	out_of_stock: "Stok Habis (0)",
	low_stock: `Stok Menipis (< ${LOW_STOCK_THRESHOLD})`,
	in_stock: `Stok Aman (≥ ${LOW_STOCK_THRESHOLD})`,
};

export const AVAILABILITY_META: Record<
	StockAvailabilityStatus,
	{
		label: string;
		badgeVariant: "danger" | "warning" | "success";
		dotClass: string;
		textClass: string;
	}
> = {
	out_of_stock: {
		label: "Habis",
		badgeVariant: "danger",
		dotClass: "bg-red-600 dark:bg-red-400",
		textClass: "text-red-700 dark:text-red-400",
	},
	low_stock: {
		label: "Menipis",
		badgeVariant: "warning",
		dotClass: "bg-amber-500 dark:bg-amber-400",
		textClass: "text-amber-700 dark:text-amber-400",
	},
	in_stock: {
		label: "Aman",
		badgeVariant: "success",
		dotClass: "bg-emerald-600 dark:bg-emerald-400",
		textClass: "text-emerald-700 dark:text-emerald-400",
	},
};

export function sortToInventoryTableSorting(
	sort: InventorySortOption,
): SortingState {
	switch (sort) {
		case "available_desc":
			return [{ id: "availableQuantity", desc: true }];
		case "sku_asc":
			return [{ id: "sku", desc: false }];
		case "sku_desc":
			return [{ id: "sku", desc: true }];
		case "stock_asc":
			return [{ id: "stockQuantity", desc: false }];
		case "stock_desc":
			return [{ id: "stockQuantity", desc: true }];
		case "reserved_desc":
			return [{ id: "reservedQuantity", desc: true }];
		case "weight_desc":
			return [{ id: "weightGrams", desc: true }];
		case "updated_desc":
			return [{ id: "updatedAt", desc: true }];
		default:
			return [{ id: "availableQuantity", desc: false }];
	}
}

export function inventoryTableSortingToApiSort(
	sorting: SortingState,
): InventorySortOption {
	const first = sorting[0];
	if (!first) return "available_asc";
	if (first.id === "sku") {
		return first.desc ? "sku_desc" : "sku_asc";
	}
	if (first.id === "stockQuantity") {
		return first.desc ? "stock_desc" : "stock_asc";
	}
	if (first.id === "reservedQuantity") {
		return "reserved_desc";
	}
	if (first.id === "weightGrams") {
		return "weight_desc";
	}
	if (first.id === "availableQuantity") {
		return first.desc ? "available_desc" : "available_asc";
	}
	return "available_asc";
}

export const MOVEMENT_TYPE_LABELS: Record<StockMovementType, string> = {
	restock: "Restock",
	reserve: "Reserve",
	release: "Release",
	commit: "Commit",
	return_restock: "Return Restock",
	manual_adjust: "Manual Adjust",
};

export const REFERENCE_TYPE_LABELS: Record<string, string> = {
	order: "Order",
	return_request: "RMA",
	manual: "Manual",
	initial_import: "Initial Import",
	system_expiry: "System Expiry",
};

export function getMovementBadgeVariant(type: StockMovementType) {
	switch (type) {
		case "restock":
		case "return_restock":
			return "success";
		case "reserve":
			return "warning";
		case "release":
			return "info";
		case "commit":
			return "default";
		default:
			return "secondary";
	}
}
