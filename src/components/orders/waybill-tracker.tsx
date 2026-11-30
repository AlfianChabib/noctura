import {
	AlertCircle,
	Check,
	CheckCircle2,
	Clock,
	Copy,
	ExternalLink,
	Loader2,
	MapPin,
	Package,
	RefreshCw,
	Truck,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useOrderTrackingQuery } from "@/lib/queries/orders";
import { cn } from "@/lib/utils";
import type { CheckoutOrderResponse } from "@/shared/schemas/checkout";
import {
	type OrderTrackingResponse,
	resolveNonTrackingCourierPortal,
	type ShipmentStatus,
	type TrackingManifestItem,
} from "@/shared/schemas/tracking";

const TRACKED_AT_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	dateStyle: "medium",
	timeStyle: "short",
});

const MANIFEST_DATE_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	day: "2-digit",
	month: "short",
	year: "numeric",
});

export interface ShipmentStatusMeta {
	status: string;
	label: string;
	badgeVariant: NonNullable<BadgeProps["variant"]>;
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
			formattedDate = MANIFEST_DATE_FORMATTER.format(parsed);
		}
	}

	if (formattedDate && trimmedTime) {
		return `${formattedDate} · ${trimmedTime} WIB`;
	}
	return formattedDate || trimmedTime || "—";
}

function formatIsoTimestamp(iso: string | null | undefined): string | null {
	if (!iso) return null;
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return null;
	return TRACKED_AT_FORMATTER.format(parsed);
}

export interface WaybillTrackerProps {
	order: CheckoutOrderResponse;
	onDeliveredDetected?: () => void;
}

export function WaybillTracker({
	order,
	onDeliveredDetected,
}: WaybillTrackerProps) {
	const hasAwb = Boolean(order.shipment.awbNumber?.trim());
	const isPreShipmentOrder =
		order.orderStatus === "pending_payment" ||
		order.orderStatus === "cancelled";
	const shouldQueryTracking = hasAwb || order.orderStatus === "returned";

	const trackingQuery = useOrderTrackingQuery(order.id, shouldQueryTracking);
	const [copiedAwb, setCopiedAwb] = useState(false);
	const notifiedDeliveryRef = useRef(false);

	const trackingData = trackingQuery.data;

	useEffect(() => {
		if (
			trackingData?.shipmentStatus === "delivered" &&
			order.orderStatus !== "delivered" &&
			order.orderStatus !== "completed" &&
			order.orderStatus !== "returned" &&
			!notifiedDeliveryRef.current
		) {
			notifiedDeliveryRef.current = true;
			onDeliveredDetected?.();
		}
	}, [trackingData?.shipmentStatus, order.orderStatus, onDeliveredDetected]);

	if (isPreShipmentOrder && !hasAwb) {
		return null;
	}

	const activeAwb = trackingData?.awbNumber ?? order.shipment.awbNumber ?? null;
	const activeCourierCode =
		trackingData?.courierCode ?? order.shipment.courierCode.toLowerCase();
	const activeCourierService =
		trackingData?.courierService ?? order.shipment.courierService;
	const portalFallback = resolveNonTrackingCourierPortal(activeCourierCode);
	const activeCourierName =
		trackingData?.courierName ??
		portalFallback?.courierName ??
		activeCourierCode.toUpperCase();
	const activeShipmentStatus =
		trackingData?.shipmentStatus ?? order.shipment.shipmentStatus;
	const statusMeta = getShipmentStatusMeta(activeShipmentStatus);
	const externalTrackingUrl =
		trackingData?.externalTrackingUrl ?? portalFallback?.trackingUrl ?? null;

	const handleCopyAwb = async () => {
		if (
			!activeAwb ||
			typeof navigator === "undefined" ||
			!navigator.clipboard
		) {
			return;
		}
		try {
			await navigator.clipboard.writeText(activeAwb);
			setCopiedAwb(true);
			window.setTimeout(() => setCopiedAwb(false), 2000);
		} catch {
			setCopiedAwb(false);
		}
	};

	const lastTrackedFormatted = formatIsoTimestamp(trackingData?.lastTrackedAt);

	return (
		<section
			aria-label="Pelacakan Resi Pengiriman"
			className="border border-border bg-card print:hidden"
		>
			{/* Header */}
			<div className="flex flex-col gap-3 border-b border-border bg-muted/15 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
				<div className="space-y-1">
					<div className="flex flex-wrap items-center gap-2">
						<p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
							Pelacakan Pengiriman · Resi AWB
						</p>
						{trackingData?.direction === "exchange_outbound" && (
							<Badge variant="editorial" size="sm">
								Pengiriman Tukar Ukuran
							</Badge>
						)}
					</div>
					<div className="flex flex-wrap items-center gap-2.5">
						<Truck className="h-4 w-4 stroke-[1.5] text-foreground" />
						<h2 className="font-display text-base font-semibold text-foreground">
							{activeCourierName} · {activeCourierService}
						</h2>
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<Badge variant={statusMeta.badgeVariant}>{statusMeta.label}</Badge>
					{trackingData?.trackingMode === "rajaongkir_api" && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={trackingQuery.isFetching}
							onClick={() => void trackingQuery.refetch()}
							className="rounded-none text-xs uppercase tracking-wider"
						>
							{trackingQuery.isFetching ? (
								<Loader2 className="h-3.5 w-3.5 animate-spin" />
							) : (
								<RefreshCw className="h-3.5 w-3.5 stroke-[1.5]" />
							)}
							<span>Segarkan</span>
						</Button>
					)}
				</div>
			</div>

			{/* AWB & Tracking Body */}
			<div className="p-5 space-y-5">
				{/* AWB Strip */}
				<div className="flex flex-col gap-3 border border-border bg-muted/10 p-4 sm:flex-row sm:items-center sm:justify-between">
					<div className="space-y-1">
						<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
							Nomor Resi Pengiriman (AWB)
						</p>
						{activeAwb ? (
							<p className="font-mono text-sm font-semibold tracking-wider text-foreground">
								{activeAwb}
							</p>
						) : (
							<p className="text-xs text-muted-foreground">
								Belum diterbitkan — pesanan sedang disiapkan oleh gudang
								Noctura.
							</p>
						)}
					</div>

					<div className="flex flex-wrap items-center gap-2">
						{activeAwb && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => void handleCopyAwb()}
								className="rounded-none text-xs uppercase tracking-wider"
							>
								{copiedAwb ? (
									<Check className="h-3.5 w-3.5 text-emerald-600" />
								) : (
									<Copy className="h-3.5 w-3.5 stroke-[1.5]" />
								)}
								<span>{copiedAwb ? "Tersalin" : "Salin Resi"}</span>
							</Button>
						)}

						{externalTrackingUrl && activeAwb && (
							<Button
								asChild
								size="sm"
								className="rounded-none text-xs uppercase tracking-wider"
							>
								<a
									href={externalTrackingUrl}
									target="_blank"
									rel="noopener noreferrer"
								>
									<span>Lacak di Portal {activeCourierName}</span>
									<ExternalLink className="h-3.5 w-3.5 stroke-[1.5]" />
								</a>
							</Button>
						)}
					</div>
				</div>

				{/* State Content */}
				{!shouldQueryTracking || (!activeAwb && !trackingQuery.isLoading) ? (
					<div className="flex items-start gap-3 border border-border bg-background p-4 text-xs text-muted-foreground">
						<Package className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.5]" />
						<div className="space-y-1">
							<p className="font-medium text-foreground">
								Menunggu Penyerahan ke Ekspedisi
							</p>
							<p className="leading-relaxed">
								Tim gudang kami sedang mengemas pesanan Anda. Nomor resi AWB dan
								riwayat perjalanan paket akan tampil di sini segera setelah
								paket diserahkan ke kurir {activeCourierName}.
							</p>
						</div>
					</div>
				) : trackingQuery.isLoading ? (
					<div className="flex items-center gap-3 border border-border bg-background p-5 text-xs text-muted-foreground">
						<Loader2 className="h-4 w-4 animate-spin shrink-0" />
						<span>Mengambil manifest pelacakan terbaru dari kurir...</span>
					</div>
				) : trackingQuery.isError ? (
					<div
						role="alert"
						className="flex flex-col gap-3 border border-destructive/40 bg-destructive/5 p-4 text-xs sm:flex-row sm:items-center sm:justify-between"
					>
						<div className="flex items-start gap-2.5 text-destructive">
							<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
							<div className="space-y-1">
								<p className="font-medium">Gagal Memuat Manifest Pelacakan</p>
								<p className="text-muted-foreground">
									{trackingQuery.error instanceof Error
										? trackingQuery.error.message
										: "Layanan pelacakan kurir sedang tidak tersedia."}
								</p>
							</div>
						</div>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => void trackingQuery.refetch()}
							className="rounded-none text-xs uppercase tracking-wider self-start sm:self-auto"
						>
							<RefreshCw className="h-3.5 w-3.5 stroke-[1.5]" />
							<span>Coba Lagi</span>
						</Button>
					</div>
				) : trackingData?.trackingMode === "external_portal" ? (
					<ExternalCourierFallbackNotice
						trackingData={trackingData}
						courierName={activeCourierName}
					/>
				) : trackingData ? (
					<TrackingManifestSection
						trackingData={trackingData}
						lastTrackedFormatted={lastTrackedFormatted}
					/>
				) : null}
			</div>
		</section>
	);
}

function ExternalCourierFallbackNotice({
	trackingData,
	courierName,
}: {
	trackingData: OrderTrackingResponse;
	courierName: string;
}) {
	return (
		<div className="flex flex-col gap-4 border border-border bg-background p-4 text-xs sm:flex-row sm:items-center sm:justify-between">
			<div className="space-y-1">
				<p className="font-medium text-foreground">
					Pelacakan Melalui Portal Resmi {courierName}
				</p>
				<p className="leading-relaxed text-muted-foreground">
					Ekspedisi <span className="font-medium">{courierName}</span> belum
					menyediakan pelacakan manifest otomatis melalui API RajaOngkir V2.
					Salin nomor resi Anda di atas lalu lacak langsung pada situs resmi
					kurir.
				</p>
			</div>
			{trackingData.externalTrackingUrl && (
				<Button
					asChild
					variant="outline"
					size="sm"
					className="rounded-none text-xs uppercase tracking-wider shrink-0 self-start sm:self-auto"
				>
					<a
						href={trackingData.externalTrackingUrl}
						target="_blank"
						rel="noopener noreferrer"
					>
						<span>Buka Website Kurir</span>
						<ExternalLink className="h-3.5 w-3.5 stroke-[1.5]" />
					</a>
				</Button>
			)}
		</div>
	);
}

function TrackingManifestSection({
	trackingData,
	lastTrackedFormatted,
}: {
	trackingData: OrderTrackingResponse;
	lastTrackedFormatted: string | null;
}) {
	const summary = trackingData.summary;
	const manifest = trackingData.manifest;

	return (
		<div className="space-y-4">
			{/* Route & POD Metadata */}
			{(summary?.origin ||
				summary?.destination ||
				summary?.podReceiver ||
				lastTrackedFormatted) && (
				<div className="grid gap-3 border border-border bg-background p-4 text-xs sm:grid-cols-3">
					{(summary?.origin || summary?.destination) && (
						<div className="space-y-0.5">
							<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
								Rute Pengiriman
							</p>
							<p className="font-medium text-foreground">
								{[summary.origin, summary.destination]
									.filter(Boolean)
									.join(" → ")}
							</p>
						</div>
					)}

					{summary?.podReceiver && (
						<div className="space-y-0.5">
							<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
								Penerima Paket (POD)
							</p>
							<p className="font-medium text-emerald-700 dark:text-emerald-400">
								{summary.podReceiver}
								{summary.podDate
									? ` · ${formatManifestTimestamp(summary.podDate, summary.podTime ?? "")}`
									: ""}
							</p>
						</div>
					)}

					{lastTrackedFormatted && (
						<div className="space-y-0.5">
							<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
								Pembaruan Terakhir
							</p>
							<p className="inline-flex items-center gap-1.5 text-muted-foreground">
								<Clock className="h-3 w-3 stroke-[1.5]" />
								<span>
									{lastTrackedFormatted}
									{trackingData.cacheHit ? " (cache)" : ""}
								</span>
							</p>
						</div>
					)}
				</div>
			)}

			{/* Stepper Timeline */}
			{manifest.length === 0 ? (
				<div className="border border-border bg-background p-4 text-xs text-muted-foreground">
					Nomor resi sudah tercatat, namun kurir belum mempublikasikan riwayat
					manifest perjalanan. Silakan periksa kembali beberapa saat lagi.
				</div>
			) : (
				<div className="border border-border bg-background p-5">
					<h3 className="mb-4 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
						Riwayat Perjalanan Paket ({manifest.length} pembaruan)
					</h3>

					<ol aria-label="Riwayat manifest pengiriman" className="space-y-0">
						{manifest.map((item, index) => (
							<ManifestTimelineStep
								key={`${item.date}-${item.time}-${item.code ?? index}`}
								item={item}
								isLatest={index === 0}
								isLast={index === manifest.length - 1}
								isDelivered={trackingData.shipmentStatus === "delivered"}
							/>
						))}
					</ol>
				</div>
			)}
		</div>
	);
}

function ManifestTimelineStep({
	item,
	isLatest,
	isLast,
	isDelivered,
}: {
	item: TrackingManifestItem;
	isLatest: boolean;
	isLast: boolean;
	isDelivered: boolean;
}) {
	return (
		<li className="relative flex gap-4 pb-6 last:pb-0">
			{/* Vertical connector */}
			{!isLast && (
				<span
					aria-hidden="true"
					className="absolute left-2.25 top-5 bottom-0 w-px bg-border"
				/>
			)}

			{/* Step indicator */}
			<div className="relative z-10 mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center">
				{isLatest && isDelivered ? (
					<CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400 bg-background" />
				) : (
					<span
						className={cn(
							"h-2.5 w-2.5 border",
							isLatest
								? "border-foreground bg-foreground ring-4 ring-foreground/10"
								: "border-border bg-background",
						)}
					/>
				)}
			</div>

			{/* Content */}
			<div className="min-w-0 flex-1 space-y-1">
				<div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
					<p
						className={cn(
							"text-xs leading-relaxed",
							isLatest
								? "font-semibold text-foreground"
								: "font-normal text-muted-foreground",
						)}
					>
						{item.description}
					</p>
					<span className="font-mono text-[11px] tabular-nums text-muted-foreground shrink-0">
						{formatManifestTimestamp(item.date, item.time)}
					</span>
				</div>

				{item.cityName && (
					<p className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
						<MapPin className="h-3 w-3 shrink-0 stroke-[1.5]" />
						<span>{item.cityName}</span>
					</p>
				)}
			</div>
		</li>
	);
}
