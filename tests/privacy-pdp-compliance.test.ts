import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { testClient } from "hono/testing";
import {
	buildCheckoutPayload,
	createDefaultCheckoutFormValues,
	validateCheckoutWithZod,
} from "@/components/checkout/checkout-form-config";
import { db } from "@/db";
import { dataSubjectRequests, userConsents, users } from "@/db/schema/auth";
import type { Role } from "@/lib/auth-access";
import { app as mainApp } from "@/server/app";
import {
	calculateCalendarDeadline72h,
	evaluateDsrSla,
	extractRequestAuditMetadata,
	parseRegistrationConsentsHeader,
} from "@/server/lib/privacy-helpers";
import { type AuthEnv, requireRole } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createCheckoutRoute } from "@/server/routes/checkout";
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
import { createDsrEscalationWorker } from "@/server/workers/dsr-escalation.worker";
import { checkoutInputSchema } from "@/shared/schemas/checkout";
import {
	ACTIVE_PRIVACY_POLICY_VERSION,
	type AdminDsrQueueResponse,
	type CreateDsrRequestResponse,
	type CustomerPrivacyOverviewResponse,
	type DsrEscalationSweepItem,
	type DsrEscalationSweepResponse,
	type DsrRequestDto,
	type DsrRequestType,
	OPEN_DSR_STATUSES,
	type PortabilityExportResponse,
	type RecordConsentsResponse,
	registrationConsentsSchema,
} from "@/shared/schemas/privacy";
import {
	decryptPortabilityPayload,
	encryptPortabilityPayload,
} from "@/shared/utils/privacy-crypto";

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

function createInMemoryPrivacyRepository(seed?: {
	consents?: ConsentLedgerRecord[];
	dsrRequests?: DsrRequestRecord[];
	portabilityBundle?: PortabilityDataBundle | null;
}) {
	const consents: ConsentLedgerRecord[] = [...(seed?.consents ?? [])];
	const dsrRequests: DsrRequestRecord[] = [...(seed?.dsrRequests ?? [])];
	let idCounter = 1;

	const nextUuid = () =>
		`00000000-0000-4000-8000-${String(idCounter++).padStart(12, "0")}`;

	const repository: PrivacyRepository = {
		async runInTransaction(callback) {
			return callback(repository);
		},

		async insertConsentEntries(
			entries: readonly CreateConsentLedgerPersistenceInput[],
		) {
			const inserted: ConsentLedgerRecord[] = entries.map((entry) => ({
				id: nextUuid(),
				userId: entry.userId,
				consentType: entry.consentType,
				policyVersion: entry.policyVersion,
				granted: entry.granted,
				ipAddress: entry.ipAddress,
				userAgent: entry.userAgent,
				recordedAt: entry.recordedAt,
			}));
			consents.push(...inserted);
			return inserted;
		},

		async listUserConsents(userId: string) {
			return consents
				.filter((row) => row.userId === userId)
				.reverse()
				.sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime());
		},

		async findOpenDsrByUserAndType(
			userId: string,
			requestType: DsrRequestType,
		) {
			return (
				dsrRequests.find(
					(row) =>
						row.userId === userId &&
						row.requestType === requestType &&
						(OPEN_DSR_STATUSES as readonly string[]).includes(row.status),
				) ?? null
			);
		},

		async createDsrRequest(input: CreateDsrPersistenceInput) {
			const row: DsrRequestRecord = {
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
			};
			dsrRequests.push(row);
			return row;
		},

		async listUserDsrRequests(userId: string) {
			return dsrRequests
				.filter((row) => row.userId === userId)
				.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
		},

		async listAllDsrRequestsForAdmin(): Promise<AdminDsrQueueRecord[]> {
			return dsrRequests
				.map((row) => ({
					...row,
					userName: row.userId === CUSTOMER_ID ? "Alya Kusuma" : "Test User",
					userEmail:
						row.userId === CUSTOMER_ID ? "alya@noctura.id" : "user@noctura.id",
				}))
				.sort((a, b) => a.deadlineAt.getTime() - b.deadlineAt.getTime());
		},

		async findEscalationEligibleDsrTickets(escalationCutoff: Date) {
			return dsrRequests
				.filter(
					(row) =>
						(row.status === "submitted" || row.status === "in_progress") &&
						row.deadlineAt.getTime() <= escalationCutoff.getTime() &&
						row.escalationAlertSentAt === null,
				)
				.map((row) => ({
					...row,
					userName: "Alya Kusuma",
					userEmail: "alya@noctura.id",
				}));
		},

		async markDsrEscalationAlertSent(ids: readonly string[], sentAt: Date) {
			const idSet = new Set(ids);
			for (const row of dsrRequests) {
				if (idSet.has(row.id)) {
					row.escalationAlertSentAt = sentAt;
				}
			}
		},

		async loadPortabilityData(userId: string) {
			if (seed?.portabilityBundle !== undefined) {
				return seed.portabilityBundle;
			}
			return {
				profile: {
					id: userId,
					name: "Alya Kusuma",
					email: "alya@noctura.id",
					emailVerified: true,
					phone: "081234567890",
					role: "customer",
					createdAt: new Date("2026-10-01T08:00:00.000Z"),
					updatedAt: new Date("2026-11-15T10:00:00.000Z"),
				},
				addresses: [
					{
						id: "addr-1",
						label: "Rumah",
						recipientName: "Alya Kusuma",
						recipientPhone: "081234567890",
						addressLine: "Jl. Senopati No. 88",
						rajaongkirSubdistrictId: 5779,
						rajaongkirDistrictId: 577,
						provinceName: "DKI Jakarta",
						cityName: "Jakarta Selatan",
						districtName: "Kebayoran Baru",
						subdistrictName: "Senayan",
						postalCode: "12190",
						isDefault: true,
						createdAt: new Date("2026-10-02T08:00:00.000Z"),
					},
				],
				consents: await repository.listUserConsents(userId),
				orders: [
					{
						id: "order-1",
						orderNumber: "INV-261128-TEST01",
						orderStatus: "delivered",
						paymentStatus: "paid",
						subtotalIdr: 899_000,
						discountIdr: 0,
						shippingCostIdr: 24_000,
						grandTotalIdr: 923_000,
						voucherCodeSnapshot: null,
						customerEmailSnapshot: "alya@noctura.id",
						shippingAddressSnapshot: {
							recipientName: "Alya Kusuma",
							recipientPhone: "081234567890",
							addressLine: "Jl. Senopati No. 88",
							rajaongkirSubdistrictId: 5779,
							provinceName: "DKI Jakarta",
							cityName: "Jakarta Selatan",
							districtName: "Kebayoran Baru",
							subdistrictName: "Senayan",
							postalCode: "12190",
						},
						customerNotes: null,
						paidAt: new Date("2026-11-28T03:00:00.000Z"),
						completedAt: null,
						cancelledAt: null,
						createdAt: new Date("2026-11-28T02:00:00.000Z"),
					},
				],
				orderItems: [
					{
						id: "item-1",
						orderId: "order-1",
						skuSnapshot: "NCT-LINEN-M",
						productNameSnapshot: "Architectural Linen Shirt",
						colorSnapshot: "Charcoal",
						sizeSnapshot: "M",
						unitPriceIdr: 899_000,
						quantity: 1,
						subtotalIdr: 899_000,
					},
				],
				shipments: [
					{
						id: "ship-1",
						orderId: "order-1",
						direction: "outbound",
						courierCode: "jne",
						courierService: "REG",
						awbNumber: "JNE123456789",
						shipmentStatus: "delivered",
						shippedAt: new Date("2026-11-28T09:00:00.000Z"),
						deliveredAt: new Date("2026-11-30T11:00:00.000Z"),
					},
				],
				returnRequests: [],
				dsrRequests: await repository.listUserDsrRequests(userId),
			};
		},
	};

	return { repository, consents, dsrRequests };
}

test("TASK-405: extractRequestAuditMetadata extracts CF/XFF IP and User-Agent safely", () => {
	const cfMeta = extractRequestAuditMetadata(
		new Headers({
			"cf-connecting-ip": "203.0.113.42",
			"x-forwarded-for": "198.51.100.1, 10.0.0.1",
			"user-agent": "Mozilla/5.0 NocturaClient",
		}),
	);
	assert.deepEqual(cfMeta, {
		ipAddress: "203.0.113.42",
		userAgent: "Mozilla/5.0 NocturaClient",
	});

	const xffMeta = extractRequestAuditMetadata(
		new Headers({
			"x-forwarded-for": "198.51.100.9, 172.16.0.5",
		}),
	);
	assert.equal(xffMeta.ipAddress, "198.51.100.9");
	assert.equal(xffMeta.userAgent, "unknown");

	const fallbackMeta = extractRequestAuditMetadata(null);
	assert.deepEqual(fallbackMeta, {
		ipAddress: "0.0.0.0",
		userAgent: "unknown",
	});
});

test("TASK-405: 72-hour calendar deadline and H-24h SLA state ignore weekends/holidays", () => {
	// Friday evening submission -> Monday evening deadline (exact +72 calendar hours)
	const fridayEvening = new Date("2026-12-04T18:00:00.000Z");
	const deadline = calculateCalendarDeadline72h(fridayEvening);
	assert.equal(deadline.toISOString(), "2026-12-07T18:00:00.000Z");

	const at25hLeft = new Date("2026-12-06T17:00:00.000Z");
	assert.deepEqual(
		evaluateDsrSla({ status: "submitted", deadlineAt: deadline }, at25hLeft),
		{
			remainingMs: 25 * 3_600_000,
			remainingHours: 25,
			slaState: "healthy",
			isEscalationDue: false,
		},
	);

	const at24hLeft = new Date("2026-12-06T18:00:00.000Z");
	assert.deepEqual(
		evaluateDsrSla({ status: "in_progress", deadlineAt: deadline }, at24hLeft),
		{
			remainingMs: 24 * 3_600_000,
			remainingHours: 24,
			slaState: "warning_24h",
			isEscalationDue: true,
		},
	);

	// Completed ticket never triggers escalation even past deadline
	const afterDeadline = new Date("2026-12-08T00:00:00.000Z");
	assert.equal(
		evaluateDsrSla({ status: "completed", deadlineAt: deadline }, afterDeadline)
			.slaState,
		"resolved",
	);
	assert.equal(
		evaluateDsrSla({ status: "completed", deadlineAt: deadline }, afterDeadline)
			.isEscalationDue,
		false,
	);
	assert.equal(
		evaluateDsrSla({ status: "submitted", deadlineAt: deadline }, afterDeadline)
			.slaState,
		"breached",
	);
});

test("TASK-405: registration consent header & Zod validation enforce mandatory UU PDP consents", () => {
	const rejected = parseRegistrationConsentsHeader(
		JSON.stringify({
			privacy_policy: true,
			terms: false,
			marketing_email: true,
			marketing_wa: false,
		}),
	);
	assert.equal(rejected.ok, false);

	const accepted = parseRegistrationConsentsHeader(
		JSON.stringify({
			privacy_policy: true,
			terms: true,
			marketing_email: true,
			marketing_wa: false,
			policyVersion: ACTIVE_PRIVACY_POLICY_VERSION,
		}),
	);
	assert.equal(accepted.ok, true);
	if (accepted.ok) {
		assert.equal(accepted.choices.length, 4);
		assert.equal(accepted.choices[0].consentType, "privacy_policy");
		assert.equal(accepted.choices[2].granted, true);
	}

	assert.equal(
		registrationConsentsSchema.safeParse({
			privacy_policy: false,
			terms: true,
			marketing_email: false,
			marketing_wa: false,
		}).success,
		false,
	);
});

test("TASK-405: checkoutInputSchema and buildCheckoutPayload stay backwards-compatible while supporting consents", () => {
	const savedAddressId = "11111111-1111-4111-8111-111111111111";
	const values = {
		...createDefaultCheckoutFormValues({
			defaultAddressId: savedAddressId,
			hasSavedAddresses: true,
		}),
		courierCode: "jne",
		courierService: "REG",
	};

	assert.equal(validateCheckoutWithZod(values), undefined);

	const payloadWithConsents = buildCheckoutPayload(values, {
		consents: {
			privacy_policy: true,
			terms: true,
			marketing_email: true,
			marketing_wa: false,
			policyVersion: ACTIVE_PRIVACY_POLICY_VERSION,
		},
	});
	const parsed = checkoutInputSchema.safeParse(payloadWithConsents);
	assert.equal(parsed.success, true);
});

test("TASK-405: AES-256-GCM portability encryption round-trips cleanly and rejects wrong passphrase", async () => {
	const samplePayload = {
		profile: { name: "Alya Kusuma", email: "alya@noctura.id" },
		orders: [{ orderNumber: "INV-261128-TEST01", grandTotalIdr: 923_000 }],
	};

	const bundle = await encryptPortabilityPayload(
		samplePayload,
		"NocturaSecret!2026",
		{
			exportedAt: new Date("2026-12-02T01:00:00.000Z"),
			subjectUserId: CUSTOMER_ID,
		},
	);

	assert.equal(bundle.algorithm, "AES-256-GCM");
	assert.equal(bundle.kdf, "PBKDF2-SHA256");
	assert.equal(bundle.schemaVersion, "noctura.pdp.export.v1");

	const decrypted = await decryptPortabilityPayload<typeof samplePayload>(
		bundle,
		"NocturaSecret!2026",
	);
	assert.deepEqual(decrypted, samplePayload);

	await assert.rejects(() =>
		decryptPortabilityPayload(bundle, "WrongPassphrase!"),
	);
});

test("TASK-405: Consent ledger, DSR 72h queue, duplicate guard, withdraw_consent & encrypted export via Hono RPC", async () => {
	let currentTime = new Date("2026-12-02T08:00:00.000Z");
	const submittedAlerts: DsrRequestDto[] = [];
	const escalationBatches: DsrEscalationSweepItem[][] = [];

	const { repository, consents } = createInMemoryPrivacyRepository();
	const notifier: PrivacyAlertNotifier = {
		async notifyDsrSubmitted(ticket) {
			submittedAlerts.push(ticket);
		},
		async notifyDsrEscalation(tickets) {
			escalationBatches.push([...tickets]);
		},
	};

	const service = createPrivacyService({
		repository,
		notifier,
		now: () => currentTime,
		generatePassphrase: () => "AutoPassphrase#2026!XYZ",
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

	// 1. Record consent ledger entries with client IP & User-Agent
	const consentRes = await client.privacy.consents.$post(
		{
			json: {
				source: "checkout",
				consents: [
					{ consentType: "privacy_policy", granted: true },
					{ consentType: "terms", granted: true },
					{ consentType: "marketing_email", granted: true },
					{ consentType: "marketing_wa", granted: false },
				],
			},
		},
		{
			headers: {
				"cf-connecting-ip": "203.0.113.77",
				"user-agent": "NocturaBrowser/1.0",
			},
		},
	);
	assert.equal(consentRes.status, 201);
	const consentBody = (await consentRes.json()) as RecordConsentsResponse;
	assert.equal(consentBody.recordedCount, 4);
	assert.equal(consentBody.consentSnapshot.marketing_email.granted, true);
	assert.equal(consentBody.consentSnapshot.marketing_wa.granted, false);
	assert.equal(
		consentBody.entries[0].policyVersion,
		ACTIVE_PRIVACY_POLICY_VERSION,
	);
	assert.equal(consentBody.entries[0].ipAddress, "203.0.113.77");
	assert.equal(consentBody.entries[0].userAgent, "NocturaBrowser/1.0");

	// 2. Submit DSR request (portability) -> automatic 72h calendar deadline + DPO notification
	const dsrRes = await client.privacy.requests.$post({
		json: {
			requestType: "portability",
			reason: "Mohon salinan data pribadi saya.",
		},
	});
	assert.equal(dsrRes.status, 201);
	const dsrBody = (await dsrRes.json()) as CreateDsrRequestResponse;
	assert.equal(dsrBody.request.status, "submitted");
	assert.equal(dsrBody.request.deadlineAt, "2026-12-05T08:00:00.000Z");
	assert.equal(dsrBody.request.remainingHours, 72);
	assert.equal(dsrBody.request.slaState, "healthy");
	assert.equal(submittedAlerts.length, 1);

	// 3. Duplicate active DSR of same type returns 409 Conflict
	const duplicateRes = await client.privacy.requests.$post({
		json: { requestType: "portability" },
	});
	assert.equal(duplicateRes.status, 409);

	// 4. withdraw_consent DSR also appends granted=false rows to user_consents
	currentTime = new Date("2026-12-02T08:05:00.000Z");
	const withdrawRes = await client.privacy.requests.$post({
		json: {
			requestType: "withdraw_consent",
			withdrawConsentTypes: ["marketing_email"],
		},
	});
	assert.equal(withdrawRes.status, 201);
	const withdrawBody = (await withdrawRes.json()) as CreateDsrRequestResponse;
	assert.equal(withdrawBody.withdrawnConsents?.length, 1);
	assert.equal(
		withdrawBody.withdrawnConsents?.[0].consentType,
		"marketing_email",
	);
	assert.equal(withdrawBody.withdrawnConsents?.[0].granted, false);
	assert.equal(consents.length, 5);

	// 5. Customer privacy overview reflects latest snapshot & DSR tickets
	const overviewRes = await client.privacy.$get();
	assert.equal(overviewRes.status, 200);
	const overviewBody =
		(await overviewRes.json()) as CustomerPrivacyOverviewResponse;
	assert.equal(overviewBody.consentSnapshot.marketing_email.granted, false);
	assert.equal(overviewBody.dsrRequests.length, 2);

	// 6. Export encrypted JSON portability bundle
	const exportRes = await client.privacy.exports.$post({
		json: { passphrase: "UserPassphrase!2026" },
	});
	assert.equal(exportRes.status, 200);
	const exportBody = (await exportRes.json()) as PortabilityExportResponse;
	assert.equal(exportBody.decryptionKey, undefined);
	assert.equal(exportBody.summary.orderCount, 1);
	assert.equal(exportBody.summary.addressCount, 1);
	assert.equal(exportBody.summary.consentLedgerCount, 5);

	const decrypted = await decryptPortabilityPayload<{
		profile: { email: string };
		orders: Array<{
			orderNumber: string;
			items: Array<{ skuSnapshot: string }>;
		}>;
		consents: { current: { marketing_email: { granted: boolean } } };
	}>(exportBody.bundle, "UserPassphrase!2026");

	assert.equal(decrypted.profile.email, "alya@noctura.id");
	assert.equal(decrypted.orders[0].orderNumber, "INV-261128-TEST01");
	assert.equal(decrypted.orders[0].items[0].skuSnapshot, "NCT-LINEN-M");
	assert.equal(decrypted.consents.current.marketing_email.granted, false);
	assert.equal(
		Object.hasOwn(decrypted.profile, "password"),
		false,
		"Exported profile must never leak credential secrets",
	);

	// 7. Admin/CS DSR queue monitoring endpoint
	const adminQueueRes = await client.admin.privacy.dsr.$get({
		query: { status: "active", slaState: "all", page: "1", limit: "20" },
	});
	assert.equal(adminQueueRes.status, 200);
	const adminQueueBody = (await adminQueueRes.json()) as AdminDsrQueueResponse;
	assert.equal(adminQueueBody.summary.totalActive, 2);
	assert.equal(adminQueueBody.summary.healthyCount, 2);
	assert.equal(adminQueueBody.items[0].userEmail, "alya@noctura.id");
});

test("TASK-405: H-24h escalation worker alerts only submitted/in_progress tickets inside 24h window and is idempotent", async () => {
	const currentTime = new Date("2026-12-04T20:00:00.000Z"); // 22h before Dec 5 18:00
	const escalatedBatches: DsrEscalationSweepItem[][] = [];

	const { repository, dsrRequests } = createInMemoryPrivacyRepository({
		dsrRequests: [
			{
				id: "00000000-0000-4000-8000-000000000001",
				userId: CUSTOMER_ID,
				requestType: "erasure",
				status: "submitted",
				createdAt: new Date("2026-12-02T18:00:00.000Z"),
				deadlineAt: new Date("2026-12-05T18:00:00.000Z"), // 22h left -> ESCALATE
				handledBy: null,
				requestReason: "Hapus akun",
				resolutionNotes: null,
				escalationAlertSentAt: null,
				completedAt: null,
			},
			{
				id: "00000000-0000-4000-8000-000000000002",
				userId: CUSTOMER_ID,
				requestType: "access",
				status: "in_progress",
				createdAt: new Date("2026-12-02T10:00:00.000Z"),
				deadlineAt: new Date("2026-12-05T10:00:00.000Z"), // 14h left -> ESCALATE
				handledBy: ADMIN_ID,
				requestReason: null,
				resolutionNotes: null,
				escalationAlertSentAt: null,
				completedAt: null,
			},
			{
				id: "00000000-0000-4000-8000-000000000003",
				userId: CUSTOMER_ID,
				requestType: "portability",
				status: "submitted",
				createdAt: new Date("2026-12-04T00:00:00.000Z"),
				deadlineAt: new Date("2026-12-07T00:00:00.000Z"), // 52h left -> NOT YET
				handledBy: null,
				requestReason: null,
				resolutionNotes: null,
				escalationAlertSentAt: null,
				completedAt: null,
			},
			{
				id: "00000000-0000-4000-8000-000000000004",
				userId: CUSTOMER_ID,
				requestType: "rectification",
				status: "completed",
				createdAt: new Date("2026-12-01T10:00:00.000Z"),
				deadlineAt: new Date("2026-12-04T10:00:00.000Z"), // completed -> SKIP
				handledBy: ADMIN_ID,
				requestReason: "Ganti nama",
				resolutionNotes: "Updated",
				escalationAlertSentAt: null,
				completedAt: new Date("2026-12-03T12:00:00.000Z"),
			},
		],
	});

	const service = createPrivacyService({
		repository,
		notifier: {
			async notifyDsrSubmitted() {},
			async notifyDsrEscalation(tickets) {
				escalatedBatches.push([...tickets]);
			},
		},
		now: () => currentTime,
	});

	const worker = createDsrEscalationWorker({
		privacyService: service,
		logger: { info() {}, warn() {}, error() {} },
	});

	// Dry-run finds 2 tickets without mutating escalationAlertSentAt
	const dryRunResult = await worker.run({ dryRun: true });
	assert.equal(dryRunResult.eligibleCount, 2);
	assert.equal(dryRunResult.escalatedCount, 0);
	assert.equal(escalatedBatches.length, 0);
	assert.equal(dsrRequests[0].escalationAlertSentAt, null);

	// Live run sends alert for the 2 H-24h tickets and marks escalationAlertSentAt
	const liveResult = await worker.run();
	assert.equal(liveResult.eligibleCount, 2);
	assert.equal(liveResult.escalatedCount, 2);
	assert.equal(escalatedBatches.length, 1);
	assert.deepEqual(
		escalatedBatches[0].map((t) => t.id),
		[
			"00000000-0000-4000-8000-000000000001",
			"00000000-0000-4000-8000-000000000002",
		],
	);

	// Immediate second run does not re-send duplicate escalation alerts
	const secondRun = await worker.run();
	assert.equal(secondRun.eligibleCount, 0);
	assert.equal(secondRun.escalatedCount, 0);
	assert.equal(escalatedBatches.length, 1);
});

test("TASK-405: RBAC guards reject unauthenticated callers and restrict admin DSR endpoints", async () => {
	const unauthRes = await mainApp.request("/api/privacy");
	assert.equal(unauthRes.status, 401);

	const unauthAdminRes = await mainApp.request("/api/admin/privacy/dsr");
	assert.equal(unauthAdminRes.status, 401);

	const { repository } = createInMemoryPrivacyRepository();
	const service = createPrivacyService({ repository });

	const customerOnlyApp = new Hono().onError(errorHandler).route(
		"/api",
		createPrivacyRoute({
			service,
			authMiddleware: createTestAuthMiddleware(CUSTOMER_ID, "customer"),
			dsrReadAuthMiddleware: async (c, next) => {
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

	const customerReadAdminQueue = await customerOnlyApp.request(
		"/api/admin/privacy/dsr",
	);
	assert.equal(customerReadAdminQueue.status, 403);

	const csTriggerEscalation = await customerOnlyApp.request(
		"/api/admin/privacy/dsr/check-escalations",
		{ method: "POST" },
	);
	assert.equal(csTriggerEscalation.status, 403);
});

test("TASK-405: checkoutRoute extracts request auditMeta and forwards consents to checkoutService", async () => {
	let capturedAuditMeta: unknown = null;
	let capturedConsents: unknown = null;

	const checkoutApp = new Hono().onError(errorHandler).route(
		"/api/checkout",
		createCheckoutRoute({
			authMiddleware: createTestAuthMiddleware(CUSTOMER_ID, "customer"),
			service: {
				async createCheckout(_actor, input, _idempotencyKey, auditMeta) {
					capturedAuditMeta = auditMeta;
					capturedConsents = input.consents;
					return {
						idempotentReplay: false,
						order: {
							id: "00000000-0000-4000-8000-000000000500",
							orderNumber: "INV-TEST-01",
							idempotencyKey: "idem-key-1234",
							userId: CUSTOMER_ID,
							orderStatus: "pending_payment",
							paymentStatus: "unpaid",
							subtotalIdr: 500_000,
							discountIdr: 0,
							shippingCostIdr: 20_000,
							grandTotalIdr: 520_000,
							voucherId: null,
							voucherCodeSnapshot: null,
							customerEmailSnapshot: "customer@noctura.id",
							shippingAddressSnapshot: {
								recipientName: "Alya",
								recipientPhone: "081234567890",
								addressLine: "Jl. Senopati 88",
								rajaongkirSubdistrictId: 5779,
								provinceName: "DKI Jakarta",
								cityName: "Jakarta Selatan",
								districtName: "Kebayoran Baru",
								subdistrictName: "Senayan",
								postalCode: "12190",
							},
							customerNotes: null,
							reservedUntil: "2026-12-03T08:00:00.000Z",
							createdAt: "2026-12-02T08:00:00.000Z",
							items: [],
							shipment: {
								id: "00000000-0000-4000-8000-000000000501",
								direction: "outbound",
								shipmentStatus: "preparing",
								originSubdistrictId: 5779,
								destinationSubdistrictId: 5779,
								courierCode: "jne",
								courierService: "REG",
								etd: "2-3 hari",
								actualWeightGrams: 500,
								volumetricWeightGrams: 500,
								chargeableWeightGrams: 500,
								shippingCostIdr: 20_000,
							},
							payment: null,
						},
					};
				},
			},
		}),
	);

	const res = await checkoutApp.request("/api/checkout", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"Idempotency-Key": "checkout-consent-test-123",
			"cf-connecting-ip": "203.0.113.88",
			"user-agent": "CheckoutBrowser/2.0",
		},
		body: JSON.stringify({
			addressId: "11111111-1111-4111-8111-111111111111",
			courierCode: "jne",
			courierService: "REG",
			consents: {
				privacy_policy: true,
				terms: true,
				marketing_email: true,
				marketing_wa: false,
				policyVersion: ACTIVE_PRIVACY_POLICY_VERSION,
			},
		}),
	});

	assert.equal(res.status, 201);
	assert.deepEqual(capturedAuditMeta, {
		ipAddress: "203.0.113.88",
		userAgent: "CheckoutBrowser/2.0",
	});
	assert.deepEqual(capturedConsents, {
		privacy_policy: true,
		terms: true,
		marketing_email: true,
		marketing_wa: false,
		policyVersion: ACTIVE_PRIVACY_POLICY_VERSION,
	});
});

test("TASK-405 (Live PostgreSQL): consent ledger, DSR 72h deadline, escalation sweep, and portability query round-trip", async (t) => {
	if (!process.env.DATABASE_URL) {
		t.skip("DATABASE_URL not configured");
		return;
	}

	const testUserEmail = `pdp-test-${crypto.randomUUID().slice(0, 8)}@noctura.id`;
	const [insertedUser] = await db
		.insert(users)
		.values({
			name: "PDP Integration Test User",
			email: testUserEmail,
			emailVerified: true,
			role: "customer",
		})
		.returning({ id: users.id });

	try {
		const service = createPrivacyService({
			notifier: {
				async notifyDsrSubmitted() {},
				async notifyDsrEscalation() {},
			},
		});

		const recorded = await service.recordConsents(
			insertedUser.id,
			{
				source: "registration",
				consents: [
					{ consentType: "privacy_policy", granted: true },
					{ consentType: "terms", granted: true },
					{ consentType: "marketing_email", granted: true },
					{ consentType: "marketing_wa", granted: false },
				],
			},
			{ ipAddress: "203.0.113.5", userAgent: "pg-integration-test" },
		);
		assert.equal(recorded.recordedCount, 4);

		const dsrCreated = await service.submitDsrRequest(
			insertedUser.id,
			{
				requestType: "access",
				reason: "Integration test access request",
			},
			{ ipAddress: "203.0.113.5", userAgent: "pg-integration-test" },
		);
		const createdMs = new Date(dsrCreated.request.createdAt).getTime();
		const deadlineMs = new Date(dsrCreated.request.deadlineAt).getTime();
		assert.equal(deadlineMs - createdMs, 72 * 3_600_000);

		const exported = await service.exportCustomerDataPortability(
			insertedUser.id,
			{},
		);
		assert.ok(exported.decryptionKey);
		const decrypted = await decryptPortabilityPayload<{
			profile: { email: string };
			consents: { ledger: Array<{ consentType: string }> };
			dsrRequests: Array<{ id: string }>;
		}>(exported.bundle, exported.decryptionKey);
		assert.equal(decrypted.profile.email, testUserEmail);
		assert.equal(decrypted.consents.ledger.length, 4);
		assert.equal(decrypted.dsrRequests.length, 1);

		const sweepDryRun: DsrEscalationSweepResponse =
			await service.runSlaEscalationCheck({ dryRun: true });
		assert.equal(sweepDryRun.dryRun, true);
	} finally {
		await db
			.delete(dataSubjectRequests)
			.where(eq(dataSubjectRequests.userId, insertedUser.id));
		await db
			.delete(userConsents)
			.where(eq(userConsents.userId, insertedUser.id));
		await db.delete(users).where(eq(users.id, insertedUser.id));
	}
});
