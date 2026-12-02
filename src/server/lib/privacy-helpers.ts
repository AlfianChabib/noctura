import {
	ACTIVE_PRIVACY_POLICY_VERSION,
	CONSENT_TYPES,
	type ConsentChoiceItemInput,
	type ConsentLedgerEntryDto,
	type ConsentSnapshotDto,
	type ConsentType,
	consentMapToChoices,
	DSR_ESCALATION_HORIZON_HOURS,
	DSR_SLA_CALENDAR_HOURS,
	type DsrEscalationSweepItem,
	type DsrRequestDto,
	type DsrSlaState,
	type DsrStatus,
	ESCALATION_ELIGIBLE_DSR_STATUSES,
	REGISTRATION_CONSENTS_HEADER,
	registrationConsentsSchema,
} from "@/shared/schemas/privacy";
import type {
	AdminDsrQueueRecord,
	ConsentLedgerRecord,
	DsrRequestRecord,
	PortabilityDataBundle,
	RequestAuditMetadata,
} from "../types/privacy";

const MS_PER_HOUR = 60 * 60 * 1000;
const MAX_IP_LENGTH = 45;
const MAX_USER_AGENT_LENGTH = 512;

export { REGISTRATION_CONSENTS_HEADER };

function readHeaderValue(
	headers: Headers | Record<string, string | string[] | undefined>,
	key: string,
): string | null {
	if (typeof (headers as Headers).get === "function") {
		return (headers as Headers).get(key);
	}
	const record = headers as Record<string, string | string[] | undefined>;
	const matchedKey = Object.keys(record).find(
		(candidate) => candidate.toLowerCase() === key.toLowerCase(),
	);
	if (!matchedKey) return null;
	const raw = record[matchedKey];
	if (Array.isArray(raw)) return raw[0] ?? null;
	return raw ?? null;
}

/**
 * Extracts client IP address and User-Agent from request headers for UU PDP Pasal 24 audit proof.
 */
export function extractRequestAuditMetadata(
	headers:
		| Headers
		| Record<string, string | string[] | undefined>
		| null
		| undefined,
): RequestAuditMetadata {
	if (!headers) {
		return { ipAddress: "0.0.0.0", userAgent: "unknown" };
	}

	const cfConnectingIp = readHeaderValue(headers, "cf-connecting-ip");
	const xForwardedFor = readHeaderValue(headers, "x-forwarded-for");
	const xRealIp = readHeaderValue(headers, "x-real-ip");

	const firstForwarded = xForwardedFor?.split(",")[0]?.trim();
	const rawIp =
		cfConnectingIp?.trim() || firstForwarded || xRealIp?.trim() || "0.0.0.0";
	const ipAddress = rawIp.slice(0, MAX_IP_LENGTH) || "0.0.0.0";

	const rawUa = readHeaderValue(headers, "user-agent")?.trim() || "unknown";
	const userAgent = rawUa.slice(0, MAX_USER_AGENT_LENGTH) || "unknown";

	return { ipAddress, userAgent };
}

/**
 * Computes the strict 72-hour calendar deadline mandated by PP No. 33 Tahun 2026.
 * Counts calendar hours continuously across weekends and public holidays.
 */
export function calculateCalendarDeadline72h(createdAt: Date): Date {
	return new Date(createdAt.getTime() + DSR_SLA_CALENDAR_HOURS * MS_PER_HOUR);
}

/**
 * Evaluates DSR ticket SLA state, remaining calendar hours, and whether H-24h escalation applies.
 */
export function evaluateDsrSla(
	ticket: { status: DsrStatus; deadlineAt: Date },
	now: Date,
	horizonHours = DSR_ESCALATION_HORIZON_HOURS,
): {
	remainingMs: number;
	remainingHours: number;
	slaState: DsrSlaState;
	isEscalationDue: boolean;
} {
	const remainingMs = ticket.deadlineAt.getTime() - now.getTime();
	const remainingHours = Math.round((remainingMs / MS_PER_HOUR) * 10) / 10;

	if (ticket.status === "completed" || ticket.status === "rejected") {
		return {
			remainingMs,
			remainingHours,
			slaState: "resolved",
			isEscalationDue: false,
		};
	}

	const isEscalationEligibleStatus = (
		ESCALATION_ELIGIBLE_DSR_STATUSES as readonly DsrStatus[]
	).includes(ticket.status);

	if (remainingMs <= 0) {
		return {
			remainingMs,
			remainingHours,
			slaState: "breached",
			isEscalationDue: isEscalationEligibleStatus,
		};
	}

	if (remainingMs <= horizonHours * MS_PER_HOUR) {
		return {
			remainingMs,
			remainingHours,
			slaState: "warning_24h",
			isEscalationDue: isEscalationEligibleStatus,
		};
	}

	return {
		remainingMs,
		remainingHours,
		slaState: "healthy",
		isEscalationDue: false,
	};
}

export function mapConsentRecordToDto(
	record: ConsentLedgerRecord,
): ConsentLedgerEntryDto {
	return {
		id: record.id,
		userId: record.userId,
		consentType: record.consentType,
		policyVersion: record.policyVersion,
		granted: record.granted,
		ipAddress: record.ipAddress,
		userAgent: record.userAgent,
		recordedAt: record.recordedAt.toISOString(),
	};
}

/**
 * Reduces a descending-ordered consent ledger into the current state per `consentType`.
 */
export function buildConsentSnapshot(
	entries: readonly ConsentLedgerRecord[],
): ConsentSnapshotDto {
	const sortedDesc = [...entries].sort(
		(a, b) => b.recordedAt.getTime() - a.recordedAt.getTime(),
	);

	const snapshot = {} as ConsentSnapshotDto;
	for (const consentType of CONSENT_TYPES) {
		const latest = sortedDesc.find((row) => row.consentType === consentType);
		snapshot[consentType] = {
			consentType,
			granted: latest?.granted ?? false,
			policyVersion: latest?.policyVersion ?? null,
			recordedAt: latest ? latest.recordedAt.toISOString() : null,
		};
	}

	return snapshot;
}

export function mapDsrRecordToDto(
	record: DsrRequestRecord,
	now: Date,
): DsrRequestDto {
	const sla = evaluateDsrSla(record, now);
	return {
		id: record.id,
		userId: record.userId,
		requestType: record.requestType,
		status: record.status,
		deadlineAt: record.deadlineAt.toISOString(),
		handledBy: record.handledBy,
		requestReason: record.requestReason,
		resolutionNotes: record.resolutionNotes,
		escalationAlertSentAt: record.escalationAlertSentAt
			? record.escalationAlertSentAt.toISOString()
			: null,
		createdAt: record.createdAt.toISOString(),
		completedAt: record.completedAt ? record.completedAt.toISOString() : null,
		remainingHours: sla.remainingHours,
		slaState: sla.slaState,
		isEscalationDue: sla.isEscalationDue,
	};
}

export function mapAdminDsrRecordToEscalationItem(
	record: AdminDsrQueueRecord,
	now: Date,
): DsrEscalationSweepItem {
	const sla = evaluateDsrSla(record, now);
	return {
		id: record.id,
		userId: record.userId,
		userEmail: record.userEmail,
		requestType: record.requestType,
		status: record.status,
		deadlineAt: record.deadlineAt.toISOString(),
		remainingHours: sla.remainingHours,
		slaState: sla.slaState,
	};
}

/**
 * Deduplicates consent choices by `consentType` (last write wins) and normalizes `policyVersion`.
 */
export function normalizeConsentChoices(
	choices: readonly ConsentChoiceItemInput[],
): Array<{
	consentType: ConsentType;
	granted: boolean;
	policyVersion: string;
}> {
	const map = new Map<
		ConsentType,
		{ consentType: ConsentType; granted: boolean; policyVersion: string }
	>();
	for (const item of choices) {
		map.set(item.consentType, {
			consentType: item.consentType,
			granted: item.granted,
			policyVersion:
				item.policyVersion?.trim() || ACTIVE_PRIVACY_POLICY_VERSION,
		});
	}
	return [...map.values()];
}

/**
 * Parses and validates the JSON consent payload carried on Better Auth sign-up requests.
 */
export function parseRegistrationConsentsHeader(
	rawHeader: string | null | undefined,
):
	| { ok: true; choices: ConsentChoiceItemInput[] }
	| { ok: false; message: string } {
	if (!rawHeader?.trim()) {
		return {
			ok: false,
			message:
				"Persetujuan Kebijakan Privasi dan Syarat & Ketentuan wajib diberikan saat pendaftaran.",
		};
	}

	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(rawHeader);
	} catch {
		return {
			ok: false,
			message: "Format header persetujuan privasi tidak valid.",
		};
	}

	const result = registrationConsentsSchema.safeParse(parsedJson);
	if (!result.success) {
		const firstIssue = result.error.issues[0];
		return {
			ok: false,
			message:
				firstIssue?.message ||
				"Persetujuan Kebijakan Privasi dan Syarat & Ketentuan wajib disetujui.",
		};
	}

	return {
		ok: true,
		choices: consentMapToChoices(result.data),
	};
}

/**
 * Shapes a clean, secret-free personal data portability document per UU PDP Pasal 13.
 */
export function buildPortabilityDocument(
	data: PortabilityDataBundle,
	exportedAt: Date,
	now: Date,
) {
	const itemsByOrderId = new Map<string, PortabilityDataBundle["orderItems"]>();
	for (const item of data.orderItems) {
		const list = itemsByOrderId.get(item.orderId) ?? [];
		list.push(item);
		itemsByOrderId.set(item.orderId, list);
	}

	const shipmentsByOrderId = new Map<
		string,
		PortabilityDataBundle["shipments"]
	>();
	for (const shipment of data.shipments) {
		const list = shipmentsByOrderId.get(shipment.orderId) ?? [];
		list.push(shipment);
		shipmentsByOrderId.set(shipment.orderId, list);
	}

	return {
		schemaVersion: "noctura.pdp.portability.v1" as const,
		regulation: "UU PDP No. 27/2022 Pasal 13 & PP No. 33/2026",
		exportedAt: exportedAt.toISOString(),
		profile: {
			id: data.profile.id,
			name: data.profile.name,
			email: data.profile.email,
			emailVerified: data.profile.emailVerified,
			phone: data.profile.phone,
			role: data.profile.role,
			createdAt: data.profile.createdAt.toISOString(),
			updatedAt: data.profile.updatedAt.toISOString(),
		},
		addresses: data.addresses.map((addr) => ({
			...addr,
			createdAt: addr.createdAt.toISOString(),
		})),
		consents: {
			current: buildConsentSnapshot(data.consents),
			ledger: data.consents.map(mapConsentRecordToDto),
		},
		orders: data.orders.map((order) => ({
			id: order.id,
			orderNumber: order.orderNumber,
			orderStatus: order.orderStatus,
			paymentStatus: order.paymentStatus,
			subtotalIdr: order.subtotalIdr,
			discountIdr: order.discountIdr,
			shippingCostIdr: order.shippingCostIdr,
			grandTotalIdr: order.grandTotalIdr,
			voucherCodeSnapshot: order.voucherCodeSnapshot,
			customerEmailSnapshot: order.customerEmailSnapshot,
			shippingAddressSnapshot: order.shippingAddressSnapshot,
			customerNotes: order.customerNotes,
			paidAt: order.paidAt ? order.paidAt.toISOString() : null,
			completedAt: order.completedAt ? order.completedAt.toISOString() : null,
			cancelledAt: order.cancelledAt ? order.cancelledAt.toISOString() : null,
			createdAt: order.createdAt.toISOString(),
			items: itemsByOrderId.get(order.id) ?? [],
			shipments: (shipmentsByOrderId.get(order.id) ?? []).map((shipment) => ({
				...shipment,
				shippedAt: shipment.shippedAt ? shipment.shippedAt.toISOString() : null,
				deliveredAt: shipment.deliveredAt
					? shipment.deliveredAt.toISOString()
					: null,
			})),
		})),
		returnRequests: data.returnRequests.map((rma) => ({
			...rma,
			createdAt: rma.createdAt.toISOString(),
			updatedAt: rma.updatedAt.toISOString(),
		})),
		dsrRequests: data.dsrRequests.map((ticket) =>
			mapDsrRecordToDto(ticket, now),
		),
	};
}
