import { ID_MANIFEST_DATE_FORMATTER } from "@/lib/format";
import type { OrderBadgeVariant } from "@/lib/orders/status";
import type { ShipmentStatus } from "@/shared/schemas/tracking";

export interface ShipmentStatusMeta {
	status: string;
	label: string;
	badgeVariant: OrderBadgeVariant;
}

const SHIPMENT_STATUS_META: Record<ShipmentStatus, ShipmentStatusMeta> = {
	preparing: {
		status: "preparing",
		label: "Disiapkan Gudang",
		badgeVariant: "packing",
	},
	ready_to_ship: {
		status: "ready_to_ship",
		label: "Siap Dikirim",
		badgeVariant: "packing",
	},
	in_transit: {
		status: "in_transit",
		label: "Dalam Pengiriman",
		badgeVariant: "shipped",
	},
	out_for_delivery: {
		status: "out_for_delivery",
		label: "Diantar Kurir",
		badgeVariant: "shipped",
	},
	delivered: {
		status: "delivered",
		label: "Terkirim",
		badgeVariant: "delivered",
	},
	returned_to_sender: {
		status: "returned_to_sender",
		label: "Dikembalikan ke Pengirim",
		badgeVariant: "returned",
	},
};

export function getShipmentStatusMeta(status: string): ShipmentStatusMeta {
	if (status in SHIPMENT_STATUS_META) {
		return SHIPMENT_STATUS_META[status as ShipmentStatus];
	}
	return {
		status,
		label: status.replace(/_/g, " "),
		badgeVariant: "outline",
	};
}

export function formatManifestTimestamp(date: string, time: string): string {
	const trimmedDate = date.trim();
	const trimmedTime = time.trim();
	let formattedDate = trimmedDate;

	const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmedDate);
	if (isoMatch) {
		const year = Number(isoMatch[1]);
		const month = Number(isoMatch[2]) - 1;
		const day = Number(isoMatch[3]);
		const parsed = new Date(Date.UTC(year, month, day));
		if (!Number.isNaN(parsed.getTime())) {
			formattedDate = ID_MANIFEST_DATE_FORMATTER.format(parsed);
		}
	}

	if (formattedDate && trimmedTime) {
		return `${formattedDate} · ${trimmedTime} WIB`;
	}
	return formattedDate || trimmedTime || "—";
}
