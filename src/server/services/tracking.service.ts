import { desc, eq } from "drizzle-orm";
import { type Database, db } from "@/db";
import { shipments } from "@/db/schema/logistics";
import { orders } from "@/db/schema/orders";
import type { Role } from "@/lib/auth-access";
import { ApiDomainError } from "@/server/middleware/error-handler";
import type { ServiceActor } from "@/server/types/common";
import type {
	RawWaybillData,
	TrackingOrderRecord,
	TrackingRepository,
	TrackingService,
	TrackingServiceDeps,
	TrackingShipmentRecord,
	TrackingShipmentUpdateInput,
} from "@/server/types/tracking";
import {
	extractLastFivePhoneDigits,
	normalizeCourierCode,
	type OrderTrackingResponse,
	requiresRecipientLastPhone,
	resolveNonTrackingCourierPortal,
	TRACKING_CACHE_TTL_MS,
} from "@/shared/schemas/tracking";
import { createRajaOngkirClient } from "../lib/rajaongkir-client";
import {
	canPromoteOrderToDelivered,
	isTrackingCacheFresh,
	normalizeRajaOngkirWaybillResponse,
	parseCachedTrackingManifest,
	resolveCourierDisplayName,
	resolveDeliveredTimestamp,
	resolveShipmentStatusFromManifest,
	toTrackingSummary,
} from "../lib/tracking-helpers";

export function createDrizzleTrackingRepository(
	database: Database,
): TrackingRepository {
	return {
		async findOrderById(orderId: string): Promise<TrackingOrderRecord | null> {
			const [row] = await database
				.select({
					id: orders.id,
					orderNumber: orders.orderNumber,
					userId: orders.userId,
					orderStatus: orders.orderStatus,
					shippingAddressSnapshot: orders.shippingAddressSnapshot,
				})
				.from(orders)
				.where(eq(orders.id, orderId))
				.limit(1);

			return row ?? null;
		},

		async findActiveShipmentByOrderId(
			orderId: string,
		): Promise<TrackingShipmentRecord | null> {
			const [row] = await database
				.select({
					id: shipments.id,
					orderId: shipments.orderId,
					direction: shipments.direction,
					shipmentStatus: shipments.shipmentStatus,
					courierCode: shipments.courierCode,
					courierService: shipments.courierService,
					awbNumber: shipments.awbNumber,
					trackingManifest: shipments.trackingManifest,
					lastTrackedAt: shipments.lastTrackedAt,
					shippedAt: shipments.shippedAt,
					deliveredAt: shipments.deliveredAt,
					createdAt: shipments.createdAt,
				})
				.from(shipments)
				.where(eq(shipments.orderId, orderId))
				.orderBy(desc(shipments.createdAt))
				.limit(1);

			return row ?? null;
		},

		async saveTrackingSnapshot(input: TrackingShipmentUpdateInput) {
			return database.transaction(async (tx) => {
				const [updatedShipment] = await tx
					.update(shipments)
					.set({
						trackingManifest: input.trackingManifest,
						lastTrackedAt: input.lastTrackedAt,
						shipmentStatus: input.shipmentStatus,
						deliveredAt: input.deliveredAt,
						updatedAt: input.updatedAt,
					})
					.where(eq(shipments.id, input.shipmentId))
					.returning({
						shipmentStatus: shipments.shipmentStatus,
						deliveredAt: shipments.deliveredAt,
					});

				let nextOrderStatus: TrackingOrderRecord["orderStatus"] = "shipped";
				if (input.promoteOrderToDelivered) {
					const [updatedOrder] = await tx
						.update(orders)
						.set({
							orderStatus: "delivered",
							updatedAt: input.updatedAt,
						})
						.where(eq(orders.id, input.orderId))
						.returning({ orderStatus: orders.orderStatus });
					if (updatedOrder) {
						nextOrderStatus = updatedOrder.orderStatus;
					}
				} else {
					const [currentOrder] = await tx
						.select({ orderStatus: orders.orderStatus })
						.from(orders)
						.where(eq(orders.id, input.orderId))
						.limit(1);
					if (currentOrder) {
						nextOrderStatus = currentOrder.orderStatus;
					}
				}

				return {
					shipmentStatus:
						updatedShipment?.shipmentStatus ?? input.shipmentStatus,
					deliveredAt: updatedShipment?.deliveredAt ?? input.deliveredAt,
					orderStatus: nextOrderStatus,
				};
			});
		},
	};
}

function buildTrackingResponse(params: {
	order: TrackingOrderRecord;
	shipment: TrackingShipmentRecord;
	trackingMode: OrderTrackingResponse["trackingMode"];
	trackingSupported: boolean;
	externalTrackingUrl: string | null;
	cacheHit: boolean;
	lastTrackedAt: Date | null;
	nextRefreshAt: Date | null;
	deliveredAt: Date | null;
	shipmentStatus: TrackingShipmentRecord["shipmentStatus"];
	orderStatus: TrackingOrderRecord["orderStatus"];
	snapshot: ReturnType<typeof parseCachedTrackingManifest>;
	courierName: string;
}): OrderTrackingResponse {
	return {
		orderId: params.order.id,
		orderNumber: params.order.orderNumber,
		orderStatus: params.orderStatus,
		shipmentId: params.shipment.id,
		direction: params.shipment.direction,
		shipmentStatus: params.shipmentStatus,
		courierCode: normalizeCourierCode(params.shipment.courierCode),
		courierService: params.shipment.courierService,
		courierName: params.courierName,
		awbNumber: params.shipment.awbNumber,
		trackingMode: params.trackingMode,
		trackingSupported: params.trackingSupported,
		externalTrackingUrl: params.externalTrackingUrl,
		cacheHit: params.cacheHit,
		lastTrackedAt: params.lastTrackedAt
			? params.lastTrackedAt.toISOString()
			: null,
		nextRefreshAt: params.nextRefreshAt
			? params.nextRefreshAt.toISOString()
			: null,
		shippedAt: params.shipment.shippedAt
			? params.shipment.shippedAt.toISOString()
			: null,
		deliveredAt: params.deliveredAt ? params.deliveredAt.toISOString() : null,
		summary: toTrackingSummary(params.snapshot),
		manifest: params.snapshot?.manifest ?? [],
	};
}

const TRACKING_STAFF_ROLES: ReadonlySet<Role> = new Set([
	"warehouse_staff",
	"cs_staff",
	"admin",
]);

export function createTrackingService(
	deps: TrackingServiceDeps = {},
): TrackingService {
	const repository =
		deps.repository ?? createDrizzleTrackingRepository(deps.db ?? db);
	const rajaongkirClient = createRajaOngkirClient({
		fetchFn: deps.fetchFn,
		getConfig: deps.getConfig,
	});
	const now = deps.now ?? (() => new Date());

	return {
		async getOrderTracking(
			orderId: string,
			actor: ServiceActor,
		): Promise<OrderTrackingResponse> {
			const order = await repository.findOrderById(orderId);
			if (!order) {
				throw new ApiDomainError(404, {
					code: "ORDER_NOT_FOUND",
					message: "Pesanan tidak ditemukan.",
				});
			}

			const isTrackingStaff = TRACKING_STAFF_ROLES.has(actor.role);
			if (!isTrackingStaff && order.userId !== actor.id) {
				throw new ApiDomainError(404, {
					code: "ORDER_NOT_FOUND",
					message: "Pesanan tidak ditemukan.",
				});
			}

			const shipment = await repository.findActiveShipmentByOrderId(order.id);
			if (!shipment) {
				throw new ApiDomainError(404, {
					code: "SHIPMENT_NOT_FOUND",
					message: "Data pengiriman pesanan tidak ditemukan.",
				});
			}

			const normalizedCourier = normalizeCourierCode(shipment.courierCode);
			const nonTrackingPortal =
				resolveNonTrackingCourierPortal(normalizedCourier);
			const awbNumber = shipment.awbNumber?.trim() || null;

			if (!awbNumber) {
				return buildTrackingResponse({
					order,
					shipment: { ...shipment, awbNumber: null },
					trackingMode: "awaiting_awb",
					trackingSupported: nonTrackingPortal === null,
					externalTrackingUrl: nonTrackingPortal?.trackingUrl ?? null,
					cacheHit: false,
					lastTrackedAt: shipment.lastTrackedAt,
					nextRefreshAt: null,
					deliveredAt: shipment.deliveredAt,
					shipmentStatus: shipment.shipmentStatus,
					orderStatus: order.orderStatus,
					snapshot: null,
					courierName: resolveCourierDisplayName(
						normalizedCourier,
						nonTrackingPortal?.courierName,
					),
				});
			}

			if (nonTrackingPortal) {
				return buildTrackingResponse({
					order,
					shipment: { ...shipment, awbNumber },
					trackingMode: "external_portal",
					trackingSupported: false,
					externalTrackingUrl: nonTrackingPortal.trackingUrl,
					cacheHit: false,
					lastTrackedAt: shipment.lastTrackedAt,
					nextRefreshAt: null,
					deliveredAt: shipment.deliveredAt,
					shipmentStatus: shipment.shipmentStatus,
					orderStatus: order.orderStatus,
					snapshot: null,
					courierName: nonTrackingPortal.courierName,
				});
			}

			const referenceTime = now();
			const cachedSnapshot = parseCachedTrackingManifest(
				shipment.trackingManifest,
			);
			const isDeliveredCache =
				shipment.shipmentStatus === "delivered" && cachedSnapshot !== null;
			const isWindowCacheFresh =
				cachedSnapshot !== null &&
				isTrackingCacheFresh(
					shipment.lastTrackedAt,
					referenceTime,
					TRACKING_CACHE_TTL_MS,
				);

			if (isDeliveredCache || isWindowCacheFresh) {
				const nextRefreshAt =
					!isDeliveredCache && shipment.lastTrackedAt
						? new Date(shipment.lastTrackedAt.getTime() + TRACKING_CACHE_TTL_MS)
						: null;

				return buildTrackingResponse({
					order,
					shipment: { ...shipment, awbNumber },
					trackingMode: "rajaongkir_api",
					trackingSupported: true,
					externalTrackingUrl: null,
					cacheHit: true,
					lastTrackedAt: shipment.lastTrackedAt,
					nextRefreshAt,
					deliveredAt: shipment.deliveredAt,
					shipmentStatus: shipment.shipmentStatus,
					orderStatus: order.orderStatus,
					snapshot: cachedSnapshot,
					courierName: resolveCourierDisplayName(
						normalizedCourier,
						cachedSnapshot.courierName,
					),
				});
			}

			const formParams: Record<string, string> = {
				awb: awbNumber,
				courier: normalizedCourier,
			};

			if (requiresRecipientLastPhone(normalizedCourier)) {
				const lastPhoneDigits = extractLastFivePhoneDigits(
					order.shippingAddressSnapshot.recipientPhone,
				);
				if (!lastPhoneDigits) {
					throw new ApiDomainError(422, {
						code: "MISSING_RECIPIENT_PHONE",
						message:
							"Nomor telepon penerima minimal 5 digit diperlukan untuk melacak resi JNE.",
					});
				}
				formParams.last_phone_number = lastPhoneDigits;
			}

			const rawData = await rajaongkirClient.postForm<RawWaybillData>(
				"track/waybill",
				formParams,
				"melacak resi pengiriman",
			);

			const snapshot = normalizeRajaOngkirWaybillResponse(rawData, {
				courierCode: normalizedCourier,
				courierService: shipment.courierService,
				awbNumber,
			});

			const nextShipmentStatus = resolveShipmentStatusFromManifest(
				snapshot,
				shipment.shipmentStatus,
			);
			const nextDeliveredAt =
				nextShipmentStatus === "delivered"
					? resolveDeliveredTimestamp(
							snapshot,
							shipment.deliveredAt,
							referenceTime,
						)
					: shipment.deliveredAt;
			const promoteOrder = canPromoteOrderToDelivered(
				shipment.direction,
				order.orderStatus,
				nextShipmentStatus,
			);

			const saved = await repository.saveTrackingSnapshot({
				shipmentId: shipment.id,
				orderId: order.id,
				trackingManifest: snapshot,
				lastTrackedAt: referenceTime,
				shipmentStatus: nextShipmentStatus,
				deliveredAt: nextDeliveredAt,
				promoteOrderToDelivered: promoteOrder,
				updatedAt: referenceTime,
			});

			const nextRefreshAt =
				saved.shipmentStatus === "delivered"
					? null
					: new Date(referenceTime.getTime() + TRACKING_CACHE_TTL_MS);

			return buildTrackingResponse({
				order,
				shipment: { ...shipment, awbNumber },
				trackingMode: "rajaongkir_api",
				trackingSupported: true,
				externalTrackingUrl: null,
				cacheHit: false,
				lastTrackedAt: referenceTime,
				nextRefreshAt,
				deliveredAt: saved.deliveredAt,
				shipmentStatus: saved.shipmentStatus,
				orderStatus: saved.orderStatus,
				snapshot,
				courierName: resolveCourierDisplayName(
					normalizedCourier,
					snapshot.courierName,
				),
			});
		},
	};
}

export const trackingService = createTrackingService();
