import type { Database } from "@/db";
import type { ShippingAddressSnapshot } from "@/db/schema/orders";
import type { RajaOngkirConfig } from "@/server/types/shipping";
import type { OrderStatus } from "@/shared/schemas/orders";
import type {
	OrderTrackingResponse,
	ShipmentDirection,
	ShipmentStatus,
	TrackingManifestSnapshot,
} from "@/shared/schemas/tracking";
import type { ServiceActor } from "./common";

export interface TrackingOrderRecord {
	id: string;
	orderNumber: string;
	userId: string | null;
	orderStatus: OrderStatus;
	shippingAddressSnapshot: ShippingAddressSnapshot;
}

export interface TrackingShipmentRecord {
	id: string;
	orderId: string;
	direction: ShipmentDirection;
	shipmentStatus: ShipmentStatus;
	courierCode: string;
	courierService: string;
	awbNumber: string | null;
	trackingManifest: unknown;
	lastTrackedAt: Date | null;
	shippedAt: Date | null;
	deliveredAt: Date | null;
	createdAt: Date;
}

export interface TrackingShipmentUpdateInput {
	shipmentId: string;
	orderId: string;
	trackingManifest: TrackingManifestSnapshot;
	lastTrackedAt: Date;
	shipmentStatus: ShipmentStatus;
	deliveredAt: Date | null;
	promoteOrderToDelivered: boolean;
	updatedAt: Date;
}

export interface TrackingRepository {
	findOrderById(orderId: string): Promise<TrackingOrderRecord | null>;
	findActiveShipmentByOrderId(
		orderId: string,
	): Promise<TrackingShipmentRecord | null>;
	saveTrackingSnapshot(input: TrackingShipmentUpdateInput): Promise<{
		shipmentStatus: ShipmentStatus;
		deliveredAt: Date | null;
		orderStatus: OrderStatus;
	}>;
}

export interface TrackingServiceDeps {
	db?: Database;
	repository?: TrackingRepository;
	fetchFn?: typeof fetch;
	getConfig?: () => Partial<RajaOngkirConfig>;
	now?: () => Date;
}

export interface TrackingService {
	getOrderTracking(
		orderId: string,
		actor: ServiceActor,
	): Promise<OrderTrackingResponse>;
}

export interface RawWaybillManifestItem {
	manifest_code?: unknown;
	code?: unknown;
	manifest_description?: unknown;
	description?: unknown;
	manifest_date?: unknown;
	date?: unknown;
	manifest_time?: unknown;
	time?: unknown;
	city_name?: unknown;
	location?: unknown;
}

export interface RawWaybillSummary {
	courier_code?: unknown;
	courier?: unknown;
	courier_name?: unknown;
	waybill_number?: unknown;
	awb?: unknown;
	service_code?: unknown;
	service?: unknown;
	origin?: unknown;
	destination?: unknown;
	shipper_name?: unknown;
	shipper?: unknown;
	receiver_name?: unknown;
	receiver?: unknown;
	status?: unknown;
}

export interface RawWaybillDeliveryStatus {
	status?: unknown;
	pod_receiver?: unknown;
	pod_date?: unknown;
	pod_time?: unknown;
}

export interface RawWaybillData {
	delivered?: unknown;
	summary?: RawWaybillSummary | null;
	delivery_status?: RawWaybillDeliveryStatus | null;
	manifest?: RawWaybillManifestItem[] | null;
	history?: RawWaybillManifestItem[] | null;
}
