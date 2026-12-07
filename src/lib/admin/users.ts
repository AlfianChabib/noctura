import type { SortingState } from "@tanstack/react-table";
import type {
	AdminAuditAction,
	AdminUserBanFilter,
	AdminUserEmailFilter,
	AdminUserRoleFilter,
	AdminUserSortOption,
} from "@/shared/schemas/admin-users";

export const ROLE_FILTER_LABELS: Record<AdminUserRoleFilter, string> = {
	all: "Semua Role",
	customer: "Customer",
	warehouse_staff: "Warehouse Staff",
	cs_staff: "CS Staff",
	merchandiser: "Merchandiser",
	admin: "Super Admin",
};

export const EMAIL_FILTER_LABELS: Record<AdminUserEmailFilter, string> = {
	all: "Semua Verifikasi",
	verified: "Terverifikasi",
	unverified: "Belum Terverifikasi",
};

export const BAN_FILTER_LABELS: Record<AdminUserBanFilter, string> = {
	all: "Semua Status Akun",
	active: "Aktif",
	banned: "Dibekukan (Banned)",
	anonymized: "Dianonimkan (UU PDP)",
};

export const ROLE_BADGE_VARIANTS: Record<
	string,
	"default" | "info" | "warning" | "success" | "secondary" | "outline"
> = {
	admin: "default",
	merchandiser: "info",
	warehouse_staff: "warning",
	cs_staff: "success",
	customer: "secondary",
};

export const AUDIT_ACTION_LABELS: Record<AdminAuditAction, string> = {
	set_role: "Ubah Role RBAC",
	ban_user: "Bekukan Akun (Ban)",
	unban_user: "Cabut Ban (Unban)",
	impersonate_start: "Mulai Impersonasi",
	impersonate_stop: "Akhiri Impersonasi",
};

export function sortToUsersTableSorting(
	sort: AdminUserSortOption,
): SortingState {
	switch (sort) {
		case "created_asc":
			return [{ id: "createdAt", desc: false }];
		case "name_asc":
			return [{ id: "name", desc: false }];
		case "name_desc":
			return [{ id: "name", desc: true }];
		case "orders_desc":
			return [{ id: "orderCount", desc: true }];
		case "role_asc":
			return [{ id: "role", desc: false }];
		default:
			return [{ id: "createdAt", desc: true }];
	}
}

export function usersTableSortingToApiSort(
	sorting: SortingState,
): AdminUserSortOption {
	const first = sorting[0];
	if (!first) return "created_desc";
	if (first.id === "name") return first.desc ? "name_desc" : "name_asc";
	if (first.id === "orderCount") return "orders_desc";
	if (first.id === "role") return "role_asc";
	return first.desc ? "created_desc" : "created_asc";
}
