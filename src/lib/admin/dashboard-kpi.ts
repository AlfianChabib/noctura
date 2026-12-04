import type { Role } from "@/lib/auth-access";
import type {
	DsrRequestType,
	DsrSlaState,
	DsrStatus,
} from "@/shared/schemas/privacy";
import { LOW_STOCK_THRESHOLD } from "@/shared/utils/stock";

export type KpiTone = "neutral" | "info" | "warning" | "danger";

export interface DashboardKpiAccess {
	canReadOrders: boolean;
	canReadInventory: boolean;
	canReadReturns: boolean;
	canMonitorDsr: boolean;
	canReadPublishedProducts: boolean;
}

/**
 * Resolves which admin read endpoints the active role may query without hitting HTTP 403.
 * Matches `requireRole` middleware across admin-orders, inventory, returns, privacy, and catalog routes.
 */
export function getDashboardKpiAccess(role: Role): DashboardKpiAccess {
	const isStaff = role !== "customer";
	return {
		canReadOrders: isStaff,
		canReadInventory: isStaff,
		canReadReturns:
			role === "admin" || role === "cs_staff" || role === "warehouse_staff",
		canMonitorDsr: role === "admin" || role === "cs_staff",
		canReadPublishedProducts: role === "merchandiser",
	};
}

export function getReturnsTargetTab(
	role: Role,
): "item_shipped_back" | "requested" {
	return role === "warehouse_staff" ? "item_shipped_back" : "requested";
}

export function getInventoryKpiTone(
	outOfStockCount: number,
	lowStockCount: number,
): KpiTone {
	if (outOfStockCount > 0) return "danger";
	if (lowStockCount > 0) return "warning";
	return "neutral";
}

export function getDsrKpiTone(
	warning24hCount: number,
	breachedCount: number,
): KpiTone {
	if (breachedCount > 0) return "danger";
	if (warning24hCount > 0) return "warning";
	return "neutral";
}

export function formatOrdersProcessingSubtitle(
	paid: number,
	packing: number,
): string {
	return `${paid} perlu dikemas · ${packing} sedang dikemas`;
}

export function formatInventoryKpiSubtitle(
	outOfStockCount: number,
	lowStockCount: number,
): string {
	return `${outOfStockCount} habis · ${lowStockCount} menipis < ${LOW_STOCK_THRESHOLD} unit`;
}

export function formatReturnsKpiSubtitle(
	requested: number,
	itemShippedBack: number,
): string {
	return `${requested} menunggu review CS · ${itemShippedBack} siap QC gudang`;
}

export function formatDsrKpiSubtitle(summary: {
	totalActive: number;
	healthyCount: number;
	warning24hCount: number;
	breachedCount: number;
}): string {
	if (summary.breachedCount > 0 || summary.warning24hCount > 0) {
		return `${summary.warning24hCount} urgent H-24j · ${summary.breachedCount} SLA terlewati`;
	}
	if (summary.totalActive === 0) {
		return "Tidak ada tiket DSR aktif";
	}
	return `${summary.healthyCount} tiket aman (> 24 jam)`;
}

export function selectPriorityStockAlerts<
	T extends { availableQuantity: number },
>(items: readonly T[], limit = 5): T[] {
	return items
		.filter((item) => item.availableQuantity < LOW_STOCK_THRESHOLD)
		.slice(0, limit);
}

export function formatDsrRemainingLabel(
	remainingHours: number,
	slaState: DsrSlaState,
): string {
	if (slaState === "breached" || remainingHours <= 0) {
		const overdueHours = Math.abs(remainingHours);
		return overdueHours > 0 ? `Lewat ${overdueHours} jam` : "SLA Terlewati";
	}
	return `Sisa ${remainingHours} jam`;
}

const DSR_REQUEST_TYPE_LABELS: Record<DsrRequestType, string> = {
	access: "Akses Data",
	rectification: "Koreksi Data",
	erasure: "Penghapusan Data",
	withdraw_consent: "Cabut Persetujuan",
	restriction: "Pembatasan Data",
	portability: "Portabilitas Data",
};

const DSR_STATUS_LABELS: Record<DsrStatus, string> = {
	submitted: "Diajukan",
	verifying: "Verifikasi",
	in_progress: "Diproses DPO",
	completed: "Selesai",
	rejected: "Ditolak",
};

export function formatDsrRequestTypeLabel(requestType: string): string {
	if (requestType in DSR_REQUEST_TYPE_LABELS) {
		return DSR_REQUEST_TYPE_LABELS[requestType as DsrRequestType];
	}
	return requestType.replace(/_/g, " ");
}

export function formatDsrStatusLabel(status: string): string {
	if (status in DSR_STATUS_LABELS) {
		return DSR_STATUS_LABELS[status as DsrStatus];
	}
	return status.replace(/_/g, " ");
}
