import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { eq, inArray } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { testClient } from "hono/testing";
import { db } from "@/db";
import {
	accounts,
	dataSubjectRequests,
	sessions,
	userAddresses,
	userConsents,
	users,
} from "@/db/schema/auth";
import { payments, shipments } from "@/db/schema/logistics";
import { orders, type ShippingAddressSnapshot } from "@/db/schema/orders";
import { auth } from "@/lib/auth";
import type { Role } from "@/lib/auth-access";
import { app as mainApp } from "@/server/app";
import {
	ANONYMIZED_USER_NAME,
	buildAnonymizedEmail,
	evaluateOrderMaskingEligibility,
	isAnonymizedEmail,
	isShippingAddressSnapshotMasked,
	maskShippingAddressSnapshot,
	REDACTED_SNAPSHOT_VALUE,
} from "@/server/lib/anonymization-helpers";
import { type AuthEnv, requireRole } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createAdminPrivacyRoute } from "@/server/routes/admin-privacy";
import { createAnonymizationService } from "@/server/services/anonymization.service";
import type {
	AnonymizationOrderRecord,
	AnonymizationRepository,
	AnonymizationUserRecord,
	DeletedPersonalAuthCounts,
} from "@/server/types/anonymization";
import type {
	AdminDsrQueueRecord,
	DsrRequestRecord,
} from "@/server/types/privacy";
import {
	ACTIVE_PRIVACY_POLICY_VERSION,
	type AnonymizeAccountResponse,
	type DsrStatus,
	type MaskExpiredOrdersResponse,
	OPEN_DSR_STATUSES,
	type UpdateAdminDsrResponse,
} from "@/shared/schemas/privacy";

const CUSTOMER_ID = "00000000-0000-4000-8000-000000000701";
const CS_STAFF_ID = "00000000-0000-4000-8000-000000000702";
const ADMIN_ID = "00000000-0000-4000-8000-000000000703";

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
			deletedAt: null,
			createdAt: new Date(),
			updatedAt: new Date(),
		} as unknown as AuthEnv["Variables"]["user"]);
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

function buildSnapshot(
	overrides: Partial<ShippingAddressSnapshot> = {},
): ShippingAddressSnapshot {
	return {
		recipientName: "Alya Prameswari",
		recipientPhone: "081298765432",
		addressLine: "Jl. Senopati No. 88 RT 02 RW 05",
		rajaongkirSubdistrictId: 5779,
		rajaongkirDistrictId: 511,
		provinceName: "DKI Jakarta",
		cityName: "Jakarta Selatan",
		districtName: "Kebayoran Baru",
		subdistrictName: "Senayan",
		postalCode: "12190",
		pinPointLat: -6.229728,
		pinPointLng: 106.807785,
		...overrides,
	};
}

function createInMemoryAnonymizationRepository(seed?: {
	users?: AnonymizationUserRecord[];
	dsrRequests?: DsrRequestRecord[];
	orders?: AnonymizationOrderRecord[];
	returnRequestUserIds?: string[];
	authCounts?: Partial<DeletedPersonalAuthCounts>;
}) {
	const userRows = new Map<string, AnonymizationUserRecord>(
		(seed?.users ?? []).map((u) => [u.id, { ...u }]),
	);
	const dsrRows = new Map<string, DsrRequestRecord>(
		(seed?.dsrRequests ?? []).map((d) => [d.id, { ...d }]),
	);
	const orderRows = new Map<string, AnonymizationOrderRecord>(
		(seed?.orders ?? []).map((o) => [o.id, { ...o }]),
	);
	const returnUserIds = [...(seed?.returnRequestUserIds ?? [])];

	const toAdminRecord = (row: DsrRequestRecord): AdminDsrQueueRecord => {
		const user = row.userId ? userRows.get(row.userId) : null;
		return {
			...row,
			userName: user?.name ?? null,
			userEmail: user?.email ?? null,
		};
	};

	const repository: AnonymizationRepository = {
		async runInTransaction(callback) {
			return callback(repository);
		},

		async findUserByIdForUpdate(userId) {
			const row = userRows.get(userId);
			return row ? { ...row } : null;
		},

		async findDsrById(dsrId) {
			const row = dsrRows.get(dsrId);
			return row ? toAdminRecord(row) : null;
		},

		async findOpenErasureDsrByUserId(userId) {
			return [...dsrRows.values()].filter(
				(row) =>
					row.userId === userId &&
					row.requestType === "erasure" &&
					(OPEN_DSR_STATUSES as readonly string[]).includes(row.status),
			);
		},

		async listOrdersForUserAnonymization(userId) {
			return [...orderRows.values()]
				.filter((o) => o.userId === userId)
				.map((o) => ({ ...o }));
		},

		async listUnlinkedMaskCandidateOrders() {
			return [...orderRows.values()]
				.filter(
					(o) =>
						o.userId === null &&
						["completed", "delivered", "returned", "cancelled"].includes(
							o.orderStatus,
						) &&
						!isShippingAddressSnapshotMasked(o.shippingAddressSnapshot),
				)
				.map((o) => ({ ...o }));
		},

		async unlinkOrderUserAndOptionallyMask(input) {
			const existing = orderRows.get(input.orderId);
			if (!existing) return;
			orderRows.set(input.orderId, {
				...existing,
				userId: null,
				...(input.maskPii && input.maskedAddressSnapshot && input.maskedEmail
					? {
							shippingAddressSnapshot: input.maskedAddressSnapshot,
							customerEmailSnapshot: input.maskedEmail,
							customerNotes: null,
						}
					: {}),
			});
		},

		async maskHistoricalOrder(input) {
			const existing = orderRows.get(input.orderId);
			if (!existing) return;
			orderRows.set(input.orderId, {
				...existing,
				shippingAddressSnapshot: input.maskedAddressSnapshot,
				customerEmailSnapshot: input.maskedEmail,
				customerNotes: null,
			});
		},

		async unlinkReturnRequestsByUserId(userId) {
			let count = 0;
			for (let i = 0; i < returnUserIds.length; i += 1) {
				if (returnUserIds[i] === userId) {
					returnUserIds[i] = "";
					count += 1;
				}
			}
			return count;
		},

		async deleteUserPersonalAuthData() {
			return {
				deletedSessionsCount: seed?.authCounts?.deletedSessionsCount ?? 2,
				deletedAccountsCount: seed?.authCounts?.deletedAccountsCount ?? 1,
				deletedAddressesCount: seed?.authCounts?.deletedAddressesCount ?? 3,
				deletedCartsCount: seed?.authCounts?.deletedCartsCount ?? 1,
				deletedWishlistsCount: seed?.authCounts?.deletedWishlistsCount ?? 4,
				deletedVerificationsCount:
					seed?.authCounts?.deletedVerificationsCount ?? 1,
			};
		},

		async pseudonymizeUserRow(input) {
			const existing = userRows.get(input.userId);
			if (!existing) return;
			userRows.set(input.userId, {
				...existing,
				name: input.anonymizedName,
				email: input.anonymizedEmail,
				phone: null,
				image: null,
				banned: true,
				deletedAt: input.deletedAt,
			});
		},

		async completeDsrTickets(input) {
			const result: AdminDsrQueueRecord[] = [];
			for (const id of input.ids) {
				const existing = dsrRows.get(id);
				if (!existing) continue;
				const updated: DsrRequestRecord = {
					...existing,
					status: "completed",
					handledBy: input.handledBy,
					resolutionNotes: input.resolutionNotes,
					completedAt: input.completedAt,
				};
				dsrRows.set(id, updated);
				result.push(toAdminRecord(updated));
			}
			return result;
		},

		async updateDsrStatus(input) {
			const existing = dsrRows.get(input.dsrId);
			if (!existing) return null;
			const updated: DsrRequestRecord = {
				...existing,
				status: input.status as DsrStatus,
				handledBy: input.handledBy,
				resolutionNotes: input.resolutionNotes ?? existing.resolutionNotes,
				completedAt: input.completedAt ?? existing.completedAt,
			};
			dsrRows.set(input.dsrId, updated);
			return toAdminRecord(updated);
		},
	};

	return { repository, userRows, dsrRows, orderRows };
}

test("TASK-406: evaluateOrderMaskingEligibility enforces H+7 return window, open RMA guard, and accounting settlement", () => {
	const now = new Date("2026-12-10T10:00:00.000Z");

	// Past H+7 (10 days ago) and delivered + paid -> eligible
	assert.deepEqual(
		evaluateOrderMaskingEligibility(
			{
				orderStatus: "delivered",
				paymentStatus: "paid",
				outboundDeliveredAt: new Date("2026-11-30T09:59:59.000Z"),
				hasOpenRma: false,
			},
			now,
		),
		{ eligible: true, reason: "eligible" },
	);

	// Inside H+7 (5 days ago) -> NOT eligible
	assert.deepEqual(
		evaluateOrderMaskingEligibility(
			{
				orderStatus: "delivered",
				paymentStatus: "paid",
				outboundDeliveredAt: new Date("2026-12-05T10:00:00.000Z"),
				hasOpenRma: false,
			},
			now,
		),
		{ eligible: false, reason: "within_return_window" },
	);

	// Past H+7 BUT has an open RMA -> NOT eligible
	assert.deepEqual(
		evaluateOrderMaskingEligibility(
			{
				orderStatus: "delivered",
				paymentStatus: "paid",
				outboundDeliveredAt: new Date("2026-11-25T10:00:00.000Z"),
				hasOpenRma: true,
			},
			now,
		),
		{ eligible: false, reason: "open_rma" },
	);

	// Delivered without delivery timestamp -> NOT eligible
	assert.deepEqual(
		evaluateOrderMaskingEligibility(
			{
				orderStatus: "delivered",
				paymentStatus: "paid",
				outboundDeliveredAt: null,
				hasOpenRma: false,
			},
			now,
		),
		{ eligible: false, reason: "missing_delivery_timestamp" },
	);

	// Completed inside H+7 -> NOT eligible
	assert.deepEqual(
		evaluateOrderMaskingEligibility(
			{
				orderStatus: "completed",
				paymentStatus: "paid",
				outboundDeliveredAt: new Date("2026-12-06T10:00:00.000Z"),
				hasOpenRma: false,
			},
			now,
		),
		{ eligible: false, reason: "within_return_window" },
	);

	// Completed past H+7 -> eligible
	assert.deepEqual(
		evaluateOrderMaskingEligibility(
			{
				orderStatus: "completed",
				paymentStatus: "paid",
				outboundDeliveredAt: new Date("2026-12-01T10:00:00.000Z"),
				hasOpenRma: false,
			},
			now,
		),
		{ eligible: true, reason: "eligible" },
	);

	// Active shipping / packing -> NOT eligible
	assert.deepEqual(
		evaluateOrderMaskingEligibility(
			{
				orderStatus: "shipped",
				paymentStatus: "paid",
				outboundDeliveredAt: null,
				hasOpenRma: false,
			},
			now,
		),
		{ eligible: false, reason: "active_order_lifecycle" },
	);

	// Cancelled expired -> eligible; cancelled while paid (refund pending) -> NOT eligible
	assert.deepEqual(
		evaluateOrderMaskingEligibility(
			{
				orderStatus: "cancelled",
				paymentStatus: "expired",
				outboundDeliveredAt: null,
				hasOpenRma: false,
			},
			now,
		),
		{ eligible: true, reason: "eligible" },
	);
	assert.deepEqual(
		evaluateOrderMaskingEligibility(
			{
				orderStatus: "cancelled",
				paymentStatus: "paid",
				outboundDeliveredAt: null,
				hasOpenRma: false,
			},
			now,
		),
		{ eligible: false, reason: "unsettled_payment" },
	);
});

test("TASK-406: maskShippingAddressSnapshot scrubs PII while retaining region & postalCode for UU KUP audit", () => {
	const original = buildSnapshot();
	assert.equal(isShippingAddressSnapshotMasked(original), false);

	const masked = maskShippingAddressSnapshot(original);
	assert.equal(masked.recipientName, REDACTED_SNAPSHOT_VALUE);
	assert.equal(masked.recipientPhone, REDACTED_SNAPSHOT_VALUE);
	assert.equal(masked.addressLine, REDACTED_SNAPSHOT_VALUE);
	assert.equal(masked.pinPointLat, null);
	assert.equal(masked.pinPointLng, null);

	// Retained regional audit attributes
	assert.equal(masked.provinceName, "DKI Jakarta");
	assert.equal(masked.cityName, "Jakarta Selatan");
	assert.equal(masked.districtName, "Kebayoran Baru");
	assert.equal(masked.subdistrictName, "Senayan");
	assert.equal(masked.postalCode, "12190");
	assert.equal(masked.rajaongkirSubdistrictId, 5779);
	assert.equal(isShippingAddressSnapshotMasked(masked), true);
});

test("TASK-406: adminPrivacyRoute executes controlled anonymization, preserves orders, masks post-H+7, and sweeps deferred orders", async () => {
	let currentTime = new Date("2026-12-10T10:00:00.000Z");
	const dsrId = "00000000-0000-4000-8000-000000000801";
	const accessDsrId = "00000000-0000-4000-8000-000000000802";
	const pastOrderId = "00000000-0000-4000-8000-000000000901";
	const activeWindowOrderId = "00000000-0000-4000-8000-000000000902";

	const { repository, userRows, dsrRows, orderRows } =
		createInMemoryAnonymizationRepository({
			users: [
				{
					id: CUSTOMER_ID,
					name: "Alya Prameswari",
					email: "alya@noctura.id",
					phone: "081298765432",
					image: "https://ik.imagekit.io/noctura/avatar.jpg",
					role: "customer",
					banned: false,
					deletedAt: null,
				},
			],
			dsrRequests: [
				{
					id: dsrId,
					userId: CUSTOMER_ID,
					requestType: "erasure",
					status: "submitted",
					deadlineAt: new Date("2026-12-13T10:00:00.000Z"),
					handledBy: null,
					requestReason: "Mohon hapus akun saya",
					resolutionNotes: null,
					escalationAlertSentAt: null,
					createdAt: new Date("2026-12-10T10:00:00.000Z"),
					completedAt: null,
				},
				{
					id: accessDsrId,
					userId: CUSTOMER_ID,
					requestType: "access",
					status: "submitted",
					deadlineAt: new Date("2026-12-13T10:00:00.000Z"),
					handledBy: null,
					requestReason: "Cek data",
					resolutionNotes: null,
					escalationAlertSentAt: null,
					createdAt: new Date("2026-12-10T10:00:00.000Z"),
					completedAt: null,
				},
			],
			orders: [
				{
					id: pastOrderId,
					orderNumber: "INV-261125-OLD01",
					userId: CUSTOMER_ID,
					orderStatus: "completed",
					paymentStatus: "paid",
					customerEmailSnapshot: "alya@noctura.id",
					shippingAddressSnapshot: buildSnapshot(),
					customerNotes: "Hubungi satpam pak Budi",
					paidAt: new Date("2026-11-25T10:00:00.000Z"),
					completedAt: new Date("2026-12-03T10:00:00.000Z"),
					cancelledAt: null,
					outboundDeliveredAt: new Date("2026-11-28T10:00:00.000Z"), // > 7 days ago
					hasOpenRma: false,
				},
				{
					id: activeWindowOrderId,
					orderNumber: "INV-261207-NEW02",
					userId: CUSTOMER_ID,
					orderStatus: "delivered",
					paymentStatus: "paid",
					customerEmailSnapshot: "alya@noctura.id",
					shippingAddressSnapshot: buildSnapshot({
						recipientPhone: "081200001111",
						addressLine: "Jl. Kemang Raya No. 12",
					}),
					customerNotes: "Titip lobi",
					paidAt: new Date("2026-12-05T10:00:00.000Z"),
					completedAt: null,
					cancelledAt: null,
					outboundDeliveredAt: new Date("2026-12-07T10:00:00.000Z"), // 3 days ago (inside H+7)
					hasOpenRma: false,
				},
			],
			returnRequestUserIds: [CUSTOMER_ID],
		});

	const service = createAnonymizationService({
		repository,
		now: () => currentTime,
	});

	const adminApp = new Hono().onError(errorHandler).route(
		"/api",
		createAdminPrivacyRoute({
			service,
			dsrStaffAuthMiddleware: createTestAuthMiddleware(CS_STAFF_ID, "cs_staff"),
			adminAuthMiddleware: createTestAuthMiddleware(ADMIN_ID, "admin"),
		}),
	);

	const client = testClient(adminApp).api;

	// 1. Generic PATCH cannot mark an 'erasure' ticket as completed without anonymizing
	const blockedCompleteRes = await client.admin.privacy.dsr[":id"].$patch({
		param: { id: dsrId },
		json: { status: "completed" },
	});
	assert.equal(blockedCompleteRes.status, 400);

	// 2. CS staff can update non-erasure ticket status
	const updateAccessRes = await client.admin.privacy.dsr[":id"].$patch({
		param: { id: accessDsrId },
		json: { status: "in_progress", resolutionNotes: "Sedang disiapkan" },
	});
	assert.equal(updateAccessRes.status, 200);
	const updateAccessBody =
		(await updateAccessRes.json()) as UpdateAdminDsrResponse;
	assert.equal(updateAccessBody.request.status, "in_progress");

	// 3. Execute anonymization via DSR ticket
	const anonRes = await client.admin.privacy.dsr[":id"].anonymizations.$post({
		param: { id: dsrId },
		json: { resolutionNotes: "Terverifikasi oleh DPO" },
	});
	assert.equal(anonRes.status, 200);
	const anonBody = (await anonRes.json()) as AnonymizeAccountResponse;

	const expectedEmail = buildAnonymizedEmail(CUSTOMER_ID);
	assert.equal(anonBody.userId, CUSTOMER_ID);
	assert.equal(anonBody.anonymizedEmail, expectedEmail);
	assert.equal(anonBody.dsrTicket?.status, "completed");
	assert.equal(anonBody.audit.unlinkedOrdersCount, 2);
	assert.equal(anonBody.audit.maskedOrdersCount, 1);
	assert.equal(anonBody.audit.retainedUnmaskedOrdersCount, 1);
	assert.equal(anonBody.audit.unlinkedReturnRequestsCount, 1);

	// User row scrubbed
	const updatedUser = userRows.get(CUSTOMER_ID);
	assert.equal(updatedUser?.name, ANONYMIZED_USER_NAME);
	assert.equal(updatedUser?.email, expectedEmail);
	assert.equal(updatedUser?.phone, null);
	assert.equal(updatedUser?.image, null);
	assert.equal(updatedUser?.banned, true);
	assert.ok(updatedUser?.deletedAt);

	// Past H+7 order unlinked AND masked (regional fields intact)
	const pastOrder = orderRows.get(pastOrderId);
	assert.equal(pastOrder?.userId, null);
	assert.equal(pastOrder?.customerEmailSnapshot, expectedEmail);
	assert.equal(pastOrder?.customerNotes, null);
	assert.equal(
		pastOrder?.shippingAddressSnapshot.recipientPhone,
		REDACTED_SNAPSHOT_VALUE,
	);
	assert.equal(
		pastOrder?.shippingAddressSnapshot.addressLine,
		REDACTED_SNAPSHOT_VALUE,
	);
	assert.equal(pastOrder?.shippingAddressSnapshot.cityName, "Jakarta Selatan");
	assert.equal(pastOrder?.shippingAddressSnapshot.postalCode, "12190");

	// In-window H+7 order unlinked BUT shipping snapshot preserved
	const activeOrder = orderRows.get(activeWindowOrderId);
	assert.equal(activeOrder?.userId, null);
	assert.equal(
		activeOrder?.shippingAddressSnapshot.recipientPhone,
		"081200001111",
	);
	assert.equal(
		activeOrder?.shippingAddressSnapshot.addressLine,
		"Jl. Kemang Raya No. 12",
	);

	// DSR resolutionNotes must never leak original PII
	const completedDsr = dsrRows.get(dsrId);
	assert.equal(completedDsr?.status, "completed");
	assert.equal(
		completedDsr?.resolutionNotes?.includes("alya@noctura.id"),
		false,
	);
	assert.equal(completedDsr?.resolutionNotes?.includes("081298765432"), false);

	// 4. Re-executing anonymization returns 409 Conflict
	const secondAnonRes = await client.admin.privacy.users[
		":userId"
	].anonymize.$post({
		param: { userId: CUSTOMER_ID },
		json: {},
	});
	assert.equal(secondAnonRes.status, 409);

	// 5. Self-anonymization is rejected with 400
	const selfAnonRes = await client.admin.privacy.users[
		":userId"
	].anonymize.$post({
		param: { userId: ADMIN_ID },
		json: {},
	});
	assert.equal(selfAnonRes.status, 400);

	// 6. Advance clock 6 days (Dec 16 -> activeWindowOrder is now past H+7) and run deferred sweep
	currentTime = new Date("2026-12-16T10:00:00.000Z");
	const drySweepRes = await client.admin.privacy.orders["mask-expired"].$post({
		json: { dryRun: true },
	});
	assert.equal(drySweepRes.status, 200);
	const drySweepBody = (await drySweepRes.json()) as MaskExpiredOrdersResponse;
	assert.equal(drySweepBody.maskedCount, 1);
	assert.deepEqual(drySweepBody.maskedOrderNumbers, ["INV-261207-NEW02"]);

	const liveSweepRes = await client.admin.privacy.orders["mask-expired"].$post({
		json: { dryRun: false },
	});
	assert.equal(liveSweepRes.status, 200);
	const liveSweepBody =
		(await liveSweepRes.json()) as MaskExpiredOrdersResponse;
	assert.equal(liveSweepBody.maskedCount, 1);

	const newlyMaskedOrder = orderRows.get(activeWindowOrderId);
	assert.equal(
		newlyMaskedOrder?.shippingAddressSnapshot.recipientPhone,
		REDACTED_SNAPSHOT_VALUE,
	);
	assert.equal(
		isAnonymizedEmail(newlyMaskedOrder?.customerEmailSnapshot),
		true,
	);
});

test("TASK-406: RBAC guards block unauthenticated, customer, and cs_staff from admin anonymization endpoints", async () => {
	const unauthRes = await mainApp.request(
		`/api/admin/privacy/users/${CUSTOMER_ID}/anonymize`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: "{}",
		},
	);
	assert.equal(unauthRes.status, 401);

	const { repository } = createInMemoryAnonymizationRepository();
	const service = createAnonymizationService({ repository });

	const restrictedApp = new Hono().onError(errorHandler).route(
		"/api",
		createAdminPrivacyRoute({
			service,
			dsrStaffAuthMiddleware: async (c, next) => {
				c.set("user", {
					id: CUSTOMER_ID,
					role: "customer",
					banned: false,
				} as AuthEnv["Variables"]["user"]);
				return requireRole(["cs_staff"])(c, next);
			},
			adminAuthMiddleware: async (c, next) => {
				c.set("user", {
					id: CS_STAFF_ID,
					role: "cs_staff",
					banned: false,
				} as AuthEnv["Variables"]["user"]);
				return requireRole(["admin"])(c, next);
			},
		}),
	);

	const customerPatchRes = await restrictedApp.request(
		`/api/admin/privacy/dsr/${CUSTOMER_ID}`,
		{
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ status: "in_progress" }),
		},
	);
	assert.equal(customerPatchRes.status, 403);

	const csAnonymizeRes = await restrictedApp.request(
		`/api/admin/privacy/users/${CUSTOMER_ID}/anonymize`,
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: "{}",
		},
	);
	assert.equal(csAnonymizeRes.status, 403);

	const csMaskSweepRes = await restrictedApp.request(
		"/api/admin/privacy/orders/mask-expired",
		{
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ dryRun: true }),
		},
	);
	assert.equal(csMaskSweepRes.status, 403);
});

test("TASK-406 (Live PostgreSQL + Better Auth): anonymizeUserAccount retains 10-year orders/payments, scrubs PII, and Better Auth rejects login", async (t) => {
	if (!process.env.DATABASE_URL) {
		t.skip("DATABASE_URL not configured");
		return;
	}

	const uniqueSuffix = crypto.randomUUID().slice(0, 8);
	const rawEmail = `kup-test-${uniqueSuffix}@noctura.id`;
	const rawPassword = `NocturaTest!${uniqueSuffix}`;
	const consentHeader = JSON.stringify({
		privacy_policy: true,
		terms: true,
		marketing_email: false,
		marketing_wa: false,
		policyVersion: ACTIVE_PRIVACY_POLICY_VERSION,
	});

	const signUpResult = await auth.api.signUpEmail({
		body: {
			name: "Siti Rahmawati",
			email: rawEmail,
			password: rawPassword,
		},
		headers: new Headers({
			"x-privacy-consents": consentHeader,
			"cf-connecting-ip": "203.0.113.44",
			"user-agent": "kup-integration-test",
		}),
	});

	const userId = signUpResult.user.id;
	const createdOrderIds: string[] = [];

	try {
		await db
			.update(users)
			.set({
				emailVerified: true,
				phone: "081234567899",
				image: "https://ik.imagekit.io/noctura/users/siti.jpg",
			})
			.where(eq(users.id, userId));

		// Confirm user can sign in BEFORE anonymization
		const preSignInRes = await mainApp.request("/api/auth/sign-in/email", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ email: rawEmail, password: rawPassword }),
		});
		assert.equal(
			preSignInRes.status,
			200,
			"Active verified user must be able to log in prior to anonymization",
		);

		// Seed personal address
		await db.insert(userAddresses).values({
			userId,
			label: "Rumah",
			recipientName: "Siti Rahmawati",
			recipientPhone: "081234567899",
			addressLine: "Jl. Kemang Selatan VIII No. 19",
			rajaongkirSubdistrictId: 5779,
			provinceName: "DKI Jakarta",
			cityName: "Jakarta Selatan",
			districtName: "Mampang Prapatan",
			subdistrictName: "Bangka",
			postalCode: "12730",
			isDefault: true,
		});

		// Seed 2 orders: 1 completed > H+7, 1 delivered inside H+7
		const now = new Date();
		const tenDaysAgo = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
		const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

		const [oldOrder] = await db
			.insert(orders)
			.values({
				orderNumber: `INV-KUP-OLD-${uniqueSuffix}`,
				userId,
				orderStatus: "completed",
				paymentStatus: "paid",
				subtotalIdr: 450_000,
				discountIdr: 0,
				shippingCostIdr: 22_000,
				grandTotalIdr: 472_000,
				customerEmailSnapshot: rawEmail,
				shippingAddressSnapshot: buildSnapshot({
					recipientName: "Siti Rahmawati",
					recipientPhone: "081234567899",
					addressLine: "Jl. Kemang Selatan VIII No. 19",
					provinceName: "DKI Jakarta",
					cityName: "Jakarta Selatan",
					postalCode: "12730",
				}),
				customerNotes: "Kirim sore",
				reservedUntil: tenDaysAgo,
				paidAt: tenDaysAgo,
				completedAt: twoDaysAgo,
			})
			.returning({ id: orders.id });
		createdOrderIds.push(oldOrder.id);

		const [recentOrder] = await db
			.insert(orders)
			.values({
				orderNumber: `INV-KUP-NEW-${uniqueSuffix}`,
				userId,
				orderStatus: "delivered",
				paymentStatus: "paid",
				subtotalIdr: 300_000,
				discountIdr: 0,
				shippingCostIdr: 18_000,
				grandTotalIdr: 318_000,
				customerEmailSnapshot: rawEmail,
				shippingAddressSnapshot: buildSnapshot({
					recipientName: "Siti Rahmawati",
					recipientPhone: "081234567899",
					addressLine: "Jl. Kemang Selatan VIII No. 19",
					postalCode: "12730",
				}),
				reservedUntil: twoDaysAgo,
				paidAt: twoDaysAgo,
			})
			.returning({ id: orders.id });
		createdOrderIds.push(recentOrder.id);

		await db.insert(shipments).values([
			{
				orderId: oldOrder.id,
				direction: "outbound",
				originSubdistrictId: 5779,
				destinationSubdistrictId: 5779,
				courierCode: "jne",
				courierService: "REG",
				actualWeightGrams: 500,
				volumetricWeightGrams: 500,
				chargeableWeightGrams: 500,
				shippingCostIdr: 22_000,
				shipmentStatus: "delivered",
				deliveredAt: tenDaysAgo,
			},
			{
				orderId: recentOrder.id,
				direction: "outbound",
				originSubdistrictId: 5779,
				destinationSubdistrictId: 5779,
				courierCode: "jne",
				courierService: "REG",
				actualWeightGrams: 400,
				volumetricWeightGrams: 400,
				chargeableWeightGrams: 400,
				shippingCostIdr: 18_000,
				shipmentStatus: "delivered",
				deliveredAt: twoDaysAgo,
			},
		]);

		await db.insert(payments).values([
			{
				orderId: oldOrder.id,
				midtransOrderId: `INV-KUP-OLD-${uniqueSuffix}-A1`,
				snapToken: `snap-old-${uniqueSuffix}`,
				snapRedirectUrl: "https://app.sandbox.midtrans.com/snap/v2/vtweb/test",
				grossAmountIdr: 472_000,
				midtransStatus: "settlement",
				expiresAt: tenDaysAgo,
				settledAt: tenDaysAgo,
			},
			{
				orderId: recentOrder.id,
				midtransOrderId: `INV-KUP-NEW-${uniqueSuffix}-A1`,
				snapToken: `snap-new-${uniqueSuffix}`,
				snapRedirectUrl: "https://app.sandbox.midtrans.com/snap/v2/vtweb/test",
				grossAmountIdr: 318_000,
				midtransStatus: "settlement",
				expiresAt: twoDaysAgo,
				settledAt: twoDaysAgo,
			},
		]);

		const [erasureTicket] = await db
			.insert(dataSubjectRequests)
			.values({
				userId,
				requestType: "erasure",
				status: "submitted",
				deadlineAt: new Date(now.getTime() + 72 * 3_600_000),
				requestReason: "Hapus akun saya sesuai UU PDP",
			})
			.returning({ id: dataSubjectRequests.id });

		// Execute anonymization
		const service = createAnonymizationService();
		const result = await service.anonymizeUserAccount(userId, {
			dsrRequestId: erasureTicket.id,
		});

		const expectedAnonEmail = buildAnonymizedEmail(userId);
		assert.equal(result.anonymizedEmail, expectedAnonEmail);
		assert.equal(result.audit.unlinkedOrdersCount, 2);
		assert.equal(result.audit.maskedOrdersCount, 1);
		assert.equal(result.audit.retainedUnmaskedOrdersCount, 1);
		assert.equal(result.dsrTicket?.status, "completed");

		// Verify users PII permanently scrubbed
		const [scrubbedUser] = await db
			.select()
			.from(users)
			.where(eq(users.id, userId))
			.limit(1);
		assert.equal(scrubbedUser.name, ANONYMIZED_USER_NAME);
		assert.equal(scrubbedUser.email, expectedAnonEmail);
		assert.equal(scrubbedUser.phone, null);
		assert.equal(scrubbedUser.image, null);
		assert.equal(scrubbedUser.banned, true);
		assert.ok(scrubbedUser.deletedAt);

		// Verify sessions, accounts, and user_addresses are empty
		const [remainingSessions, remainingAccounts, remainingAddresses] =
			await Promise.all([
				db.select().from(sessions).where(eq(sessions.userId, userId)),
				db.select().from(accounts).where(eq(accounts.userId, userId)),
				db.select().from(userAddresses).where(eq(userAddresses.userId, userId)),
			]);
		assert.equal(remainingSessions.length, 0);
		assert.equal(remainingAccounts.length, 0);
		assert.equal(remainingAddresses.length, 0);

		// Verify orders & payments remain intact for 10-year UU KUP retention
		const persistedOrders = await db
			.select()
			.from(orders)
			.where(inArray(orders.id, createdOrderIds));
		assert.equal(persistedOrders.length, 2);
		const persistedOld = persistedOrders.find((o) => o.id === oldOrder.id);
		const persistedNew = persistedOrders.find((o) => o.id === recentOrder.id);
		assert.equal(persistedOld?.userId, null);
		assert.equal(persistedOld?.grandTotalIdr, 472_000);
		assert.equal(
			persistedOld?.shippingAddressSnapshot.recipientPhone,
			REDACTED_SNAPSHOT_VALUE,
		);
		assert.equal(
			persistedOld?.shippingAddressSnapshot.addressLine,
			REDACTED_SNAPSHOT_VALUE,
		);
		assert.equal(
			persistedOld?.shippingAddressSnapshot.provinceName,
			"DKI Jakarta",
		);
		assert.equal(persistedOld?.shippingAddressSnapshot.postalCode, "12730");

		assert.equal(persistedNew?.userId, null);
		assert.equal(persistedNew?.grandTotalIdr, 318_000);
		assert.equal(
			persistedNew?.shippingAddressSnapshot.recipientPhone,
			"081234567899",
		);

		const persistedPayments = await db
			.select()
			.from(payments)
			.where(inArray(payments.orderId, createdOrderIds));
		assert.equal(persistedPayments.length, 2);

		// Verify Better Auth rejects login with original email AND anonymized email
		const postSignInOriginalRes = await mainApp.request(
			"/api/auth/sign-in/email",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ email: rawEmail, password: rawPassword }),
			},
		);
		assert.ok(
			postSignInOriginalRes.status >= 400 && postSignInOriginalRes.status < 500,
			`Expected 4xx rejection for original email login, got ${postSignInOriginalRes.status}`,
		);

		const postSignInAnonRes = await mainApp.request("/api/auth/sign-in/email", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				email: expectedAnonEmail,
				password: rawPassword,
			}),
		});
		assert.equal(
			postSignInAnonRes.status,
			403,
			"Anonymized email login must be rejected with 403 Forbidden by Better Auth hook",
		);
	} finally {
		if (createdOrderIds.length > 0) {
			await db
				.delete(payments)
				.where(inArray(payments.orderId, createdOrderIds));
			await db
				.delete(shipments)
				.where(inArray(shipments.orderId, createdOrderIds));
			await db.delete(orders).where(inArray(orders.id, createdOrderIds));
		}
		await db
			.delete(dataSubjectRequests)
			.where(eq(dataSubjectRequests.userId, userId));
		await db.delete(userConsents).where(eq(userConsents.userId, userId));
		await db.delete(userAddresses).where(eq(userAddresses.userId, userId));
		await db.delete(sessions).where(eq(sessions.userId, userId));
		await db.delete(accounts).where(eq(accounts.userId, userId));
		await db.delete(users).where(eq(users.id, userId));
	}
});
