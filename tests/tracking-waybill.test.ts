import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { Hono, type MiddlewareHandler } from "hono";
import { testClient } from "hono/testing";
import {
	formatManifestTimestamp,
	getShipmentStatusMeta,
} from "@/components/orders/waybill-tracker";
import type { Role } from "@/lib/auth-access";
import { orderKeys, orderTrackingQueryOptions } from "@/lib/queries/orders";
import { app as mainApp } from "@/server/app";
import {
	isTrackingCacheFresh,
	normalizeRajaOngkirWaybillResponse,
	resolveShipmentStatusFromManifest,
} from "@/server/lib/tracking-helpers";
import { type AuthEnv, requireRole } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createTrackingRoute } from "@/server/routes/tracking";
import { createTrackingService } from "@/server/services/tracking.service";
import type {
	TrackingOrderRecord,
	TrackingRepository,
	TrackingShipmentRecord,
	TrackingShipmentUpdateInput,
} from "@/server/types/tracking";
import {
	extractLastFivePhoneDigits,
	requiresRecipientLastPhone,
	resolveNonTrackingCourierPortal,
	SHIPMENT_STATUSES,
	TRACKING_CACHE_TTL_MS,
	type TrackingManifestSnapshot,
} from "@/shared/schemas/tracking";

const OWNER_ID = "00000000-0000-4000-8000-000000000011";
const OTHER_USER_ID = "00000000-0000-4000-8000-000000000099";
const ORDER_ID = "44444444-4444-4444-8444-444444444444";
const SHIPMENT_ID = "66666666-6666-4666-8666-666666666666";

function createTestAuthMiddleware(
	userId: string,
	role: Role,
): MiddlewareHandler<AuthEnv> {
	return async (c, next) => {
		c.set("user", {
			id: userId,
			email: `${role}@noctura.id`,
			name: `Test ${role}`,
			role,
			banned: false,
			banReason: null,
			banExpires: null,
			emailVerified: true,
			image: null,
			createdAt: new Date(),
			updatedAt: new Date(),
		} as AuthEnv["Variables"]["user"]);
		c.set("session", {
			id: "00000000-0000-4000-8000-000000000088",
			userId,
			token: "test-session",
			expiresAt: new Date(Date.now() + 3600_000),
			createdAt: new Date(),
			updatedAt: new Date(),
			ipAddress: "127.0.0.1",
			userAgent: "node-test",
			impersonatedBy: null,
		} as AuthEnv["Variables"]["session"]);
		await next();
	};
}

function createInMemoryTrackingRepository(params: {
	order: TrackingOrderRecord | null;
	shipment: TrackingShipmentRecord | null;
}): {
	repository: TrackingRepository;
	savedUpdates: TrackingShipmentUpdateInput[];
} {
	let currentOrder = params.order ? { ...params.order } : null;
	let currentShipment = params.shipment ? { ...params.shipment } : null;
	const savedUpdates: TrackingShipmentUpdateInput[] = [];

	const repository: TrackingRepository = {
		async findOrderById(orderId: string) {
			if (!currentOrder || currentOrder.id !== orderId) return null;
			return currentOrder;
		},
		async findActiveShipmentByOrderId(orderId: string) {
			if (!currentShipment || currentShipment.orderId !== orderId) return null;
			return currentShipment;
		},
		async saveTrackingSnapshot(input: TrackingShipmentUpdateInput) {
			savedUpdates.push(input);
			if (currentShipment && currentShipment.id === input.shipmentId) {
				currentShipment = {
					...currentShipment,
					trackingManifest: input.trackingManifest,
					lastTrackedAt: input.lastTrackedAt,
					shipmentStatus: input.shipmentStatus,
					deliveredAt: input.deliveredAt,
				};
			}
			if (
				currentOrder &&
				currentOrder.id === input.orderId &&
				input.promoteOrderToDelivered
			) {
				currentOrder = {
					...currentOrder,
					orderStatus: "delivered",
				};
			}
			return {
				shipmentStatus: currentShipment?.shipmentStatus ?? input.shipmentStatus,
				deliveredAt: currentShipment?.deliveredAt ?? input.deliveredAt,
				orderStatus: currentOrder?.orderStatus ?? "shipped",
			};
		},
	};

	return { repository, savedUpdates };
}

function buildSampleOrderRecord(
	overrides: Partial<TrackingOrderRecord> = {},
): TrackingOrderRecord {
	return {
		id: ORDER_ID,
		orderNumber: "INV-261201-ABCD1234",
		userId: OWNER_ID,
		orderStatus: "shipped",
		shippingAddressSnapshot: {
			recipientName: "Raka Pratama",
			recipientPhone: "+62 812-3456-7890",
			addressLine: "Jl. Sudirman Kav 52-53",
			rajaongkirSubdistrictId: 5779,
			provinceName: "DKI Jakarta",
			cityName: "Jakarta Selatan",
			districtName: "Kebayoran Baru",
			subdistrictName: "Senayan",
			postalCode: "12190",
		},
		...overrides,
	};
}

function buildSampleShipmentRecord(
	overrides: Partial<TrackingShipmentRecord> = {},
): TrackingShipmentRecord {
	return {
		id: SHIPMENT_ID,
		orderId: ORDER_ID,
		direction: "outbound",
		shipmentStatus: "in_transit",
		courierCode: "jne",
		courierService: "REG",
		awbNumber: "JNE1234567890",
		trackingManifest: null,
		lastTrackedAt: null,
		shippedAt: new Date("2026-11-28T09:00:00.000Z"),
		deliveredAt: null,
		createdAt: new Date("2026-11-28T08:00:00.000Z"),
		...overrides,
	};
}

test("TASK-402: phone digit extraction and non-tracking courier portal mapping", () => {
	assert.equal(extractLastFivePhoneDigits("+62 812-3456-7890"), "67890");
	assert.equal(extractLastFivePhoneDigits("081234567890"), "67890");
	assert.equal(extractLastFivePhoneDigits("1234"), null);
	assert.equal(extractLastFivePhoneDigits(null), null);

	assert.equal(requiresRecipientLastPhone("JNE"), true);
	assert.equal(requiresRecipientLastPhone("jnt"), false);

	for (const code of ["sicepat", "ide", "idexpress", "sentral", "rex"]) {
		const portal = resolveNonTrackingCourierPortal(code);
		assert.ok(portal, `Expected portal mapping for ${code}`);
		assert.ok(portal.trackingUrl.startsWith("https://"));
	}

	assert.equal(resolveNonTrackingCourierPortal("jne"), null);
	assert.equal(resolveNonTrackingCourierPortal("jnt"), null);
	assert.equal(resolveNonTrackingCourierPortal("pos"), null);
});

test("TASK-402: manifest normalization sorts newest first and resolves statuses safely", () => {
	const inTransitSnapshot = normalizeRajaOngkirWaybillResponse(
		{
			delivered: false,
			summary: {
				courier_code: "jne",
				courier_name: "Jalur Nugraha Ekakurir (JNE)",
				waybill_number: "JNE1234567890",
				service_code: "REG",
				origin: "JAKARTA",
				destination: "BANDUNG",
				status: "ON PROCESS",
			},
			delivery_status: {
				status: "ON PROCESS",
			},
			manifest: [
				{
					manifest_code: "1",
					manifest_description: "Manifested at Origin",
					manifest_date: "2026-11-28",
					manifest_time: "10:15",
					city_name: "JAKARTA",
				},
				{
					manifest_code: "2",
					manifest_description: "With Delivery Courier",
					manifest_date: "2026-11-29",
					manifest_time: "08:30",
					city_name: "BANDUNG",
				},
			],
		},
		{ courierCode: "jne", courierService: "REG", awbNumber: "JNE1234567890" },
	);

	assert.equal(inTransitSnapshot.delivered, false);
	assert.equal(inTransitSnapshot.manifest.length, 2);
	// Sorted newest first
	assert.equal(
		inTransitSnapshot.manifest[0]?.description,
		"With Delivery Courier",
	);
	// "With Delivery Courier" must NOT be mistaken for delivered
	assert.equal(
		resolveShipmentStatusFromManifest(inTransitSnapshot, "in_transit"),
		"out_for_delivery",
	);

	const deliveredSnapshot = normalizeRajaOngkirWaybillResponse(
		{
			delivered: true,
			summary: { status: "DELIVERED" },
			delivery_status: {
				status: "DELIVERED",
				pod_receiver: "Raka Pratama",
				pod_date: "2026-11-29",
				pod_time: "14:20",
			},
			manifest: [
				{
					code: "3",
					description: "Delivered to [Raka Pratama]",
					date: "2026-11-29",
					time: "14:20",
					location: "BANDUNG",
				},
			],
		},
		{ courierCode: "jne", courierService: "REG", awbNumber: "JNE1234567890" },
	);

	assert.equal(deliveredSnapshot.delivered, true);
	assert.equal(deliveredSnapshot.podReceiver, "Raka Pratama");
	assert.equal(
		resolveShipmentStatusFromManifest(deliveredSnapshot, "out_for_delivery"),
		"delivered",
	);

	// Never downgrade an already delivered shipment
	assert.equal(
		resolveShipmentStatusFromManifest(inTransitSnapshot, "delivered"),
		"delivered",
	);

	// Returned to sender detection
	const rtsSnapshot: TrackingManifestSnapshot = {
		...inTransitSnapshot,
		summaryStatus: "RETURNED TO SENDER",
	};
	assert.equal(
		resolveShipmentStatusFromManifest(rtsSnapshot, "in_transit"),
		"returned_to_sender",
	);
});

test("TASK-402: JNE tracking sends 5-digit last_phone_number, caches within 30m, and auto-updates delivered status", async () => {
	const t0 = new Date("2026-11-29T10:00:00.000Z");
	const { repository, savedUpdates } = createInMemoryTrackingRepository({
		order: buildSampleOrderRecord(),
		shipment: buildSampleShipmentRecord(),
	});

	const upstreamCalls: Array<{
		url: string;
		key: string;
		body: URLSearchParams;
	}> = [];
	let currentNow = t0;
	let mockDelivered = false;

	const service = createTrackingService({
		repository,
		now: () => currentNow,
		getConfig: () => ({
			apiKey: "test-rajaongkir-key",
			baseUrl: "https://rajaongkir.komerce.id/api/v1/",
		}),
		fetchFn: async (input, init) => {
			const headers = new Headers(init?.headers);
			const body = new URLSearchParams(String(init?.body ?? ""));
			upstreamCalls.push({
				url: String(input),
				key: headers.get("key") ?? "",
				body,
			});

			return new Response(
				JSON.stringify({
					meta: { code: 200, status: "success", message: "OK" },
					data: mockDelivered
						? {
								delivered: true,
								summary: {
									courier_code: "jne",
									courier_name: "JNE",
									status: "DELIVERED",
									origin: "JAKARTA",
									destination: "BANDUNG",
								},
								delivery_status: {
									status: "DELIVERED",
									pod_receiver: "Raka Pratama",
									pod_date: "2026-11-29",
									pod_time: "17:45",
								},
								manifest: [
									{
										manifest_code: "DLV",
										manifest_description: "Delivered to [Raka Pratama]",
										manifest_date: "2026-11-29",
										manifest_time: "17:45",
										city_name: "BANDUNG",
									},
								],
							}
						: {
								delivered: false,
								summary: {
									courier_code: "jne",
									courier_name: "JNE",
									status: "ON PROCESS",
									origin: "JAKARTA",
									destination: "BANDUNG",
								},
								delivery_status: { status: "ON PROCESS" },
								manifest: [
									{
										manifest_code: "TRN",
										manifest_description: "On Transit Hub Jakarta",
										manifest_date: "2026-11-29",
										manifest_time: "09:15",
										city_name: "JAKARTA",
									},
								],
							},
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		},
	});

	// 1. First call hits RajaOngkir with JNE last_phone_number
	const firstRes = await service.getOrderTracking(ORDER_ID, {
		id: OWNER_ID,
		role: "customer",
	});
	assert.equal(firstRes.cacheHit, false);
	assert.equal(firstRes.trackingMode, "rajaongkir_api");
	assert.equal(firstRes.trackingSupported, true);
	assert.equal(firstRes.shipmentStatus, "in_transit");
	assert.equal(firstRes.orderStatus, "shipped");
	assert.equal(firstRes.manifest.length, 1);
	assert.equal(upstreamCalls.length, 1);
	assert.equal(
		upstreamCalls[0]?.url,
		"https://rajaongkir.komerce.id/api/v1/track/waybill",
	);
	assert.equal(upstreamCalls[0]?.key, "test-rajaongkir-key");
	assert.equal(upstreamCalls[0]?.body.get("awb"), "JNE1234567890");
	assert.equal(upstreamCalls[0]?.body.get("courier"), "jne");
	assert.equal(upstreamCalls[0]?.body.get("last_phone_number"), "67890");
	assert.equal(savedUpdates.length, 1);

	// 2. Second call 15 minutes later returns DB cache without calling RajaOngkir
	currentNow = new Date(t0.getTime() + 15 * 60 * 1000);
	assert.equal(
		isTrackingCacheFresh(t0, currentNow, TRACKING_CACHE_TTL_MS),
		true,
	);
	const cachedRes = await service.getOrderTracking(ORDER_ID, {
		id: OWNER_ID,
		role: "customer",
	});
	assert.equal(cachedRes.cacheHit, true);
	assert.equal(upstreamCalls.length, 1);

	// 3. Third call 35 minutes later refreshes and auto-transitions both shipment & order to delivered
	currentNow = new Date(t0.getTime() + 35 * 60 * 1000);
	mockDelivered = true;
	const deliveredRes = await service.getOrderTracking(ORDER_ID, {
		id: OWNER_ID,
		role: "customer",
	});
	assert.equal(deliveredRes.cacheHit, false);
	assert.equal(upstreamCalls.length, 2);
	assert.equal(deliveredRes.shipmentStatus, "delivered");
	assert.equal(deliveredRes.orderStatus, "delivered");
	assert.ok(deliveredRes.deliveredAt);
	assert.equal(deliveredRes.summary?.podReceiver, "Raka Pratama");

	// 4. Subsequent call after delivery returns stored manifest without hitting RajaOngkir again
	currentNow = new Date(t0.getTime() + 120 * 60 * 1000);
	const postDeliveryRes = await service.getOrderTracking(ORDER_ID, {
		id: OWNER_ID,
		role: "customer",
	});
	assert.equal(postDeliveryRes.cacheHit, true);
	assert.equal(upstreamCalls.length, 2);
});

test("TASK-402: non-tracking couriers return externalTrackingUrl and missing AWB returns awaiting_awb", async () => {
	let fetchCalled = 0;
	const failIfFetched: typeof fetch = async () => {
		fetchCalled += 1;
		throw new Error("Upstream API should not be called");
	};

	for (const [courierCode, expectedHost] of [
		["sicepat", "sicepat.com"],
		["ide", "idexpress.com"],
		["sentral", "sentralcargo.co.id"],
		["rex", "rex.co.id"],
	] as const) {
		const { repository } = createInMemoryTrackingRepository({
			order: buildSampleOrderRecord(),
			shipment: buildSampleShipmentRecord({
				courierCode,
				awbNumber: "RESI99887766",
			}),
		});
		const service = createTrackingService({
			repository,
			fetchFn: failIfFetched,
		});
		const res = await service.getOrderTracking(ORDER_ID, {
			id: OWNER_ID,
			role: "customer",
		});
		assert.equal(res.trackingMode, "external_portal");
		assert.equal(res.trackingSupported, false);
		assert.ok(res.externalTrackingUrl?.includes(expectedHost));
		assert.deepEqual(res.manifest, []);
	}

	const { repository: noAwbRepo } = createInMemoryTrackingRepository({
		order: buildSampleOrderRecord({ orderStatus: "packing" }),
		shipment: buildSampleShipmentRecord({
			shipmentStatus: "preparing",
			awbNumber: null,
		}),
	});
	const noAwbService = createTrackingService({
		repository: noAwbRepo,
		fetchFn: failIfFetched,
	});
	const noAwbRes = await noAwbService.getOrderTracking(ORDER_ID, {
		id: OWNER_ID,
		role: "customer",
	});
	assert.equal(noAwbRes.trackingMode, "awaiting_awb");
	assert.equal(noAwbRes.awbNumber, null);
	assert.equal(fetchCalled, 0);
});

test("TASK-402: GET /api/orders/:id/tracking enforces auth, staff roles, ownership, and param validation", async () => {
	const unauthRes = await mainApp.request(`/api/orders/${ORDER_ID}/tracking`);
	assert.equal(unauthRes.status, 401);

	const { repository } = createInMemoryTrackingRepository({
		order: buildSampleOrderRecord(),
		shipment: buildSampleShipmentRecord({
			courierCode: "sicepat",
			awbNumber: "SC123456",
		}),
	});
	const service = createTrackingService({ repository });

	// Owner customer -> 200
	const ownerApp = new Hono().onError(errorHandler).route(
		"/api",
		createTrackingRoute({
			service,
			authMiddleware: createTestAuthMiddleware(OWNER_ID, "customer"),
		}),
	);
	const ownerClient = testClient(ownerApp);
	const ownerRes = await ownerClient.api.orders[":id"].tracking.$get({
		param: { id: ORDER_ID },
	});
	assert.equal(ownerRes.status, 200);
	const ownerBody = await ownerRes.json();
	assert.equal(ownerBody.courierCode, "sicepat");
	assert.equal(ownerBody.trackingMode, "external_portal");

	// Invalid UUID -> 400
	const badUuidRes = await ownerClient.api.orders[":id"].tracking.$get({
		param: { id: "invalid-uuid" },
	});
	assert.equal(badUuidRes.status, 400);

	// Different customer -> 404
	const otherApp = new Hono().onError(errorHandler).route(
		"/api",
		createTrackingRoute({
			service,
			authMiddleware: createTestAuthMiddleware(OTHER_USER_ID, "customer"),
		}),
	);
	const otherRes = await otherApp.request(`/api/orders/${ORDER_ID}/tracking`);
	assert.equal(otherRes.status, 404);

	// Internal roles (warehouse_staff, cs_staff, admin) -> 200; merchandiser -> 403
	for (const staffRole of ["warehouse_staff", "cs_staff", "admin"] as const) {
		const staffApp = new Hono().onError(errorHandler).route(
			"/api",
			createTrackingRoute({
				service,
				authMiddleware: (c, next) => {
					c.set("user", {
						id: OTHER_USER_ID,
						email: `${staffRole}@noctura.id`,
						name: `Test ${staffRole}`,
						role: staffRole,
						banned: false,
					} as AuthEnv["Variables"]["user"]);
					return requireRole([
						"customer",
						"warehouse_staff",
						"cs_staff",
						"admin",
					])(c, next);
				},
			}),
		);
		const staffRes = await staffApp.request(`/api/orders/${ORDER_ID}/tracking`);
		assert.equal(staffRes.status, 200);
	}

	const merchApp = new Hono().onError(errorHandler).route(
		"/api",
		createTrackingRoute({
			service,
			authMiddleware: (c, next) => {
				c.set("user", {
					id: OTHER_USER_ID,
					email: "merchandiser@noctura.id",
					name: "Test Merchandiser",
					role: "merchandiser",
					banned: false,
				} as AuthEnv["Variables"]["user"]);
				return requireRole([
					"customer",
					"warehouse_staff",
					"cs_staff",
					"admin",
				])(c, next);
			},
		}),
	);
	const merchRes = await merchApp.request(`/api/orders/${ORDER_ID}/tracking`);
	assert.equal(merchRes.status, 403);
});

test("TASK-402: query keys and WaybillTracker formatting helpers", () => {
	const opts = orderTrackingQueryOptions(ORDER_ID);
	assert.deepEqual(opts.queryKey, orderKeys.tracking(ORDER_ID));
	assert.deepEqual(opts.queryKey, ["orders", "detail", ORDER_ID, "tracking"]);

	for (const status of SHIPMENT_STATUSES) {
		const meta = getShipmentStatusMeta(status);
		assert.equal(meta.status, status);
		assert.ok(meta.label.length > 0);
		assert.notEqual(meta.badgeVariant, "outline");
	}

	const formatted = formatManifestTimestamp("2026-11-29", "14:20");
	assert.ok(formatted.includes("2026"));
	assert.ok(formatted.includes("14:20 WIB"));
});

test("TASK-402: JNE short phone validation and RajaOngkir upstream errors return 422 / 502 / 504", async () => {
	const { repository: shortPhoneRepo } = createInMemoryTrackingRepository({
		order: buildSampleOrderRecord({
			shippingAddressSnapshot: {
				...buildSampleOrderRecord().shippingAddressSnapshot,
				recipientPhone: "0812",
			},
		}),
		shipment: buildSampleShipmentRecord({ courierCode: "jne" }),
	});
	const shortPhoneService = createTrackingService({
		repository: shortPhoneRepo,
		getConfig: () => ({ apiKey: "test-key" }),
		fetchFn: async () => {
			throw new Error(
				"Should not call upstream when recipient phone is invalid",
			);
		},
	});

	await assert.rejects(
		() =>
			shortPhoneService.getOrderTracking(ORDER_ID, {
				id: OWNER_ID,
				role: "customer",
			}),
		(err: unknown) =>
			typeof err === "object" &&
			err !== null &&
			"status" in err &&
			err.status === 422,
	);

	const { repository: errorRepo } = createInMemoryTrackingRepository({
		order: buildSampleOrderRecord(),
		shipment: buildSampleShipmentRecord({ courierCode: "jnt" }),
	});
	const timeoutService = createTrackingService({
		repository: errorRepo,
		getConfig: () => ({ apiKey: "test-key" }),
		fetchFn: async () => {
			const timeoutErr = new Error("Request timed out");
			timeoutErr.name = "TimeoutError";
			throw timeoutErr;
		},
	});

	await assert.rejects(
		() =>
			timeoutService.getOrderTracking(ORDER_ID, {
				id: OWNER_ID,
				role: "customer",
			}),
		(err: unknown) =>
			typeof err === "object" &&
			err !== null &&
			"status" in err &&
			err.status === 504,
	);

	const upstreamFailService = createTrackingService({
		repository: errorRepo,
		getConfig: () => ({ apiKey: "test-key" }),
		fetchFn: async () =>
			new Response(
				JSON.stringify({
					meta: { code: 400, status: "error", message: "Invalid AWB" },
					data: null,
				}),
				{ status: 400, headers: { "Content-Type": "application/json" } },
			),
	});

	await assert.rejects(
		() =>
			upstreamFailService.getOrderTracking(ORDER_ID, {
				id: OWNER_ID,
				role: "customer",
			}),
		(err: unknown) =>
			typeof err === "object" &&
			err !== null &&
			"status" in err &&
			err.status === 502,
	);
});
