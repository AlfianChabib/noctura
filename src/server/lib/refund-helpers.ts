import type {
	PaymentRefundDto,
	RefundChannelEvaluation,
	RefundStatus,
} from "@/shared/schemas/refunds";
import {
	CREDIT_CARD_REFUND_WINDOW_DAYS,
	EWALLET_QRIS_REFUND_WINDOW_DAYS,
} from "@/shared/schemas/refunds";
import type { RmaRefundSummaryDto } from "@/shared/schemas/returns";
import type {
	PaymentRefundRecord,
	RefundHydrationMaps,
	RefundPaymentRecord,
	RefundReturnRecord,
} from "../types/refunds";

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const ONLINE_REFUND_WINDOW_DAYS_BY_TYPE: Record<string, number> = {
	credit_card: CREDIT_CARD_REFUND_WINDOW_DAYS,
	gopay: EWALLET_QRIS_REFUND_WINDOW_DAYS,
	qris: EWALLET_QRIS_REFUND_WINDOW_DAYS,
};

/**
 * Generates an idempotent Midtrans refund key (`RFD-{rma_number}-{timestamp}`) within 64 chars.
 */
export function generateRefundKey(
	rmaNumber: string,
	referenceTime: Date,
): string {
	const cleanRma = rmaNumber.trim().toUpperCase();
	const ts = String(referenceTime.getTime());
	return `RFD-${cleanRma}-${ts}`.slice(0, 64);
}

/**
 * Parses a Midtrans WIB (`YYYY-MM-DD HH:mm:ss`) or ISO-8601 timestamp safely.
 */
export function parseMidtransTimestamp(
	raw: string | null | undefined,
	fallback: Date,
): Date {
	const trimmed = raw?.trim();
	if (!trimmed) {
		return fallback;
	}
	const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed);
	const normalized = trimmed.includes("T")
		? trimmed
		: trimmed.replace(" ", "T");
	const isoCandidate = hasTimezone ? normalized : `${normalized}+07:00`;
	const parsed = new Date(isoCandidate);
	return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

/**
 * Evaluates whether a settled Midtrans payment supports automated online refund
 * or must be routed to manual bank transfer (VA, OTC, BNPL, or expired online window).
 */
export function evaluateRefundChannel(
	payment: Pick<
		RefundPaymentRecord,
		"paymentType" | "acquiringBank" | "settledAt" | "createdAt"
	>,
	referenceTime: Date,
): RefundChannelEvaluation {
	const normalizedType = payment.paymentType?.trim().toLowerCase() ?? null;
	const windowDays = normalizedType
		? ONLINE_REFUND_WINDOW_DAYS_BY_TYPE[normalizedType]
		: undefined;

	if (!windowDays) {
		return {
			channel: "manual_bank_transfer",
			paymentType: payment.paymentType,
			acquiringBank: payment.acquiringBank,
			onlineWindowExpired: false,
			reason: normalizedType
				? `Kanal pembayaran '${normalizedType}' (VA / gerai ritel / BNPL) dialihkan otomatis ke transfer bank manual.`
				: "Jenis pembayaran tidak mendukung refund online otomatis sehingga dialihkan ke transfer bank manual.",
		};
	}

	const anchorTime = payment.settledAt ?? payment.createdAt;
	const elapsedMs = Math.max(0, referenceTime.getTime() - anchorTime.getTime());
	const maxWindowMs = windowDays * MS_PER_DAY;

	if (elapsedMs > maxWindowMs) {
		return {
			channel: "manual_bank_transfer",
			paymentType: payment.paymentType,
			acquiringBank: payment.acquiringBank,
			onlineWindowExpired: true,
			reason: `Batas waktu refund online Midtrans (${windowDays} hari untuk ${normalizedType}) telah terlewati. Dialihkan ke transfer bank manual.`,
		};
	}

	return {
		channel: "midtrans_online",
		paymentType: payment.paymentType,
		acquiringBank: payment.acquiringBank,
		onlineWindowExpired: false,
		reason: `Memenuhi syarat refund API online Midtrans untuk kanal ${normalizedType}.`,
	};
}

export function computeRefundSettlementStatuses(
	paymentGrossAmountIdr: number,
	totalConfirmedRefundsIdr: number,
): {
	orderPaymentStatus: "refunded" | "partial_refunded";
	midtransPaymentStatus: "refund" | "partial_refund";
} {
	const isFullRefund = totalConfirmedRefundsIdr >= paymentGrossAmountIdr;
	return {
		orderPaymentStatus: isFullRefund ? "refunded" : "partial_refunded",
		midtransPaymentStatus: isFullRefund ? "refund" : "partial_refund",
	};
}

export function isActiveRefundStatus(status: RefundStatus | string): boolean {
	return status === "requested" || status === "processing";
}

export function buildDefaultRefundReason(rma: RefundReturnRecord): string {
	const detail = rma.reasonDetail?.trim();
	const base = `Refund ${rma.rmaNumber} (${rma.reasonCode})`;
	return detail ? `${base}: ${detail}`.slice(0, 255) : base.slice(0, 255);
}

export function mapRefundRecordToSummaryDto(
	record: PaymentRefundRecord,
): RmaRefundSummaryDto {
	return {
		id: record.id,
		refundKey: record.refundKey,
		refundChannel: record.refundChannel,
		amountIdr: record.amountIdr,
		status: record.status,
		midtransRefundId: record.midtransRefundId,
		bankConfirmedAt: record.bankConfirmedAt
			? record.bankConfirmedAt.toISOString()
			: null,
		manualBankInfo: record.manualBankInfo,
		createdAt: record.createdAt.toISOString(),
		updatedAt: record.updatedAt.toISOString(),
	};
}

export function mapRefundRecordToDto(
	record: PaymentRefundRecord,
	maps: RefundHydrationMaps,
): PaymentRefundDto {
	const rma = record.returnRequestId
		? maps.returnsById.get(record.returnRequestId)
		: undefined;
	const payment = maps.paymentsById.get(record.paymentId);
	const resolvedOrderId = rma?.orderId ?? payment?.orderId ?? null;
	const order = resolvedOrderId
		? maps.ordersById.get(resolvedOrderId)
		: undefined;

	return {
		id: record.id,
		paymentId: record.paymentId,
		returnRequestId: record.returnRequestId,
		rmaNumber: rma?.rmaNumber ?? null,
		orderId: resolvedOrderId,
		orderNumber: order?.orderNumber ?? null,
		orderPaymentStatus: order?.paymentStatus ?? null,
		paymentType: payment?.paymentType ?? null,
		acquiringBank: payment?.acquiringBank ?? null,
		refundKey: record.refundKey,
		refundChannel: record.refundChannel,
		amountIdr: record.amountIdr,
		reason: record.reason,
		status: record.status,
		midtransRefundId: record.midtransRefundId,
		bankConfirmedAt: record.bankConfirmedAt
			? record.bankConfirmedAt.toISOString()
			: null,
		manualBankInfo: record.manualBankInfo,
		initiatedBy: record.initiatedBy,
		createdAt: record.createdAt.toISOString(),
		updatedAt: record.updatedAt.toISOString(),
	};
}
