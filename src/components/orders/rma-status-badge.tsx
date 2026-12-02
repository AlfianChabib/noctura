import { Badge, type BadgeProps } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type {
	RmaReasonCode,
	RmaRequestType,
	RmaStatus,
} from "@/shared/schemas/returns";

export interface RmaStatusMeta {
	status: string;
	label: string;
	badgeVariant: NonNullable<BadgeProps["variant"]>;
	description: string;
}

const RMA_STATUS_META: Record<RmaStatus, RmaStatusMeta> = {
	requested: {
		status: "requested",
		label: "Menunggu Review CS",
		badgeVariant: "warning",
		description:
			"Pengajuan retur sedang ditinjau oleh tim Customer Service Noctura.",
	},
	approved: {
		status: "approved",
		label: "Disetujui — Kirim Balik",
		badgeVariant: "info",
		description:
			"Pengajuan disetujui (stok ukuran pengganti telah diamankan jika tukar ukuran). Silakan kirim paket retur dan input nomor resinya.",
	},
	rejected: {
		status: "rejected",
		label: "Ditolak",
		badgeVariant: "danger",
		description:
			"Pengajuan belum memenuhi ketentuan retur. Periksa catatan peninjauan CS.",
	},
	item_shipped_back: {
		status: "item_shipped_back",
		label: "Dikirim ke Gudang",
		badgeVariant: "info",
		description:
			"Paket retur sedang dalam perjalanan menuju gudang Noctura untuk pemeriksaan QC.",
	},
	qc_passed: {
		status: "qc_passed",
		label: "Lolos QC Gudang",
		badgeVariant: "success",
		description:
			"Pakaian retur lolos inspeksi QC gudang dan diteruskan ke tahap penyelesaian.",
	},
	qc_failed: {
		status: "qc_failed",
		label: "Gagal QC Gudang",
		badgeVariant: "danger",
		description:
			"Barang retur tidak lolos inspeksi QC. Reservasi pengganti dilepas dan barang lama dikirim kembali.",
	},
	exchange_shipped: {
		status: "exchange_shipped",
		label: "Pengganti Dikirim",
		badgeVariant: "success",
		description:
			"Ukuran pengganti telah diproses dan siap/sedang dikirim ke alamat Anda.",
	},
	refunded: {
		status: "refunded",
		label: "Dana Dikembalikan",
		badgeVariant: "success",
		description: "Pengembalian dana telah diproses ke kanal pembayaran Anda.",
	},
	completed: {
		status: "completed",
		label: "Selesai",
		badgeVariant: "success",
		description: "Proses retur atau penukaran ukuran telah selesai sepenuhnya.",
	},
};

const RMA_REQUEST_TYPE_LABELS: Record<RmaRequestType, string> = {
	size_exchange: "Tukar Ukuran (Size Exchange)",
	refund: "Pengembalian Dana (Refund)",
};

const RMA_REASON_CODE_LABELS: Record<RmaReasonCode, string> = {
	size_too_small: "Ukuran Kekecilan",
	size_too_large: "Ukuran Kebesaran",
	defect: "Cacat Produksi / Jahitan",
	wrong_item: "Barang / Varian Tidak Sesuai",
	other: "Alasan Lainnya",
};

export function getRmaStatusMeta(status: string): RmaStatusMeta {
	if (status in RMA_STATUS_META) {
		return RMA_STATUS_META[status as RmaStatus];
	}
	return {
		status,
		label: status.replace(/_/g, " "),
		badgeVariant: "outline",
		description: "Pantau pembaruan tiket retur secara berkala.",
	};
}

export function getRmaRequestTypeLabel(requestType: string): string {
	if (requestType in RMA_REQUEST_TYPE_LABELS) {
		return RMA_REQUEST_TYPE_LABELS[requestType as RmaRequestType];
	}
	return requestType;
}

export function getRmaReasonCodeLabel(reasonCode: string): string {
	if (reasonCode in RMA_REASON_CODE_LABELS) {
		return RMA_REASON_CODE_LABELS[reasonCode as RmaReasonCode];
	}
	return reasonCode;
}

export interface RmaStatusBadgeProps {
	status: string;
	showDescription?: boolean;
	className?: string;
}

export function RmaStatusBadge({
	status,
	showDescription = false,
	className,
}: RmaStatusBadgeProps) {
	const meta = getRmaStatusMeta(status);

	if (!showDescription) {
		return (
			<Badge variant={meta.badgeVariant} className={className}>
				{meta.label}
			</Badge>
		);
	}

	return (
		<div className={cn("space-y-1.5", className)}>
			<Badge variant={meta.badgeVariant}>{meta.label}</Badge>
			<p className="text-xs leading-relaxed text-muted-foreground">
				{meta.description}
			</p>
		</div>
	);
}
