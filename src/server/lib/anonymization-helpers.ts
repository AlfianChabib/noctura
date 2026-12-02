import type { ShippingAddressSnapshot } from "@/db/schema/orders";
import { mapDsrRecordToDto } from "@/server/lib/privacy-helpers";
import type { AdminDsrQueueRecord } from "@/server/types/privacy";
import { evaluateReturnWindow } from "@/shared/schemas/orders";
import type { AdminDsrQueueItemDto } from "@/shared/schemas/privacy";
import type {
	AnonymizationAuditSummary,
	AnonymizationOrderRecord,
	OrderMaskingEvaluation,
} from "../types/anonymization";

export const ANONYMIZED_USER_NAME = "Deleted User";
export const ANONYMIZED_EMAIL_PREFIX = "deleted-";
export const ANONYMIZED_EMAIL_DOMAIN = "@anonymized.local";
export const ANONYMIZED_BAN_REASON =
	"Akun dianonimkan secara permanen berdasarkan hak penghapusan data pribadi (UU PDP No. 27/2022).";
export const REDACTED_SNAPSHOT_VALUE = "[REDACTED]";

const TERMINAL_RMA_STATUSES = new Set<string>([
	"rejected",
	"qc_failed",
	"refunded",
	"completed",
]);

const SETTLED_PAID_STATUSES = new Set<string>([
	"paid",
	"refunded",
	"partial_refunded",
]);

const REFUNDED_PAYMENT_STATUSES = new Set<string>([
	"refunded",
	"partial_refunded",
]);

/**
 * Generates the deterministic pseudonymized email stored on anonymized `users` rows.
 */
export function buildAnonymizedEmail(userId: string): string {
	return `${ANONYMIZED_EMAIL_PREFIX}${userId}${ANONYMIZED_EMAIL_DOMAIN}`;
}

/**
 * Generates a pseudonymized email snapshot for previously unlinked orders during deferred masking.
 */
export function buildAnonymizedOrderEmail(orderId: string): string {
	return `${ANONYMIZED_EMAIL_PREFIX}order-${orderId}${ANONYMIZED_EMAIL_DOMAIN}`;
}

/**
 * Checks whether an email address belongs to the reserved anonymized namespace.
 */
export function isAnonymizedEmail(email: string | null | undefined): boolean {
	if (!email) return false;
	const normalized = email.trim().toLowerCase();
	return (
		normalized.startsWith(ANONYMIZED_EMAIL_PREFIX) &&
		normalized.endsWith(ANONYMIZED_EMAIL_DOMAIN)
	);
}

/**
 * Checks whether an RMA status represents a closed/non-active lifecycle.
 */
export function isTerminalRmaStatus(status: string): boolean {
	return TERMINAL_RMA_STATUSES.has(status);
}

/**
 * Checks whether a historical order's shipping snapshot has already had PII scrubbed.
 */
export function isShippingAddressSnapshotMasked(
	snapshot: ShippingAddressSnapshot,
): boolean {
	return (
		snapshot.recipientName === REDACTED_SNAPSHOT_VALUE &&
		snapshot.recipientPhone === REDACTED_SNAPSHOT_VALUE &&
		snapshot.addressLine === REDACTED_SNAPSHOT_VALUE &&
		snapshot.pinPointLat == null &&
		snapshot.pinPointLng == null
	);
}

/**
 * Masks PII fields inside `orders.shipping_address_snapshot` while retaining regional
 * geographic attributes (province, city, district, subdistrict, postal code) for 10-year
 * UU KUP Pasal 28(11) tax and accounting audits.
 */
export function maskShippingAddressSnapshot(
	snapshot: ShippingAddressSnapshot,
): ShippingAddressSnapshot {
	return {
		...snapshot,
		recipientName: REDACTED_SNAPSHOT_VALUE,
		recipientPhone: REDACTED_SNAPSHOT_VALUE,
		addressLine: REDACTED_SNAPSHOT_VALUE,
		pinPointLat: null,
		pinPointLng: null,
	};
}

/**
 * Determines whether an order has passed the H+7 return window and settled accounting
 * so its shipping PII may be safely masked without disrupting logistics or RMA disputes.
 */
export function evaluateOrderMaskingEligibility(
	order: Pick<
		AnonymizationOrderRecord,
		"orderStatus" | "paymentStatus" | "outboundDeliveredAt" | "hasOpenRma"
	>,
	now: Date,
): OrderMaskingEvaluation {
	if (order.hasOpenRma) {
		return { eligible: false, reason: "open_rma" };
	}

	switch (order.orderStatus) {
		case "delivered": {
			if (!order.outboundDeliveredAt) {
				return { eligible: false, reason: "missing_delivery_timestamp" };
			}
			if (!SETTLED_PAID_STATUSES.has(order.paymentStatus)) {
				return { eligible: false, reason: "unsettled_payment" };
			}
			const withinWindow = evaluateReturnWindow(
				"delivered",
				order.outboundDeliveredAt,
				now,
			).eligible;
			return withinWindow
				? { eligible: false, reason: "within_return_window" }
				: { eligible: true, reason: "eligible" };
		}

		case "completed": {
			if (!SETTLED_PAID_STATUSES.has(order.paymentStatus)) {
				return { eligible: false, reason: "unsettled_payment" };
			}
			if (order.outboundDeliveredAt) {
				const withinWindow = evaluateReturnWindow(
					"delivered",
					order.outboundDeliveredAt,
					now,
				).eligible;
				if (withinWindow) {
					return { eligible: false, reason: "within_return_window" };
				}
			}
			return { eligible: true, reason: "eligible" };
		}

		case "returned": {
			if (!REFUNDED_PAYMENT_STATUSES.has(order.paymentStatus)) {
				return { eligible: false, reason: "unsettled_payment" };
			}
			return { eligible: true, reason: "eligible" };
		}

		case "cancelled": {
			if (order.paymentStatus === "paid") {
				return { eligible: false, reason: "unsettled_payment" };
			}
			return { eligible: true, reason: "eligible" };
		}

		default:
			return { eligible: false, reason: "active_order_lifecycle" };
	}
}

/**
 * Formats a PII-free technical audit note for completed `erasure` DSR tickets.
 */
export function buildAnonymizationAuditNote(
	audit: AnonymizationAuditSummary,
	customNotes?: string,
): string {
	const baseSummary =
		`Pseudonimisasi akun selesai (UU PDP Pasal 8 & 42 jo. UU KUP Pasal 28 ayat 11). ` +
		`Dihapus: ${audit.deletedSessionsCount} sesi, ${audit.deletedAccountsCount} akun auth, ` +
		`${audit.deletedAddressesCount} alamat, ${audit.deletedCartsCount} keranjang, ` +
		`${audit.deletedWishlistsCount} wishlist. ` +
		`Pesanan diputus tautan: ${audit.unlinkedOrdersCount} ` +
		`(${audit.maskedOrdersCount} snapshot alamat di-masking pasca-H+7, ` +
		`${audit.retainedUnmaskedOrdersCount} pesanan aktif/dalam masa H+7 tetap utuh).`;

	const trimmedCustom = customNotes?.trim();
	return trimmedCustom
		? `${baseSummary} Catatan DPO: ${trimmedCustom}`
		: baseSummary;
}

export function mapAdminDsrRecordToItemDto(
	record: AdminDsrQueueRecord,
	now: Date,
): AdminDsrQueueItemDto {
	return {
		...mapDsrRecordToDto(record, now),
		userName: record.userName,
		userEmail: record.userEmail,
	};
}
