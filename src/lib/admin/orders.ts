import type { SortingState } from "@tanstack/react-table";
import type {
	AdminOrderSortOption,
	AdminOrderStatusTab,
} from "@/shared/schemas/orders";

export const ADMIN_ORDER_TAB_LABELS: Record<AdminOrderStatusTab, string> = {
	all: "Semua",
	paid: "Perlu Dikemas (Paid)",
	packing: "Sedang Dikemas (Packing)",
	shipped: "Dalam Pengiriman (Shipped)",
	completed: "Selesai",
	cancelled: "Dibatalkan",
};

export function sortToOrderTableSorting(
	sort: AdminOrderSortOption,
): SortingState {
	switch (sort) {
		case "created_asc":
			return [{ id: "createdAt", desc: false }];
		case "paid_desc":
			return [{ id: "paidAt", desc: true }];
		case "paid_asc":
			return [{ id: "paidAt", desc: false }];
		case "grand_total_desc":
			return [{ id: "grandTotalIdr", desc: true }];
		case "grand_total_asc":
			return [{ id: "grandTotalIdr", desc: false }];
		case "order_number_asc":
			return [{ id: "orderNumber", desc: false }];
		case "order_number_desc":
			return [{ id: "orderNumber", desc: true }];
		default:
			return [{ id: "createdAt", desc: true }];
	}
}

export function orderTableSortingToApiSort(
	sorting: SortingState,
): AdminOrderSortOption {
	const first = sorting[0];
	if (!first) return "created_desc";
	if (first.id === "orderNumber") {
		return first.desc ? "order_number_desc" : "order_number_asc";
	}
	if (first.id === "paidAt") {
		return first.desc ? "paid_desc" : "paid_asc";
	}
	if (first.id === "grandTotalIdr") {
		return first.desc ? "grand_total_desc" : "grand_total_asc";
	}
	return first.desc ? "created_desc" : "created_asc";
}
