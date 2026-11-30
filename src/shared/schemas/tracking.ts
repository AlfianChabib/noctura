import { z } from "zod";
import { ORDER_STATUSES } from "./orders";

export const TRACKING_CACHE_TTL_MS = 30 * 60 * 1000;

export const SHIPMENT_DIRECTIONS = ["outbound", "exchange_outbound"] as const;
export type ShipmentDirection = (typeof SHIPMENT_DIRECTIONS)[number];

export const SHIPMENT_STATUSES = [
	"preparing",
	"ready_to_ship",
	"in_transit",
	"out_for_delivery",
	"delivered",
	"returned_to_sender",
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const TRACKING_MODES = [
	"awaiting_awb",
	"external_portal",
	"rajaongkir_api",
] as const;
export type TrackingMode = (typeof TRACKING_MODES)[number];

export const COURIERS_REQUIRING_LAST_PHONE = ["jne"] as const;

export interface NonTrackingCourierPortal {
	courierCode: string;
	courierName: string;
	trackingUrl: string;
}

export const NON_TRACKING_COURIER_PORTALS: Record<
	string,
	NonTrackingCourierPortal
> = {
	sicepat: {
		courierCode: "sicepat",
		courierName: "SiCepat Ekspres",
		trackingUrl: "https://www.sicepat.com/checkAwb",
	},
	ide: {
		courierCode: "ide",
		courierName: "IDExpress",
		trackingUrl: "https://www.idexpress.com",
	},
	idexpress: {
		courierCode: "ide",
		courierName: "IDExpress",
		trackingUrl: "https://www.idexpress.com",
	},
	sentral: {
		courierCode: "sentral",
		courierName: "Sentral Cargo",
		trackingUrl: "https://sentralcargo.co.id",
	},
	rex: {
		courierCode: "rex",
		courierName: "REX Kiriman Express",
		trackingUrl: "https://rex.co.id",
	},
};

export function normalizeCourierCode(courierCode: string): string {
	return courierCode.trim().toLowerCase();
}

export function resolveNonTrackingCourierPortal(
	courierCode: string,
): NonTrackingCourierPortal | null {
	const normalized = normalizeCourierCode(courierCode);
	return NON_TRACKING_COURIER_PORTALS[normalized] ?? null;
}

export function requiresRecipientLastPhone(courierCode: string): boolean {
	return (COURIERS_REQUIRING_LAST_PHONE as readonly string[]).includes(
		normalizeCourierCode(courierCode),
	);
}

/**
 * Extracts the trailing 5 digits from a recipient phone number for courier AWB verification (e.g. JNE).
 */
export function extractLastFivePhoneDigits(
	phone: string | null | undefined,
): string | null {
	if (!phone) return null;
	const digits = phone.replace(/\D/g, "");
	if (digits.length < 5) {
		return null;
	}
	return digits.slice(-5);
}

export const trackingManifestItemSchema = z.object({
	code: z.string().nullable(),
	description: z.string(),
	date: z.string(),
	time: z.string(),
	cityName: z.string(),
});

export type TrackingManifestItem = z.infer<typeof trackingManifestItemSchema>;

export const trackingManifestSnapshotSchema = z.object({
	delivered: z.boolean(),
	summaryStatus: z.string().nullable(),
	courierName: z.string().nullable(),
	waybillNumber: z.string().nullable(),
	serviceCode: z.string().nullable(),
	origin: z.string().nullable(),
	destination: z.string().nullable(),
	shipperName: z.string().nullable(),
	receiverName: z.string().nullable(),
	podReceiver: z.string().nullable(),
	podDate: z.string().nullable(),
	podTime: z.string().nullable(),
	manifest: z.array(trackingManifestItemSchema),
});

export type TrackingManifestSnapshot = z.infer<
	typeof trackingManifestSnapshotSchema
>;

export const trackingSummarySchema = z.object({
	delivered: z.boolean(),
	summaryStatus: z.string().nullable(),
	courierName: z.string().nullable(),
	origin: z.string().nullable(),
	destination: z.string().nullable(),
	shipperName: z.string().nullable(),
	receiverName: z.string().nullable(),
	podReceiver: z.string().nullable(),
	podDate: z.string().nullable(),
	podTime: z.string().nullable(),
});

export type TrackingSummary = z.infer<typeof trackingSummarySchema>;

export const orderTrackingResponseSchema = z.object({
	orderId: z.uuid(),
	orderNumber: z.string(),
	orderStatus: z.enum(ORDER_STATUSES),
	shipmentId: z.uuid(),
	direction: z.enum(SHIPMENT_DIRECTIONS),
	shipmentStatus: z.enum(SHIPMENT_STATUSES),
	courierCode: z.string(),
	courierService: z.string(),
	courierName: z.string(),
	awbNumber: z.string().nullable(),
	trackingMode: z.enum(TRACKING_MODES),
	trackingSupported: z.boolean(),
	externalTrackingUrl: z.url().nullable(),
	cacheHit: z.boolean(),
	lastTrackedAt: z.string().nullable(),
	nextRefreshAt: z.string().nullable(),
	shippedAt: z.string().nullable(),
	deliveredAt: z.string().nullable(),
	summary: trackingSummarySchema.nullable(),
	manifest: z.array(trackingManifestItemSchema),
});

export type OrderTrackingResponse = z.infer<typeof orderTrackingResponseSchema>;
