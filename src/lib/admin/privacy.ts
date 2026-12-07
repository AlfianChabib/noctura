import type { SortingState } from "@tanstack/react-table";
import type {
	AdminDsrRequestTypeFilter,
	AdminDsrSlaFilter,
	AdminDsrSortOption,
	AdminDsrStatusTab,
	DsrRequestType,
	DsrStatus,
} from "@/shared/schemas/privacy";

export const ADMIN_DSR_STATUS_TAB_LABELS: Record<AdminDsrStatusTab, string> = {
	active: "Antrean Aktif",
	all: "Semua Tiket",
	submitted: "Diajukan",
	verifying: "Verifikasi",
	in_progress: "Diproses DPO",
	completed: "Selesai",
	rejected: "Ditolak",
};

export const ADMIN_DSR_SLA_FILTER_LABELS: Record<AdminDsrSlaFilter, string> = {
	all: "Semua Kondisi SLA",
	healthy: "Aman (> 24 Jam)",
	warning_24h: "Urgent (≤ 24 Jam)",
	breached: "SLA Terlewati",
};

export const ADMIN_DSR_REQUEST_TYPE_SHORT_LABELS: Record<
	DsrRequestType,
	string
> = {
	access: "Access",
	rectification: "Rectification",
	erasure: "Erasure",
	withdraw_consent: "Withdraw Consent",
	restriction: "Restriction",
	portability: "Portability",
};

export const ADMIN_DSR_REQUEST_TYPE_FILTER_LABELS: Record<
	AdminDsrRequestTypeFilter,
	string
> = {
	all: "Semua Tipe Permintaan",
	access: "Akses Data (access)",
	rectification: "Koreksi Data (rectification)",
	erasure: "Penghapusan (erasure)",
	portability: "Portabilitas (portability)",
	withdraw_consent: "Cabut Consent (withdraw_consent)",
	restriction: "Pembatasan (restriction)",
};

export const ADMIN_DSR_STATUS_META: Record<
	DsrStatus,
	{
		label: string;
		variant: "info" | "warning" | "success" | "danger" | "secondary";
	}
> = {
	submitted: { label: "Diajukan", variant: "warning" },
	verifying: { label: "Verifikasi", variant: "info" },
	in_progress: { label: "Diproses DPO", variant: "info" },
	completed: { label: "Selesai", variant: "success" },
	rejected: { label: "Ditolak", variant: "danger" },
};

export function sortToPrivacyTableSorting(
	sort: AdminDsrSortOption,
): SortingState {
	switch (sort) {
		case "deadline_desc":
			return [{ id: "deadlineAt", desc: true }];
		case "created_desc":
			return [{ id: "createdAt", desc: true }];
		case "created_asc":
			return [{ id: "createdAt", desc: false }];
		default:
			return [{ id: "deadlineAt", desc: false }];
	}
}

export function privacyTableSortingToApiSort(
	sorting: SortingState,
): AdminDsrSortOption {
	const first = sorting[0];
	if (!first) return "deadline_asc";
	if (first.id === "createdAt") {
		return first.desc ? "created_desc" : "created_asc";
	}
	return first.desc ? "deadline_desc" : "deadline_asc";
}
