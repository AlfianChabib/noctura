import type {
	RawWaybillData,
	RawWaybillManifestItem,
} from "@/server/types/tracking";
import type { OrderStatus } from "@/shared/schemas/orders";
import {
	type ShipmentStatus,
	TRACKING_CACHE_TTL_MS,
	type TrackingManifestItem,
	type TrackingManifestSnapshot,
	type TrackingSummary,
	trackingManifestSnapshotSchema,
} from "@/shared/schemas/tracking";

const DELIVERABLE_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
	"paid",
	"packing",
	"shipped",
]);

const COURIER_DISPLAY_NAMES: Record<string, string> = {
	jne: "JNE",
	jnt: "J&T Express",
	sicepat: "SiCepat Ekspres",
	lion: "Lion Parcel",
	pos: "Pos Indonesia",
	tiki: "TIKI",
	ide: "IDExpress",
	idexpress: "IDExpress",
	sentral: "Sentral Cargo",
	rex: "REX Kiriman Express",
	anteraja: "AnterAja",
	ninja: "Ninja Xpress",
};

function cleanOptionalText(value: unknown): string | null {
	if (typeof value !== "string") {
		if (typeof value === "number" && Number.isFinite(value)) {
			return String(value);
		}
		return null;
	}
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : null;
}

export function resolveCourierDisplayName(
	courierCode: string,
	snapshotCourierName?: string | null,
): string {
	const cleanedSnapshot = snapshotCourierName?.trim();
	if (cleanedSnapshot) {
		return cleanedSnapshot;
	}
	const normalized = courierCode.trim().toLowerCase();
	return (
		COURIER_DISPLAY_NAMES[normalized] ??
		(normalized ? normalized.toUpperCase() : "Kurir")
	);
}

/**
 * Parses a manifest date + time into epoch milliseconds for consistent descending sorting.
 * Supports `YYYY-MM-DD` and `DD-MM-YYYY` / `DD/MM/YYYY` with `HH:MM(:SS)?`.
 */
function parseManifestSortableMs(
	dateStr: string,
	timeStr: string,
): number | null {
	const trimmedDate = dateStr.trim();
	if (!trimmedDate) return null;

	let year: number;
	let month: number;
	let day: number;

	const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(trimmedDate);
	const dmyMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(trimmedDate);

	if (isoMatch) {
		year = Number(isoMatch[1]);
		month = Number(isoMatch[2]);
		day = Number(isoMatch[3]);
	} else if (dmyMatch) {
		day = Number(dmyMatch[1]);
		month = Number(dmyMatch[2]);
		year = Number(dmyMatch[3]);
	} else {
		return null;
	}

	const timeMatch = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(timeStr.trim());
	const hour = timeMatch ? Number(timeMatch[1]) : 0;
	const minute = timeMatch ? Number(timeMatch[2]) : 0;
	const second = timeMatch?.[3] ? Number(timeMatch[3]) : 0;

	const utcMs = Date.UTC(year, month - 1, day, hour - 7, minute, second);
	return Number.isFinite(utcMs) ? utcMs : null;
}

function normalizeManifestItem(
	raw: RawWaybillManifestItem,
): TrackingManifestItem | null {
	const description = cleanOptionalText(
		raw.manifest_description ?? raw.description,
	);
	if (!description) {
		return null;
	}

	return {
		code: cleanOptionalText(raw.manifest_code ?? raw.code),
		description,
		date: cleanOptionalText(raw.manifest_date ?? raw.date) ?? "",
		time: cleanOptionalText(raw.manifest_time ?? raw.time) ?? "",
		cityName: cleanOptionalText(raw.city_name ?? raw.location) ?? "",
	};
}

function isDeliveredStatusString(value: string | null | undefined): boolean {
	if (!value) return false;
	const upper = value.trim().toUpperCase();
	return upper === "DELIVERED" || upper === "TERKIRIM" || upper === "POD";
}

function isDeliveredManifestDescription(description: string): boolean {
	const normalized = description.trim();
	if (!normalized) return false;
	if (
		/\b(not|un|belum|gagal)\s+(delivered|terkirim|diterima)\b/i.test(normalized)
	) {
		return false;
	}
	return (
		/\bdelivered\b/i.test(normalized) ||
		/\bterkirim\b/i.test(normalized) ||
		/\bsudah\s+diterima\b/i.test(normalized)
	);
}

/**
 * Normalizes RajaOngkir Komerce V2 `POST /track/waybill` `data` payload into a canonical manifest snapshot.
 */
export function normalizeRajaOngkirWaybillResponse(
	raw: RawWaybillData | null | undefined,
	fallback: {
		courierCode: string;
		courierService: string;
		awbNumber: string;
	},
): TrackingManifestSnapshot {
	const summary = raw?.summary ?? null;
	const deliveryStatus = raw?.delivery_status ?? null;
	const rawManifest = Array.isArray(raw?.manifest)
		? raw.manifest
		: Array.isArray(raw?.history)
			? raw.history
			: [];

	const normalizedItems = rawManifest
		.map(normalizeManifestItem)
		.filter((item): item is TrackingManifestItem => item !== null)
		.map((item, index) => ({
			item,
			index,
			sortableMs: parseManifestSortableMs(item.date, item.time),
		}))
		.sort((a, b) => {
			if (a.sortableMs !== null && b.sortableMs !== null) {
				if (b.sortableMs !== a.sortableMs) {
					return b.sortableMs - a.sortableMs;
				}
			}
			return b.index - a.index;
		})
		.map((entry) => entry.item);

	const deliveryStatusText = cleanOptionalText(deliveryStatus?.status);
	const summaryStatusText = cleanOptionalText(summary?.status);
	const summaryStatus = deliveryStatusText ?? summaryStatusText;

	const delivered =
		raw?.delivered === true ||
		isDeliveredStatusString(deliveryStatusText) ||
		isDeliveredStatusString(summaryStatusText) ||
		normalizedItems.some((item) =>
			isDeliveredManifestDescription(item.description),
		);

	return {
		delivered,
		summaryStatus,
		courierName: cleanOptionalText(summary?.courier_name),
		waybillNumber:
			cleanOptionalText(summary?.waybill_number ?? summary?.awb) ??
			fallback.awbNumber,
		serviceCode:
			cleanOptionalText(summary?.service_code ?? summary?.service) ??
			fallback.courierService,
		origin: cleanOptionalText(summary?.origin),
		destination: cleanOptionalText(summary?.destination),
		shipperName: cleanOptionalText(summary?.shipper_name ?? summary?.shipper),
		receiverName: cleanOptionalText(
			summary?.receiver_name ?? summary?.receiver,
		),
		podReceiver: cleanOptionalText(deliveryStatus?.pod_receiver),
		podDate: cleanOptionalText(deliveryStatus?.pod_date),
		podTime: cleanOptionalText(deliveryStatus?.pod_time),
		manifest: normalizedItems,
	};
}

/**
 * Resolves the target shipment status from a normalized tracking snapshot without ever downgrading `delivered`.
 */
export function resolveShipmentStatusFromManifest(
	snapshot: TrackingManifestSnapshot,
	currentStatus: ShipmentStatus,
): ShipmentStatus {
	if (currentStatus === "delivered" || snapshot.delivered) {
		return "delivered";
	}

	const summaryUpper = snapshot.summaryStatus?.trim().toUpperCase() ?? "";
	const latestDescription = snapshot.manifest[0]?.description ?? "";
	const combinedText = `${summaryUpper} ${latestDescription}`;

	if (
		summaryUpper === "RETURNED" ||
		summaryUpper === "RETURNED TO SENDER" ||
		summaryUpper === "RTS" ||
		/\breturn(?:ed)?\s+to\s+sender\b/i.test(combinedText) ||
		/\bdikembalikan\s+ke\s+pengirim\b/i.test(combinedText)
	) {
		return "returned_to_sender";
	}

	if (
		/\bwith\s+delivery\s+courier\b/i.test(combinedText) ||
		/\bout\s+for\s+delivery\b/i.test(combinedText) ||
		/\bsedang\s+diantar\b/i.test(combinedText) ||
		/\bdalam\s+pengantaran\b/i.test(combinedText)
	) {
		return "out_for_delivery";
	}

	if (
		snapshot.manifest.length > 0 ||
		summaryUpper === "ON PROCESS" ||
		summaryUpper === "ON TRANSIT" ||
		summaryUpper === "IN TRANSIT" ||
		summaryUpper === "MANIFESTED"
	) {
		if (currentStatus === "preparing" || currentStatus === "ready_to_ship") {
			return "in_transit";
		}
	}

	return currentStatus;
}

export function resolveDeliveredTimestamp(
	snapshot: TrackingManifestSnapshot,
	existingDeliveredAt: Date | null,
	fallbackNow: Date,
): Date {
	if (existingDeliveredAt) {
		return existingDeliveredAt;
	}

	if (snapshot.podDate) {
		const podMs = parseManifestSortableMs(
			snapshot.podDate,
			snapshot.podTime ?? "00:00",
		);
		if (podMs !== null) {
			return new Date(podMs);
		}
	}

	const deliveredItem = snapshot.manifest.find((item) =>
		isDeliveredManifestDescription(item.description),
	);
	if (deliveredItem) {
		const itemMs = parseManifestSortableMs(
			deliveredItem.date,
			deliveredItem.time,
		);
		if (itemMs !== null) {
			return new Date(itemMs);
		}
	}

	return fallbackNow;
}

export function canPromoteOrderToDelivered(
	direction: string,
	orderStatus: OrderStatus,
	nextShipmentStatus: ShipmentStatus,
): boolean {
	return (
		direction === "outbound" &&
		nextShipmentStatus === "delivered" &&
		DELIVERABLE_ORDER_STATUSES.has(orderStatus)
	);
}

export function isTrackingCacheFresh(
	lastTrackedAt: Date | null,
	referenceTime: Date,
	ttlMs: number = TRACKING_CACHE_TTL_MS,
): boolean {
	if (!lastTrackedAt) return false;
	const elapsedMs = referenceTime.getTime() - lastTrackedAt.getTime();
	return elapsedMs >= 0 && elapsedMs < ttlMs;
}

export function parseCachedTrackingManifest(
	raw: unknown,
): TrackingManifestSnapshot | null {
	if (!raw) return null;
	const parsed = trackingManifestSnapshotSchema.safeParse(raw);
	return parsed.success ? parsed.data : null;
}

export function toTrackingSummary(
	snapshot: TrackingManifestSnapshot | null,
): TrackingSummary | null {
	if (!snapshot) return null;
	return {
		delivered: snapshot.delivered,
		summaryStatus: snapshot.summaryStatus,
		courierName: snapshot.courierName,
		origin: snapshot.origin,
		destination: snapshot.destination,
		shipperName: snapshot.shipperName,
		receiverName: snapshot.receiverName,
		podReceiver: snapshot.podReceiver,
		podDate: snapshot.podDate,
		podTime: snapshot.podTime,
	};
}
