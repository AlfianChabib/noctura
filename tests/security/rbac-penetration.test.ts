import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { Hono, type MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { User } from "@/lib/auth";
import type { Role } from "@/lib/auth-access";
import { app as productionApp } from "@/server/app";
import {
	type AuthEnv,
	requireAuth,
	requireRole,
} from "@/server/middleware/auth";
import {
	errorHandler,
	notFoundHandler,
} from "@/server/middleware/error-handler";
import { createAdminOrdersRoute } from "@/server/routes/admin-orders";
import { createAdminPrivacyRoute } from "@/server/routes/admin-privacy";
import { createAdminUsersRoute } from "@/server/routes/admin-users";
import { authGuardRoute } from "@/server/routes/auth-guard";
import { createCatalogRoute } from "@/server/routes/catalog";
import { createInventoryRoute } from "@/server/routes/inventory";
import { createMediaRoute } from "@/server/routes/media";
import { createPrivacyRoute } from "@/server/routes/privacy";
import { createRefundsRoute } from "@/server/routes/refunds";
import { createReturnsRoute } from "@/server/routes/returns";
import { createTrackingRoute } from "@/server/routes/tracking";
import { createMediaService } from "@/server/services/media.service";
import { createTrackingService } from "@/server/services/tracking.service";

const VALID_UUID = "11111111-1111-4111-8111-111111111111";

/**
 * Injects test actor from `x-test-role` / `x-test-user-id` headers while STILL executing
 * the real `requireAuth` & `requireRole` middleware (active/banned/deletedAt/role checks).
 */
const injectTestActorMiddleware: MiddlewareHandler<AuthEnv> = async (
	c,
	next,
) => {
	const role = c.req.header("x-test-role") as Role | undefined;
	if (role) {
		const userId = c.req.header("x-test-user-id") || `user-${role}-1`;
		const banned = c.req.header("x-test-banned") === "true";
		const deleted = c.req.header("x-test-deleted") === "true";
		c.set("user", {
			id: userId,
			email: `${role}@noctura.test`,
			name: `Test ${role}`,
			emailVerified: true,
			image: null,
			role,
			banned,
			banReason: banned ? "Suspended" : null,
			banExpires: null,
			deletedAt: deleted ? new Date() : null,
			createdAt: new Date(),
			updatedAt: new Date(),
		} as User);
		c.set("session", {
			id: "sess-test-01",
			userId,
			token: "tok-test-01",
			expiresAt: new Date(Date.now() + 3600_000),
			createdAt: new Date(),
			updatedAt: new Date(),
			ipAddress: "127.0.0.1",
			userAgent: "rbac-penetration-test",
			impersonatedBy: null,
		} as AuthEnv["Variables"]["session"]);
	}
	await next();
};

function createStubMethodProxy<T extends object>(name: string): T {
	return new Proxy(
		{},
		{
			get: (_target, prop) => async () => ({
				stubbed: true,
				service: name,
				method: String(prop),
			}),
		},
	) as T;
}

function buildPenetrationTestApp() {
	const app = new Hono<AuthEnv>().basePath("/api");
	app.onError(errorHandler);
	app.notFound(notFoundHandler);
	app.use("*", injectTestActorMiddleware);

	const mediaSvc = createMediaService({
		getConfig: () => ({
			publicKey: "pub_test",
			privateKey: "priv_test",
			urlEndpoint: "https://ik.imagekit.io/noctura",
		}),
		verifyOrderOwnership: async (orderId, actor) => {
			if (orderId === VALID_UUID && actor.id !== "owner-customer-id") {
				throw new HTTPException(403, {
					message:
						"Anda tidak memiliki izin mengunggah bukti retur untuk pesanan ini.",
				});
			}
		},
	});

	app.route("/auth-guard", authGuardRoute);
	app.route(
		"/media",
		createMediaRoute({
			service: mediaSvc,
			authMiddleware: requireAuth,
		}),
	);
	app.route(
		"/admin/inventory",
		createInventoryRoute({
			service: createStubMethodProxy("inventory"),
			cleanerWorker: createStubMethodProxy("cleaner"),
		}),
	);
	app.route(
		"/admin/orders",
		createAdminOrdersRoute({
			service: createStubMethodProxy("adminOrders"),
		}),
	);
	app.route(
		"/admin/users",
		createAdminUsersRoute({
			service: createStubMethodProxy("adminUsers"),
		}),
	);
	app.route(
		"/",
		createCatalogRoute({
			service: createStubMethodProxy("catalog"),
		}),
	);
	app.route(
		"/",
		createReturnsRoute({
			service: createStubMethodProxy("returns"),
		}),
	);
	app.route(
		"/",
		createRefundsRoute({
			service: createStubMethodProxy("refunds"),
		}),
	);
	app.route(
		"/",
		createPrivacyRoute({
			service: createStubMethodProxy("privacy"),
		}),
	);
	app.route(
		"/",
		createAdminPrivacyRoute({
			service: createStubMethodProxy("adminPrivacy"),
		}),
	);

	// Also mount tracking with ownership check to verify cross-customer IDOR rejection
	const trackingSvc = createTrackingService({
		repository: {
			findOrderById: async () => ({
				id: VALID_UUID,
				orderNumber: "INV-261203-IDOR01",
				userId: "owner-customer-id",
				orderStatus: "shipped",
				shippingAddressSnapshot: {
					recipientName: "Owner",
					recipientPhone: "081234567890",
					addressLine: "Jl. Sudirman",
					rajaongkirSubdistrictId: 123,
					provinceName: "DKI",
					cityName: "Jakarta",
					districtName: "Setiabudi",
					subdistrictName: "Karet",
					postalCode: "12920",
				},
			}),
			findActiveShipmentByOrderId: async () => ({
				id: VALID_UUID,
				orderId: VALID_UUID,
				direction: "outbound",
				shipmentStatus: "in_transit",
				courierCode: "jne",
				courierService: "REG",
				awbNumber: null,
				trackingManifest: null,
				lastTrackedAt: null,
				shippedAt: new Date(),
				deliveredAt: null,
				createdAt: new Date(),
			}),
			saveTrackingSnapshot: async () => ({
				shipmentStatus: "in_transit",
				deliveredAt: null,
				orderStatus: "shipped",
			}),
		},
	});
	app.route("/", createTrackingRoute({ service: trackingSvc }));

	return app;
}

interface InternalEndpointSpec {
	method: "GET" | "POST" | "PATCH" | "DELETE";
	path: string;
	body?: Record<string, unknown>;
	allowedRoles: readonly Role[];
}

const INTERNAL_ENDPOINTS: readonly InternalEndpointSpec[] = [
	// Admin Orders
	{
		method: "GET",
		path: "/api/admin/orders",
		allowedRoles: ["admin", "warehouse_staff", "cs_staff", "merchandiser"],
	},
	{
		method: "GET",
		path: `/api/admin/orders/${VALID_UUID}`,
		allowedRoles: ["admin", "warehouse_staff", "cs_staff", "merchandiser"],
	},
	{
		method: "PATCH",
		path: `/api/admin/orders/${VALID_UUID}/pack`,
		allowedRoles: ["admin", "warehouse_staff"],
	},
	{
		method: "PATCH",
		path: `/api/admin/orders/${VALID_UUID}/ship`,
		body: { awbNumber: "JNE1234567890" },
		allowedRoles: ["admin", "warehouse_staff"],
	},
	// Inventory
	{
		method: "GET",
		path: "/api/admin/inventory",
		allowedRoles: ["admin", "warehouse_staff", "cs_staff", "merchandiser"],
	},
	{
		method: "GET",
		path: "/api/admin/inventory/movements",
		allowedRoles: ["admin", "warehouse_staff", "cs_staff", "merchandiser"],
	},
	{
		method: "PATCH",
		path: "/api/admin/inventory/adjust",
		body: { variantId: VALID_UUID, quantityChange: 5, reason: "restock" },
		allowedRoles: ["admin", "warehouse_staff"],
	},
	{
		method: "POST",
		path: "/api/admin/inventory/release-expired",
		body: { batchSize: 10, maxBatches: 1, dryRun: true },
		allowedRoles: ["admin", "warehouse_staff"],
	},
	// Admin Catalog
	{
		method: "GET",
		path: "/api/admin/products",
		allowedRoles: ["admin", "merchandiser"],
	},
	{
		method: "GET",
		path: "/api/admin/products/check-sku?sku=NOC-TEST-01",
		allowedRoles: ["admin", "merchandiser"],
	},
	{
		method: "GET",
		path: `/api/admin/products/${VALID_UUID}`,
		allowedRoles: ["admin", "merchandiser"],
	},
	{
		method: "PATCH",
		path: `/api/admin/products/${VALID_UUID}/status`,
		body: { status: "active" },
		allowedRoles: ["admin", "merchandiser"],
	},
	// Admin Returns & Refunds
	{
		method: "GET",
		path: "/api/admin/returns",
		allowedRoles: ["admin", "cs_staff", "warehouse_staff"],
	},
	{
		method: "GET",
		path: `/api/admin/returns/${VALID_UUID}`,
		allowedRoles: ["admin", "cs_staff", "warehouse_staff"],
	},
	{
		method: "PATCH",
		path: `/api/admin/returns/${VALID_UUID}/review`,
		body: { decision: "approve" },
		allowedRoles: ["admin", "cs_staff"],
	},
	{
		method: "PATCH",
		path: `/api/admin/returns/${VALID_UUID}/qc`,
		body: { outcome: "pass" },
		allowedRoles: ["admin", "warehouse_staff"],
	},
	{
		method: "POST",
		path: `/api/admin/returns/${VALID_UUID}/refund`,
		body: { channel: "midtrans_online" },
		allowedRoles: ["admin"],
	},
	{
		method: "GET",
		path: "/api/admin/refunds",
		allowedRoles: ["admin"],
	},
	{
		method: "GET",
		path: `/api/admin/refunds/${VALID_UUID}`,
		allowedRoles: ["admin"],
	},
	{
		method: "PATCH",
		path: `/api/admin/refunds/${VALID_UUID}/confirm`,
		body: {
			bankReference: "TRF-2026-001",
			proofUrl: "https://ik.imagekit.io/noctura/proof.jpg",
		},
		allowedRoles: ["admin"],
	},
	// Admin Privacy & DSR
	{
		method: "GET",
		path: "/api/admin/privacy/dsr",
		allowedRoles: ["admin", "cs_staff"],
	},
	{
		method: "POST",
		path: `/api/admin/privacy/dsr/${VALID_UUID}/export`,
		body: {},
		allowedRoles: ["admin", "cs_staff"],
	},
	{
		method: "PATCH",
		path: `/api/admin/privacy/dsr/${VALID_UUID}`,
		body: { status: "in_review" },
		allowedRoles: ["admin", "cs_staff"],
	},
	{
		method: "POST",
		path: `/api/admin/privacy/dsr/${VALID_UUID}/anonymize`,
		body: { resolutionNotes: "Approved anonymization" },
		allowedRoles: ["admin"],
	},
	{
		method: "POST",
		path: `/api/admin/privacy/users/${VALID_UUID}/anonymize`,
		body: { resolutionNotes: "Approved anonymization" },
		allowedRoles: ["admin"],
	},
	{
		method: "POST",
		path: "/api/admin/privacy/orders/mask-expired",
		body: { dryRun: true },
		allowedRoles: ["admin"],
	},
	{
		method: "POST",
		path: "/api/admin/privacy/dsr/check-escalations?dryRun=true",
		allowedRoles: ["admin"],
	},
	// Admin Users & Audit
	{
		method: "GET",
		path: "/api/admin/users",
		allowedRoles: ["admin"],
	},
	{
		method: "GET",
		path: "/api/admin/users/audit",
		allowedRoles: ["admin"],
	},
	// Media privileged upload signatures
	{
		method: "POST",
		path: "/api/media/upload-signature",
		body: {
			purpose: "product",
			categorySlug: "outerwear",
			fileName: "coat.jpg",
			mimeType: "image/jpeg",
			fileSize: 102400,
		},
		allowedRoles: ["admin", "merchandiser"],
	},
	{
		method: "POST",
		path: "/api/media/upload-signature",
		body: {
			purpose: "refund_proof",
			returnRequestId: VALID_UUID,
			fileName: "proof.jpg",
			mimeType: "image/jpeg",
			fileSize: 102400,
		},
		allowedRoles: ["admin"],
	},
	// Auth-guard RBAC endpoints
	{ method: "GET", path: "/api/auth-guard/admin", allowedRoles: ["admin"] },
	{
		method: "GET",
		path: "/api/auth-guard/warehouse",
		allowedRoles: ["admin", "warehouse_staff"],
	},
	{
		method: "GET",
		path: "/api/auth-guard/merchandiser",
		allowedRoles: ["admin", "merchandiser"],
	},
	{
		method: "GET",
		path: "/api/auth-guard/cs",
		allowedRoles: ["admin", "cs_staff"],
	},
];

test("TASK-702: unauthenticated requests to production Hono internal/protected routes are rejected with 401", async () => {
	const protectedPaths = [
		{ method: "GET", path: "/api/admin/orders" },
		{ method: "GET", path: "/api/admin/inventory" },
		{ method: "PATCH", path: "/api/admin/inventory/adjust" },
		{ method: "GET", path: "/api/admin/products" },
		{ method: "GET", path: "/api/admin/returns" },
		{ method: "GET", path: "/api/admin/refunds" },
		{ method: "GET", path: "/api/admin/privacy/dsr" },
		{ method: "GET", path: "/api/admin/users" },
		{ method: "GET", path: "/api/admin/users/audit" },
		{ method: "POST", path: "/api/checkout" },
		{ method: "GET", path: "/api/orders" },
		{ method: "GET", path: "/api/privacy" },
		{ method: "GET", path: "/api/auth-guard/me" },
		{ method: "GET", path: "/api/auth-guard/admin" },
	] as const;

	for (const endpoint of protectedPaths) {
		const res = await productionApp.request(endpoint.path, {
			method: endpoint.method,
			headers:
				endpoint.method !== "GET"
					? { "Content-Type": "application/json" }
					: undefined,
			body: endpoint.method !== "GET" ? "{}" : undefined,
		});
		assert.equal(
			res.status,
			401,
			`Expected 401 Unauthorized for unauthenticated ${endpoint.method} ${endpoint.path}, got ${res.status}`,
		);
	}

	// Unmounted legacy alias `/api/inventory/adjust` must not bypass auth
	const legacyRes = await productionApp.request("/api/inventory/adjust", {
		method: "PATCH",
	});
	assert.equal(legacyRes.status, 404);
});

test("TASK-702: RBAC penetration matrix enforces 403 Forbidden for customer and unauthorized staff roles across all internal endpoints", async () => {
	const penApp = buildPenetrationTestApp();
	const allRoles: readonly Role[] = [
		"customer",
		"warehouse_staff",
		"cs_staff",
		"merchandiser",
		"admin",
	];

	for (const spec of INTERNAL_ENDPOINTS) {
		for (const role of allRoles) {
			const res = await penApp.request(spec.path, {
				method: spec.method,
				headers: {
					"x-test-role": role,
					...(spec.body ? { "Content-Type": "application/json" } : {}),
				},
				body: spec.body ? JSON.stringify(spec.body) : undefined,
			});

			const isAllowed = spec.allowedRoles.includes(role);
			if (isAllowed) {
				assert.notEqual(
					res.status,
					401,
					`${role} must not get 401 on allowed ${spec.method} ${spec.path}`,
				);
				assert.notEqual(
					res.status,
					403,
					`${role} must not get 403 on allowed ${spec.method} ${spec.path}`,
				);
			} else {
				assert.equal(
					res.status,
					403,
					`Expected 403 Forbidden for role='${role}' on ${spec.method} ${spec.path}, got ${res.status}`,
				);
			}
		}
	}
});

test("TASK-702: banned or anonymized/deleted users are blocked with 403 even with an admin role", async () => {
	const penApp = buildPenetrationTestApp();

	const bannedRes = await penApp.request("/api/admin/users", {
		method: "GET",
		headers: {
			"x-test-role": "admin",
			"x-test-banned": "true",
		},
	});
	assert.equal(bannedRes.status, 403);

	const deletedRes = await penApp.request("/api/admin/users", {
		method: "GET",
		headers: {
			"x-test-role": "admin",
			"x-test-deleted": "true",
		},
	});
	assert.equal(deletedRes.status, 403);
});

test("TASK-702: cross-customer IDOR attempts on order tracking and media evidence upload are rejected", async () => {
	const penApp = buildPenetrationTestApp();

	const otherCustomerRes = await penApp.request(
		`/api/orders/${VALID_UUID}/tracking`,
		{
			method: "GET",
			headers: {
				"x-test-role": "customer",
				"x-test-user-id": "attacker-customer-id",
			},
		},
	);
	// Tracking service returns 404 to prevent order ID enumeration across customers
	assert.equal(otherCustomerRes.status, 404);

	const otherCustomerMediaRes = await penApp.request(
		"/api/media/upload-signature",
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"x-test-role": "customer",
				"x-test-user-id": "attacker-customer-id",
			},
			body: JSON.stringify({
				purpose: "evidence",
				orderId: VALID_UUID,
				fileName: "evidence.jpg",
				mimeType: "image/jpeg",
				fileSize: 102400,
			}),
		},
	);
	assert.equal(otherCustomerMediaRes.status, 403);

	const ownerRes = await penApp.request(`/api/orders/${VALID_UUID}/tracking`, {
		method: "GET",
		headers: {
			"x-test-role": "customer",
			"x-test-user-id": "owner-customer-id",
		},
	});
	assert.equal(ownerRes.status, 200);
});

test("TASK-702: requireRole denies unknown/tampered role strings with 403", async () => {
	const app = new Hono<AuthEnv>();
	app.use("*", async (c, next) => {
		c.set("user", {
			id: "tampered-user",
			email: "tampered@example.com",
			name: "Tampered",
			emailVerified: true,
			image: null,
			role: "super_root_hacker",
			banned: false,
			banReason: null,
			banExpires: null,
			createdAt: new Date(),
			updatedAt: new Date(),
		} as unknown as User);
		await next();
	});
	app.get("/internal", requireRole(["warehouse_staff"]), (c) =>
		c.json({ ok: true }),
	);

	const res = await app.request("/internal");
	assert.equal(res.status, 403);
});
