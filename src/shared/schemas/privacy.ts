import { z } from "zod";

export const ACTIVE_PRIVACY_POLICY_VERSION = "v1.0-2026";
export const DSR_SLA_CALENDAR_HOURS = 72;
export const DSR_ESCALATION_HORIZON_HOURS = 24;
export const REGISTRATION_CONSENTS_HEADER = "x-privacy-consents";

export const CONSENT_TYPES = [
	"privacy_policy",
	"terms",
	"marketing_email",
	"marketing_wa",
] as const;

export type ConsentType = (typeof CONSENT_TYPES)[number];

export const CONSENT_SOURCE_TYPES = [
	"registration",
	"checkout",
	"privacy_center",
] as const;

export type ConsentSource = (typeof CONSENT_SOURCE_TYPES)[number];

export const DSR_REQUEST_TYPES = [
	"access",
	"rectification",
	"erasure",
	"withdraw_consent",
	"restriction",
	"portability",
] as const;

export type DsrRequestType = (typeof DSR_REQUEST_TYPES)[number];

export const DSR_STATUSES = [
	"submitted",
	"verifying",
	"in_progress",
	"completed",
	"rejected",
] as const;

export type DsrStatus = (typeof DSR_STATUSES)[number];

export const OPEN_DSR_STATUSES = [
	"submitted",
	"verifying",
	"in_progress",
] as const;

export const ESCALATION_ELIGIBLE_DSR_STATUSES = [
	"submitted",
	"in_progress",
] as const;

export const DSR_SLA_STATES = [
	"healthy",
	"warning_24h",
	"breached",
	"resolved",
] as const;

export type DsrSlaState = (typeof DSR_SLA_STATES)[number];

export const consentTypeSchema = z.enum(CONSENT_TYPES, {
	error: "Tipe persetujuan tidak valid.",
});

export const dsrRequestTypeSchema = z.enum(DSR_REQUEST_TYPES, {
	error: "Tipe permintaan hak subjek data tidak valid.",
});

export const dsrStatusSchema = z.enum(DSR_STATUSES, {
	error: "Status tiket DSR tidak valid.",
});

export const consentChoiceItemSchema = z.strictObject({
	consentType: consentTypeSchema,
	granted: z.boolean({ error: "Nilai persetujuan harus berupa boolean." }),
	policyVersion: z
		.string()
		.trim()
		.min(1, "Versi kebijakan wajib diisi.")
		.max(20, "Versi kebijakan maksimal 20 karakter.")
		.optional(),
});

export type ConsentChoiceItemInput = z.infer<typeof consentChoiceItemSchema>;

export const recordConsentsInputSchema = z
	.strictObject({
		source: z.enum(CONSENT_SOURCE_TYPES).default("privacy_center"),
		consents: z
			.array(consentChoiceItemSchema)
			.min(1, "Minimal 1 pilihan persetujuan wajib dikirim.")
			.max(CONSENT_TYPES.length, "Jumlah pilihan persetujuan melebihi batas."),
	})
	.superRefine((data, ctx) => {
		const seen = new Set<ConsentType>();
		data.consents.forEach((item, index) => {
			if (seen.has(item.consentType)) {
				ctx.addIssue({
					code: "custom",
					path: ["consents", index, "consentType"],
					message: `Duplikasi consent_type '${item.consentType}' tidak diperbolehkan.`,
				});
			}
			seen.add(item.consentType);
		});
	});

export type RecordConsentsInput = z.infer<typeof recordConsentsInputSchema>;

export const mandatoryConsentMapSchema = z
	.strictObject({
		privacy_policy: z.boolean(),
		terms: z.boolean(),
		marketing_email: z.boolean().default(false),
		marketing_wa: z.boolean().default(false),
		policyVersion: z
			.string()
			.trim()
			.min(1)
			.max(20)
			.default(ACTIVE_PRIVACY_POLICY_VERSION),
	})
	.superRefine((data, ctx) => {
		if (!data.privacy_policy) {
			ctx.addIssue({
				code: "custom",
				path: ["privacy_policy"],
				message:
					"Persetujuan Kebijakan Privasi (UU PDP No. 27/2022) wajib disetujui.",
			});
		}
		if (!data.terms) {
			ctx.addIssue({
				code: "custom",
				path: ["terms"],
				message: "Syarat & Ketentuan Noctura wajib disetujui.",
			});
		}
	});

export type MandatoryConsentMapInput = z.infer<
	typeof mandatoryConsentMapSchema
>;

export const registrationConsentsSchema = mandatoryConsentMapSchema;
export const checkoutConsentsSchema = mandatoryConsentMapSchema;

export function consentMapToChoices(
	consents: Pick<
		MandatoryConsentMapInput,
		| "privacy_policy"
		| "terms"
		| "marketing_email"
		| "marketing_wa"
		| "policyVersion"
	>,
): ConsentChoiceItemInput[] {
	const policyVersion = consents.policyVersion || ACTIVE_PRIVACY_POLICY_VERSION;
	return [
		{
			consentType: "privacy_policy",
			granted: consents.privacy_policy,
			policyVersion,
		},
		{
			consentType: "terms",
			granted: consents.terms,
			policyVersion,
		},
		{
			consentType: "marketing_email",
			granted: consents.marketing_email,
			policyVersion,
		},
		{
			consentType: "marketing_wa",
			granted: consents.marketing_wa,
			policyVersion,
		},
	];
}

export const createDsrRequestSchema = z
	.strictObject({
		requestType: dsrRequestTypeSchema,
		reason: z
			.string()
			.trim()
			.max(1000, "Alasan atau rincian permintaan maksimal 1000 karakter.")
			.optional(),
		withdrawConsentTypes: z
			.array(consentTypeSchema)
			.min(1)
			.max(CONSENT_TYPES.length)
			.optional(),
	})
	.superRefine((data, ctx) => {
		if (
			data.requestType === "rectification" &&
			(!data.reason || data.reason.trim().length < 5)
		) {
			ctx.addIssue({
				code: "custom",
				path: ["reason"],
				message:
					"Sertakan rincian data yang perlu diperbaiki (minimal 5 karakter).",
			});
		}
	});

export type CreateDsrRequestInput = z.infer<typeof createDsrRequestSchema>;

export const portabilityExportInputSchema = z.strictObject({
	passphrase: z
		.string()
		.min(8, "Passphrase enkripsi minimal 8 karakter.")
		.max(128, "Passphrase enkripsi maksimal 128 karakter.")
		.optional(),
});

export type PortabilityExportInput = z.infer<
	typeof portabilityExportInputSchema
>;

export const ADMIN_DSR_STATUS_TABS = [
	"active",
	"all",
	...DSR_STATUSES,
] as const;
export type AdminDsrStatusTab = (typeof ADMIN_DSR_STATUS_TABS)[number];

export const ADMIN_DSR_SLA_FILTERS = [
	"all",
	"healthy",
	"warning_24h",
	"breached",
] as const;
export type AdminDsrSlaFilter = (typeof ADMIN_DSR_SLA_FILTERS)[number];

export const ADMIN_DSR_REQUEST_TYPE_FILTERS = [
	"all",
	...DSR_REQUEST_TYPES,
] as const;
export type AdminDsrRequestTypeFilter =
	(typeof ADMIN_DSR_REQUEST_TYPE_FILTERS)[number];

export const ADMIN_DSR_SORT_OPTIONS = [
	"deadline_asc",
	"deadline_desc",
	"created_desc",
	"created_asc",
] as const;
export type AdminDsrSortOption = (typeof ADMIN_DSR_SORT_OPTIONS)[number];

export const DEFAULT_ADMIN_DSR_LIMIT = 20;
export const MAX_ADMIN_DSR_LIMIT = 100;

export const adminDsrQueueQuerySchema = z.object({
	status: z.enum(ADMIN_DSR_STATUS_TABS).default("active"),
	slaState: z.enum(ADMIN_DSR_SLA_FILTERS).default("all"),
	requestType: z.enum(ADMIN_DSR_REQUEST_TYPE_FILTERS).optional(),
	search: z.string().trim().max(120).optional(),
	sort: z.enum(ADMIN_DSR_SORT_OPTIONS).optional(),
	page: z.coerce.number().int().min(1).default(1),
	limit: z.coerce
		.number()
		.int()
		.min(1)
		.max(MAX_ADMIN_DSR_LIMIT)
		.default(DEFAULT_ADMIN_DSR_LIMIT),
});

export type AdminDsrQueueQuery = z.infer<typeof adminDsrQueueQuerySchema>;

export interface ConsentSnapshotItemDto {
	consentType: ConsentType;
	granted: boolean;
	policyVersion: string | null;
	recordedAt: string | null;
}

export type ConsentSnapshotDto = Record<ConsentType, ConsentSnapshotItemDto>;

export interface ConsentLedgerEntryDto {
	id: string;
	userId: string | null;
	consentType: ConsentType;
	policyVersion: string;
	granted: boolean;
	ipAddress: string;
	userAgent: string;
	recordedAt: string;
}

export interface DsrRequestDto {
	id: string;
	userId: string | null;
	requestType: DsrRequestType;
	status: DsrStatus;
	deadlineAt: string;
	handledBy: string | null;
	requestReason: string | null;
	resolutionNotes: string | null;
	escalationAlertSentAt: string | null;
	createdAt: string;
	completedAt: string | null;
	remainingHours: number;
	slaState: DsrSlaState;
	isEscalationDue: boolean;
}

export interface CustomerPrivacyOverviewResponse {
	activePolicyVersion: string;
	slaCalendarHours: number;
	escalationHorizonHours: number;
	consentSnapshot: ConsentSnapshotDto;
	consentLedger: ConsentLedgerEntryDto[];
	dsrRequests: DsrRequestDto[];
}

export interface RecordConsentsResponse {
	recordedCount: number;
	entries: ConsentLedgerEntryDto[];
	consentSnapshot: ConsentSnapshotDto;
}

export interface CreateDsrRequestResponse {
	request: DsrRequestDto;
	withdrawnConsents?: ConsentLedgerEntryDto[];
}

export interface EncryptedPortabilityBundle {
	schemaVersion: "noctura.pdp.export.v1";
	algorithm: "AES-256-GCM";
	kdf: "PBKDF2-SHA256";
	iterations: number;
	salt: string;
	iv: string;
	ciphertext: string;
	exportedAt: string;
	subjectUserId: string;
}

export interface PortabilityExportSummary {
	addressCount: number;
	consentLedgerCount: number;
	orderCount: number;
	returnRequestCount: number;
	dsrRequestCount: number;
}

export interface PortabilityExportResponse {
	filename: string;
	bundle: EncryptedPortabilityBundle;
	summary: PortabilityExportSummary;
	decryptionKey?: string;
}

export interface AdminDsrQueueItemDto extends DsrRequestDto {
	userName: string | null;
	userEmail: string | null;
}

export interface AdminDsrQueueSummary {
	totalActive: number;
	warning24hCount: number;
	breachedCount: number;
	healthyCount: number;
	totalAll?: number;
	resolvedCount?: number;
}

export interface AdminDsrQueueResponse {
	items: AdminDsrQueueItemDto[];
	summary: AdminDsrQueueSummary;
	pagination: {
		page: number;
		limit: number;
		total: number;
		totalPages: number;
		hasNextPage: boolean;
		hasPrevPage: boolean;
	};
}

export interface DsrEscalationSweepItem {
	id: string;
	userId: string | null;
	userEmail: string | null;
	requestType: DsrRequestType;
	status: DsrStatus;
	deadlineAt: string;
	remainingHours: number;
	slaState: DsrSlaState;
}

export interface DsrEscalationSweepResponse {
	runId: string;
	dryRun: boolean;
	checkedAt: string;
	eligibleCount: number;
	escalatedCount: number;
	tickets: DsrEscalationSweepItem[];
}

export const dsrIdParamsSchema = z.strictObject({
	id: z.uuid({ error: "DSR ID harus berupa UUID yang valid." }),
});

export type DsrIdParams = z.infer<typeof dsrIdParamsSchema>;

export const userIdParamsSchema = z.strictObject({
	userId: z.uuid({ error: "User ID harus berupa UUID yang valid." }),
});

export type UserIdParams = z.infer<typeof userIdParamsSchema>;

export const executeAnonymizationInputSchema = z.strictObject({
	resolutionNotes: z
		.string()
		.trim()
		.max(1000, "Catatan audit maksimal 1000 karakter.")
		.optional(),
});

export type ExecuteAnonymizationInput = z.infer<
	typeof executeAnonymizationInputSchema
>;

export const ADMIN_MUTABLE_DSR_STATUSES = [
	"verifying",
	"in_progress",
	"completed",
	"rejected",
] as const;

export const dsrResolutionFormSchema = z.strictObject({
	status: z.enum(ADMIN_MUTABLE_DSR_STATUSES, {
		error:
			"Status pembaruan DSR harus berupa: verifying, in_progress, completed, atau rejected.",
	}),
	resolutionNotes: z
		.string()
		.trim()
		.min(
			10,
			"Catatan resolusi wajib diisi minimal 10 karakter sebagai bukti audit Lembaga PDP.",
		)
		.max(1000, "Catatan resolusi maksimal 1000 karakter."),
});

export type DsrResolutionFormInput = z.infer<typeof dsrResolutionFormSchema>;

export const updateAdminDsrStatusInputSchema = z.strictObject({
	status: z.enum(ADMIN_MUTABLE_DSR_STATUSES, {
		error:
			"Status pembaruan DSR harus berupa: verifying, in_progress, completed, atau rejected.",
	}),
	resolutionNotes: z
		.string()
		.trim()
		.max(1000, "Catatan resolusi maksimal 1000 karakter.")
		.optional(),
});

export type UpdateAdminDsrStatusInput = z.infer<
	typeof updateAdminDsrStatusInputSchema
>;

export const maskExpiredOrdersInputSchema = z.strictObject({
	dryRun: z.boolean().default(false),
});

export type MaskExpiredOrdersInput = z.infer<
	typeof maskExpiredOrdersInputSchema
>;

export interface AnonymizationAuditSummary {
	deletedSessionsCount: number;
	deletedAccountsCount: number;
	deletedAddressesCount: number;
	deletedCartsCount: number;
	deletedWishlistsCount: number;
	deletedVerificationsCount: number;
	unlinkedOrdersCount: number;
	maskedOrdersCount: number;
	retainedUnmaskedOrdersCount: number;
	unlinkedReturnRequestsCount: number;
	completedDsrIds: string[];
}

export interface AnonymizeAccountResponse {
	userId: string;
	anonymizedEmail: string;
	deletedAt: string;
	dsrTicket: AdminDsrQueueItemDto | null;
	audit: AnonymizationAuditSummary;
}

export interface UpdateAdminDsrResponse {
	request: AdminDsrQueueItemDto;
}

export interface MaskExpiredOrdersResponse {
	dryRun: boolean;
	checkedAt: string;
	scannedCount: number;
	maskedCount: number;
	maskedOrderNumbers: string[];
}
