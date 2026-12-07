import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { Hono, type MiddlewareHandler } from "hono";
import { testClient } from "hono/testing";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DsrTimerBadge } from "@/components/admin/dsr-timer-badge";
import type { Role } from "@/lib/auth-access";
import {
	toAdminPrivacyQuery,
	validateAdminPrivacySearch,
} from "@/lib/params/admin-privacy";
import { computeRealtimeDsrCountdown } from "@/lib/privacy/dsr";
import { app as mainApp } from "@/server/app";
import { type AuthEnv, requireRole } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createPrivacyRoute } from "@/server/routes/privacy";
import { createPrivacyService } from "@/server/services/privacy.service";
import type {
	AdminDsrQueueRecord,
	ConsentLedgerRecord,
	CreateConsentLedgerPersistenceInput,
	CreateDsrPersistenceInput,
	DsrRequestRecord,
	PortabilityDataBundle,
	PrivacyAlertNotifier,
	PrivacyRepository,
} from "@/server/types/privacy";
import {
	type AdminDsrQueueResponse,
	type DsrRequestType,
	dsrResolutionFormSchema,
	OPEN_DSR_STATUSES,
	type PortabilityExportResponse,
} from "@/shared/schemas/privacy";
import { decryptPortabilityPayload } from "@/shared/utils/privacy-crypto";

const CUSTOMER_ID = "00000000-0000-4000-8000-000000000111";
const CS_STAFF_ID = "00000000-0000-4000-8000-000000000222";
const ADMIN_ID = "00000000-0000-4000-8000-000000000333";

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
			id: "00000000-0000-4000-8000-000000000999",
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

function createInMemoryDsrConsoleRepository(seed: {
	dsrRequests: AdminDsrQueueRecord[];
	portabilityByUser?: Record<string, PortabilityDataBundle>;
}) {
	const dsrRows = [...seed.dsrRequests];
	const consents: ConsentLedgerRecord[] = [];
	let idCounter = 100;

	const nextUuid = () =>
		`00000000-0000-4000-8000-${String(idCounter++).padStart(12, "0")}`;

	const repository: PrivacyRepository = {
		async runInTransaction(callback) {
			return callback(repository);
		},
		async insertConsentEntries(
			entries: readonly CreateConsentLedgerPersistenceInput[],
		) {
			const inserted = entries.map((entry) => ({
				id: nextUuid(),
				...entry,
			}));
			consents.push(...inserted);
			return inserted;
		},
		async listUserConsents(userId: string) {
			return consents.filter((c) => c.userId === userId);
		},
		async findOpenDsrByUserAndType(
			userId: string,
			requestType: DsrRequestType,
		) {
			return (
				dsrRows.find(
					(r) =>
						r.userId === userId &&
						r.requestType === requestType &&
						(OPEN_DSR_STATUSES as readonly string[]).includes(r.status),
				) ?? null
			);
		},
		async createDsrRequest(input: CreateDsrPersistenceInput) {
			const created: AdminDsrQueueRecord = {
				id: nextUuid(),
				userId: input.userId,
				requestType: input.requestType,
				status: input.status,
				deadlineAt: input.deadlineAt,
				handledBy: null,
				requestReason: input.requestReason,
				resolutionNotes: null,
				escalationAlertSentAt: null,
				createdAt: input.createdAt,
				completedAt: null,
				userName: "Subject User",
				userEmail: "subject@noctura.id",
			};
			dsrRows.push(created);
			return created;
		},
		async listUserDsrRequests(userId: string): Promise<DsrRequestRecord[]> {
			return dsrRows.filter((r) => r.userId === userId);
		},
		async listAllDsrRequestsForAdmin() {
			return [...dsrRows];
		},
		async findDsrById(dsrId: string) {
			return dsrRows.find((r) => r.id === dsrId) ?? null;
		},
		async findEscalationEligibleDsrTickets() {
			return [];
		},
		async markDsrEscalationAlertSent() {},
		async loadPortabilityData(userId: string) {
			return seed.portabilityByUser?.[userId] ?? null;
		},
	};

	return { repository };
}

test("TASK-604: Admin privacy URL search params validate and normalize safely", async () => {
	const parsed = await validateAdminPrivacySearch["~standard"].validate({
		search: "  alya@noctura.id  ",
		status: "all",
		slaState: "warning_24h",
		requestType: "erasure",
		sort: "created_desc",
		page: "2",
		limit: "500",
	});
	assert.equal("value" in parsed, true);
	if (!("value" in parsed)) return;

	const filter = toAdminPrivacyQuery(parsed.value);
	assert.equal(filter.search, "alya@noctura.id");
	assert.equal(filter.status, "all");
	assert.equal(filter.slaState, "warning_24h");
	assert.equal(filter.requestType, "erasure");
	assert.equal(filter.sort, "created_desc");
	assert.equal(filter.page, 2);
	assert.equal(filter.limit, 100);

	const fallback = toAdminPrivacyQuery({
		search: "   ",
		page: 0,
		limit: -10,
	});
	assert.equal(fallback.search, undefined);
	assert.equal(fallback.status, "active");
	assert.equal(fallback.slaState, "all");
	assert.equal(fallback.requestType, "all");
	assert.equal(fallback.sort, "deadline_asc");
	assert.equal(fallback.page, 1);
	assert.equal(fallback.limit, 20);
});

test("TASK-604: computeRealtimeDsrCountdown and DsrTimerBadge render healthy, blinking H-24h alert, breached, and resolved states", () => {
	const baseNow = Date.parse("2026-12-03T10:00:00.000Z");

	// 48h remaining -> healthy
	const deadline48h = new Date(baseNow + 48 * 3_600_000).toISOString();
	const healthy = computeRealtimeDsrCountdown(
		deadline48h,
		"submitted",
		baseNow,
	);
	assert.equal(healthy.slaState, "healthy");
	assert.equal(healthy.headlineLabel, "Sisa 48 jam");

	const healthyHtml = renderToStaticMarkup(
		createElement(DsrTimerBadge, {
			deadlineAt: deadline48h,
			status: "submitted",
			nowMs: baseNow,
		}),
	);
	assert.equal(healthyHtml.includes("Sisa 48 jam"), true);

	// 12h remaining -> warning_24h (red blinking alert)
	const deadline12h = new Date(baseNow + 12 * 3_600_000).toISOString();
	const warning = computeRealtimeDsrCountdown(
		deadline12h,
		"in_progress",
		baseNow,
	);
	assert.equal(warning.slaState, "warning_24h");
	assert.equal(warning.headlineLabel, "Urgent SLA Alert - Sisa 12 jam");

	const warningHtml = renderToStaticMarkup(
		createElement(DsrTimerBadge, {
			deadlineAt: deadline12h,
			status: "in_progress",
			nowMs: baseNow,
		}),
	);
	assert.equal(warningHtml.includes("Urgent SLA Alert - Sisa 12 jam"), true);
	assert.equal(warningHtml.includes("animate-pulse"), true);

	// -3h past deadline -> breached
	const deadlineBreached = new Date(baseNow - 3 * 3_600_000).toISOString();
	const breached = computeRealtimeDsrCountdown(
		deadlineBreached,
		"submitted",
		baseNow,
	);
	assert.equal(breached.slaState, "breached");
	assert.equal(
		breached.headlineLabel,
		"SLA Breached - Risiko Sanksi Denda UU PDP",
	);

	const breachedHtml = renderToStaticMarkup(
		createElement(DsrTimerBadge, {
			deadlineAt: deadlineBreached,
			status: "submitted",
			nowMs: baseNow,
		}),
	);
	assert.equal(
		breachedHtml.includes("SLA Breached - Risiko Sanksi Denda UU PDP"),
		true,
	);

	// Completed past deadline -> resolved
	const resolved = computeRealtimeDsrCountdown(
		deadlineBreached,
		"completed",
		baseNow,
	);
	assert.equal(resolved.slaState, "resolved");
});

test("TASK-604: dsrResolutionFormSchema enforces mandatory audit resolution_notes", () => {
	assert.equal(
		dsrResolutionFormSchema.safeParse({
			status: "completed",
			resolutionNotes: "short",
		}).success,
		false,
	);

	assert.equal(
		dsrResolutionFormSchema.safeParse({
			status: "completed",
			resolutionNotes:
				"Identitas subjek data terverifikasi dan salinan terenkripsi AES-256-GCM telah dikirim.",
		}).success,
		true,
	);
});

test("TASK-604: Admin DSR queue filtering, deadline_asc sorting, and admin encrypted JSON export endpoint", async () => {
	const currentTime = new Date("2026-12-03T10:00:00.000Z");

	const dsrBreachedAccessId = "00000000-0000-4000-8000-000000000801";
	const dsrUrgentErasureId = "00000000-0000-4000-8000-000000000802";
	const dsrHealthyPortabilityId = "00000000-0000-4000-8000-000000000803";
	const dsrUnlinkedAccessId = "00000000-0000-4000-8000-000000000804";
	const dsrCompletedId = "00000000-0000-4000-8000-000000000805";

	const { repository } = createInMemoryDsrConsoleRepository({
		dsrRequests: [
			{
				id: dsrHealthyPortabilityId,
				userId: CUSTOMER_ID,
				requestType: "portability",
				status: "submitted",
				deadlineAt: new Date("2026-12-05T10:00:00.000Z"), // +48h
				handledBy: null,
				requestReason: "Minta salinan JSON portabilitas",
				resolutionNotes: null,
				escalationAlertSentAt: null,
				createdAt: new Date("2026-12-02T10:00:00.000Z"),
				completedAt: null,
				userName: "Alya Kusuma",
				userEmail: "alya@noctura.id",
			},
			{
				id: dsrBreachedAccessId,
				userId: CUSTOMER_ID,
				requestType: "access",
				status: "in_progress",
				deadlineAt: new Date("2026-12-03T07:00:00.000Z"), // -3h breached
				handledBy: CS_STAFF_ID,
				requestReason: "Akses rincian data pribadi",
				resolutionNotes: null,
				escalationAlertSentAt: new Date("2026-12-02T07:00:00.000Z"),
				createdAt: new Date("2026-11-30T07:00:00.000Z"),
				completedAt: null,
				userName: "Alya Kusuma",
				userEmail: "alya@noctura.id",
			},
			{
				id: dsrUrgentErasureId,
				userId: CUSTOMER_ID,
				requestType: "erasure",
				status: "submitted",
				deadlineAt: new Date("2026-12-03T20:00:00.000Z"), // +10h urgent H-24h
				handledBy: null,
				requestReason: "Hapus akun saya",
				resolutionNotes: null,
				escalationAlertSentAt: null,
				createdAt: new Date("2026-11-30T20:00:00.000Z"),
				completedAt: null,
				userName: "Budi Santoso",
				userEmail: "budi@noctura.id",
			},
			{
				id: dsrUnlinkedAccessId,
				userId: null,
				requestType: "access",
				status: "verifying",
				deadlineAt: new Date("2026-12-04T20:00:00.000Z"), // +34h
				handledBy: null,
				requestReason: "Tiket tanpa user aktif",
				resolutionNotes: null,
				escalationAlertSentAt: null,
				createdAt: new Date("2026-12-01T20:00:00.000Z"),
				completedAt: null,
				userName: null,
				userEmail: null,
			},
			{
				id: dsrCompletedId,
				userId: CUSTOMER_ID,
				requestType: "rectification",
				status: "completed",
				deadlineAt: new Date("2026-12-02T00:00:00.000Z"),
				handledBy: ADMIN_ID,
				requestReason: "Perbaiki nama lengkap",
				resolutionNotes: "Data nama diperbarui dan terverifikasi.",
				escalationAlertSentAt: null,
				createdAt: new Date("2026-11-29T00:00:00.000Z"),
				completedAt: new Date("2026-12-01T12:00:00.000Z"),
				userName: "Alya Kusuma",
				userEmail: "alya@noctura.id",
			},
		],
		portabilityByUser: {
			[CUSTOMER_ID]: {
				profile: {
					id: CUSTOMER_ID,
					name: "Alya Kusuma",
					email: "alya@noctura.id",
					emailVerified: true,
					phone: "081234567890",
					role: "customer",
					createdAt: new Date("2026-10-01T08:00:00.000Z"),
					updatedAt: new Date("2026-11-15T10:00:00.000Z"),
				},
				addresses: [],
				consents: [],
				orders: [],
				orderItems: [],
				shipments: [],
				returnRequests: [],
				dsrRequests: [],
			},
		},
	});

	const notifier: PrivacyAlertNotifier = {
		async notifyDsrSubmitted() {},
		async notifyDsrEscalation() {},
	};

	const service = createPrivacyService({
		repository,
		notifier,
		now: () => currentTime,
		generatePassphrase: () => "AdminExportPass#2026!",
	});

	const privacyApp = new Hono().onError(errorHandler).route(
		"/api",
		createPrivacyRoute({
			service,
			authMiddleware: createTestAuthMiddleware(CUSTOMER_ID, "customer"),
			dsrReadAuthMiddleware: createTestAuthMiddleware(CS_STAFF_ID, "cs_staff"),
			adminAuthMiddleware: createTestAuthMiddleware(ADMIN_ID, "admin"),
		}),
	);

	const client = testClient(privacyApp).api;

	// 1. Default queue returns active tickets sorted by deadline_at ASC (breached -> H-24h -> >24h)
	const activeRes = await client.admin.privacy.dsr.$get({
		query: { status: "active", slaState: "all", page: "1", limit: "20" },
	});
	assert.equal(activeRes.status, 200);
	const activeBody = (await activeRes.json()) as AdminDsrQueueResponse;
	assert.equal(activeBody.summary.totalActive, 4);
	assert.equal(activeBody.summary.breachedCount, 1);
	assert.equal(activeBody.summary.warning24hCount, 1);
	assert.equal(activeBody.summary.healthyCount, 2);
	assert.equal(activeBody.summary.resolvedCount, 1);
	assert.deepEqual(
		activeBody.items.map((item) => item.id),
		[
			dsrBreachedAccessId,
			dsrUrgentErasureId,
			dsrUnlinkedAccessId,
			dsrHealthyPortabilityId,
		],
	);

	// 2. Filter by requestType & search
	const filteredRes = await client.admin.privacy.dsr.$get({
		query: {
			status: "active",
			slaState: "all",
			requestType: "erasure",
			search: "budi@noctura.id",
			page: "1",
			limit: "20",
		},
	});
	assert.equal(filteredRes.status, 200);
	const filteredBody = (await filteredRes.json()) as AdminDsrQueueResponse;
	assert.equal(filteredBody.items.length, 1);
	assert.equal(filteredBody.items[0].id, dsrUrgentErasureId);

	// 3. Export encrypted JSON for portability ticket
	const exportRes = await client.admin.privacy.dsr[":id"].export.$post({
		param: { id: dsrHealthyPortabilityId },
		json: {},
	});
	assert.equal(exportRes.status, 200);
	const exportBody = (await exportRes.json()) as PortabilityExportResponse;
	assert.equal(exportBody.decryptionKey, "AdminExportPass#2026!");
	const decrypted = await decryptPortabilityPayload<{
		profile: { email: string };
	}>(exportBody.bundle, exportBody.decryptionKey);
	assert.equal(decrypted.profile.email, "alya@noctura.id");

	// 4. Export encrypted JSON for access ticket also succeeds
	const accessExportRes = await client.admin.privacy.dsr[":id"].export.$post({
		param: { id: dsrBreachedAccessId },
		json: { passphrase: "CustomPassphrase#2026" },
	});
	assert.equal(accessExportRes.status, 200);

	// 5. Export on erasure ticket -> 400 INVALID_DSR_TYPE
	const erasureExportRes = await client.admin.privacy.dsr[":id"].export.$post({
		param: { id: dsrUrgentErasureId },
		json: {},
	});
	assert.equal(erasureExportRes.status, 400);

	// 6. Export on unlinked ticket -> 409 DSR_USER_UNLINKED
	const unlinkedExportRes = await client.admin.privacy.dsr[":id"].export.$post({
		param: { id: dsrUnlinkedAccessId },
		json: {},
	});
	assert.equal(unlinkedExportRes.status, 409);

	// 7. RBAC: unauthenticated rejected 401; warehouse_staff rejected 403
	const unauthRes = await mainApp.request(
		`/api/admin/privacy/dsr/${dsrHealthyPortabilityId}/export`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: "{}",
		},
	);
	assert.equal(unauthRes.status, 401);

	const warehouseApp = new Hono().onError(errorHandler).route(
		"/api",
		createPrivacyRoute({
			service,
			dsrReadAuthMiddleware: async (c, next) => {
				c.set("user", {
					id: "00000000-0000-4000-8000-000000000444",
					role: "warehouse_staff",
					banned: false,
				} as AuthEnv["Variables"]["user"]);
				return requireRole(["cs_staff"])(c, next);
			},
		}),
	);

	const warehouseExportRes = await warehouseApp.request(
		`/api/admin/privacy/dsr/${dsrHealthyPortabilityId}/export`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: "{}",
		},
	);
	assert.equal(warehouseExportRes.status, 403);
});
