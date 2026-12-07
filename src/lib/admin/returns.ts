import type { SortingState } from "@tanstack/react-table";
import type {
	AdminReturnsSortOption,
	AdminReturnsTab,
} from "@/shared/schemas/returns";

export const ADMIN_RETURNS_TAB_LABELS: Record<AdminReturnsTab, string> = {
	all: "Semua",
	requested: "Menunggu Review CS",
	approved: "Disetujui (Menunggu Paket)",
	item_shipped_back: "Paket Tiba di Gudang",
	qc_passed: "QC Lolos",
	qc_failed: "QC Ditolak",
	completed: "Selesai",
};

export function sortToReturnsTableSorting(
	sort: AdminReturnsSortOption,
): SortingState {
	switch (sort) {
		case "created_asc":
			return [{ id: "createdAt", desc: false }];
		case "updated_desc":
			return [{ id: "updatedAt", desc: true }];
		default:
			return [{ id: "createdAt", desc: true }];
	}
}

export function returnsTableSortingToApiSort(
	sorting: SortingState,
): AdminReturnsSortOption {
	const first = sorting[0];
	if (!first) return "created_desc";
	if (first.id === "updatedAt") return "updated_desc";
	return first.desc ? "created_desc" : "created_asc";
}
