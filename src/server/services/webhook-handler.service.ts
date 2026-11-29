import { createHash, timingSafeEqual } from "node:crypto";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { productVariants, stockMovements } from "@/db/schema/catalog";
import { payments, paymentWebhookLogs } from "@/db/schema/logistics";
import { orderItems, orders, vouchers } from "@/db/schema/orders";
import { env } from "@/env";
import type { DatabaseTransaction } from "@/server/types/common";
import type {
	MidtransSignatureKeysConfig,
	PaymentSettledEvent,
	WebhookHandlerService,
	WebhookHandlerServiceDeps,
} from "@/server/types/webhooks";
import type {
	MidtransWebhookPayload,
	MidtransWebhookResponse,
	WebhookHandlingAction,
} from "@/shared/schemas/payment";
import { ApiDomainError } from "../middleware/error-handler";

const SHA512_HEX_REGEX = /^[0-9a-f]{128}$/i;
const SETTLED_PAYMENT_STATUSES = new Set([
	"settlement",
	"partial_refund",
	"refund",
	"chargeback",
]);
const FAILED_PAYMENT_STATUSES = new Set([
	"deny",
	"cancel",
	"expire",
	"failure",
]);
const FINALIZED_ORDER_STATUSES = new Set([
	"paid",
	"packing",
	"shipped",
	"delivered",
	"completed",
	"cancelled",
	"returned",
]);

type PaymentRow = typeof payments.$inferSelect;
type OrderRow = typeof orders.$inferSelect;
type MidtransDbStatus = PaymentRow["midtransStatus"];

function defaultGetSignatureKeys(): MidtransSignatureKeysConfig {
	return {
		currentKey: env.MIDTRANS_SIGNATURE_KEY_CURRENT,
		previousKey: env.MIDTRANS_SIGNATURE_KEY_PREVIOUS,
		legacySecretKey: env.MIDTRANS_SIGNATURE_SECRET_KEY,
	};
}

export function resolveSignatureCandidateKeys(
	config: MidtransSignatureKeysConfig,
): string[] {
	const primary = config.currentKey?.trim() || config.legacySecretKey?.trim();
	const previous = config.previousKey?.trim();
	const uniqueKeys = Array.from(
		new Set([primary, previous].filter((key): key is string => Boolean(key))),
	);

	if (uniqueKeys.length === 0) {
		throw new ApiDomainError(500, {
			code: "MIDTRANS_SIGNATURE_KEY_MISSING",
			message:
				"Kunci verifikasi webhook Midtrans belum dikonfigurasi (MIDTRANS_SIGNATURE_KEY_CURRENT / MIDTRANS_SIGNATURE_SECRET_KEY).",
		});
	}

	return uniqueKeys;
}

export function computeMidtransSignature(params: {
	orderId: string;
	statusCode: string | number;
	grossAmount: string | number;
	secretKey: string;
}): string {
	const rawInput = `${params.orderId}${String(params.statusCode)}${String(params.grossAmount)}${params.secretKey}`;
	return createHash("sha512").update(rawInput, "utf8").digest("hex");
}

/**
 * Verifies Midtrans SHA-512 signature in constant time across active and rotated secret keys.
 */
export function verifyMidtransSignature(
	payload: Pick<
		MidtransWebhookPayload,
		"order_id" | "status_code" | "gross_amount" | "signature_key"
	>,
	candidateKeys: readonly string[],
): boolean {
	const normalizedSignature = payload.signature_key.trim().toLowerCase();
	if (!SHA512_HEX_REGEX.test(normalizedSignature)) {
		return false;
	}

	const providedBuffer = Buffer.from(normalizedSignature, "hex");
	let matched = false;

	for (const secretKey of candidateKeys) {
		const expectedHex = computeMidtransSignature({
			orderId: payload.order_id,
			statusCode: payload.status_code,
			grossAmount: payload.gross_amount,
			secretKey,
		});
		const expectedBuffer = Buffer.from(expectedHex, "hex");

		if (
			expectedBuffer.length === providedBuffer.length &&
			timingSafeEqual(expectedBuffer, providedBuffer)
		) {
			matched = true;
		}
	}

	return matched;
}

export function buildWebhookIdempotencyKey(
	midtransOrderId: string,
	transactionStatus: string,
	statusCode: string | number,
): string {
	const normalizedStatus = transactionStatus.trim().toLowerCase();
	const normalizedCode = String(statusCode).trim();
	return `${midtransOrderId.trim()}:${normalizedStatus}:${normalizedCode}`.slice(
		0,
		128,
	);
}

function buildInvalidSignatureAuditKey(canonicalKey: string): string {
	const suffix = crypto.randomUUID().slice(0, 8);
	return `invalid:${canonicalKey}`.slice(0, 119).concat(`:${suffix}`);
}

function extractPaymentMetadata(payload: MidtransWebhookPayload): {
	paymentType: string | null;
	acquiringBank: string | null;
	vaNumber: string | null;
	fraudStatus: string | null;
} {
	const firstVa = payload.va_numbers?.[0];
	const acquiringBank =
		firstVa?.bank?.trim() ||
		payload.bank?.trim() ||
		payload.acquirer?.trim() ||
		null;
	const vaNumber =
		firstVa?.va_number?.trim() ||
		payload.permata_va_number?.trim() ||
		payload.bill_key?.trim() ||
		payload.payment_code?.trim() ||
		null;

	return {
		paymentType: payload.payment_type?.trim() || null,
		acquiringBank: acquiringBank ? acquiringBank.slice(0, 40) : null,
		vaNumber: vaNumber ? vaNumber.slice(0, 50) : null,
		fraudStatus: payload.fraud_status?.trim().toLowerCase() || null,
	};
}

function parseSettlementTimestamp(
	payload: MidtransWebhookPayload,
	fallbackTime: Date,
): Date {
	const raw = payload.settlement_time?.trim();
	if (!raw) {
		return fallbackTime;
	}
	const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
	const normalized = raw.includes("T") ? raw : raw.replace(" ", "T");
	const isoCandidate = hasTimezone ? normalized : `${normalized}+07:00`;
	const parsed = new Date(isoCandidate);
	return Number.isNaN(parsed.getTime()) ? fallbackTime : parsed;
}

function isTerminalPaymentState(payment: PaymentRow): boolean {
	if (
		SETTLED_PAYMENT_STATUSES.has(payment.midtransStatus) ||
		FAILED_PAYMENT_STATUSES.has(payment.midtransStatus)
	) {
		return true;
	}
	return (
		payment.midtransStatus === "capture" && payment.fraudStatus !== "challenge"
	);
}

function resolveCancellationReason(status: string): string {
	switch (status) {
		case "expire":
			return "Payment expired (Midtrans webhook)";
		case "deny":
			return "Payment denied by gateway/FDS (Midtrans webhook)";
		case "cancel":
			return "Payment cancelled (Midtrans webhook)";
		default:
			return "Payment failed (Midtrans webhook)";
	}
}

async function lockOrderVariantsForStockMutation(
	tx: DatabaseTransaction,
	orderId: string,
) {
	const items = await tx
		.select()
		.from(orderItems)
		.where(eq(orderItems.orderId, orderId));

	if (items.length === 0) {
		return [];
	}

	const sortedVariantIds = Array.from(
		new Set(items.map((item) => item.variantId)),
	).sort();

	await tx
		.select({ id: productVariants.id })
		.from(productVariants)
		.where(inArray(productVariants.id, sortedVariantIds))
		.orderBy(asc(productVariants.id))
		.for("update");

	return items;
}

async function commitOrderStock(
	tx: DatabaseTransaction,
	params: {
		order: OrderRow;
		referenceTime: Date;
	},
): Promise<void> {
	const items = await lockOrderVariantsForStockMutation(tx, params.order.id);
	if (items.length === 0) {
		return;
	}

	for (const item of items) {
		await tx
			.update(productVariants)
			.set({
				stockQuantity: sql`${productVariants.stockQuantity} - ${item.quantity}`,
				reservedQuantity: sql`${productVariants.reservedQuantity} - ${item.quantity}`,
				updatedAt: params.referenceTime,
			})
			.where(eq(productVariants.id, item.variantId));
	}

	await tx.insert(stockMovements).values(
		items.map((item) => ({
			variantId: item.variantId,
			movementType: "commit" as const,
			quantityDelta: -item.quantity,
			referenceType: "order",
			referenceId: params.order.id,
			actorId: params.order.userId,
			notes: `Committed on settlement (${params.order.orderNumber})`,
			createdAt: params.referenceTime,
		})),
	);
}

async function releaseOrderStock(
	tx: DatabaseTransaction,
	params: {
		order: OrderRow;
		referenceTime: Date;
		reason: string;
	},
): Promise<void> {
	const items = await lockOrderVariantsForStockMutation(tx, params.order.id);
	if (items.length > 0) {
		for (const item of items) {
			await tx
				.update(productVariants)
				.set({
					reservedQuantity: sql`${productVariants.reservedQuantity} - ${item.quantity}`,
					updatedAt: params.referenceTime,
				})
				.where(eq(productVariants.id, item.variantId));
		}

		await tx.insert(stockMovements).values(
			items.map((item) => ({
				variantId: item.variantId,
				movementType: "release" as const,
				quantityDelta: item.quantity,
				referenceType: "order",
				referenceId: params.order.id,
				actorId: params.order.userId,
				notes: `${params.reason} (${params.order.orderNumber})`,
				createdAt: params.referenceTime,
			})),
		);
	}

	if (params.order.voucherId) {
		await tx
			.update(vouchers)
			.set({
				usedCount: sql`GREATEST(0, ${vouchers.usedCount} - 1)`,
				updatedAt: params.referenceTime,
			})
			.where(eq(vouchers.id, params.order.voucherId));
	}
}

async function hasSiblingActiveOrSettledPayment(
	tx: DatabaseTransaction,
	orderId: string,
	currentPaymentId: string,
	referenceTime: Date,
): Promise<boolean> {
	const siblings = await tx
		.select()
		.from(payments)
		.where(
			and(eq(payments.orderId, orderId), ne(payments.id, currentPaymentId)),
		);

	return siblings.some((sibling) => {
		if (
			SETTLED_PAYMENT_STATUSES.has(sibling.midtransStatus) ||
			sibling.midtransStatus === "capture"
		) {
			return true;
		}
		return (
			(sibling.midtransStatus === "initiated" ||
				sibling.midtransStatus === "pending") &&
			sibling.expiresAt > referenceTime
		);
	});
}

export function createWebhookHandlerService(
	deps: WebhookHandlerServiceDeps = {},
): WebhookHandlerService {
	const database = deps.db ?? db;
	const getSignatureKeys = deps.getSignatureKeys ?? defaultGetSignatureKeys;
	const now = deps.now ?? (() => new Date());
	const onPaymentSettled = deps.onPaymentSettled;

	return {
		async handleMidtransNotification(
			payload: MidtransWebhookPayload,
		): Promise<MidtransWebhookResponse> {
			const candidateKeys = resolveSignatureCandidateKeys(getSignatureKeys());
			const txStatus = payload.transaction_status.trim().toLowerCase();
			const statusCodeStr = String(payload.status_code).trim().slice(0, 10);
			const canonicalKey = buildWebhookIdempotencyKey(
				payload.order_id,
				txStatus,
				statusCodeStr,
			);
			const referenceTime = now();

			if (!verifyMidtransSignature(payload, candidateKeys)) {
				await database.insert(paymentWebhookLogs).values({
					paymentId: null,
					idempotencyKey: buildInvalidSignatureAuditKey(canonicalKey),
					midtransOrderId: payload.order_id,
					transactionStatus: txStatus.slice(0, 30),
					statusCode: statusCodeStr,
					signatureValid: false,
					httpStatusReturned: 401,
					payload,
					receivedAt: referenceTime,
				});

				throw new ApiDomainError(401, {
					code: "INVALID_WEBHOOK_SIGNATURE",
					message: "Tanda tangan SHA-512 webhook Midtrans tidak valid.",
				});
			}

			// Fast-path idempotency check before entering a write transaction
			const [existingProcessedLog] = await database
				.select({
					id: paymentWebhookLogs.id,
					paymentId: paymentWebhookLogs.paymentId,
				})
				.from(paymentWebhookLogs)
				.where(
					and(
						eq(paymentWebhookLogs.idempotencyKey, canonicalKey),
						eq(paymentWebhookLogs.signatureValid, true),
					),
				)
				.limit(1);

			if (existingProcessedLog) {
				let resolvedOrderId = "";
				if (existingProcessedLog.paymentId) {
					const [linkedPayment] = await database
						.select({ orderId: payments.orderId })
						.from(payments)
						.where(eq(payments.id, existingProcessedLog.paymentId))
						.limit(1);
					resolvedOrderId = linkedPayment?.orderId ?? "";
				}

				return {
					status: "ok",
					idempotentReplay: true,
					action: "ignored_out_of_order",
					midtransOrderId: payload.order_id,
					orderId: resolvedOrderId,
				};
			}

			let settledEvent: PaymentSettledEvent | null = null;

			const txResult = await database.transaction(async (tx) => {
				const [paymentRow] = await tx
					.select()
					.from(payments)
					.where(eq(payments.midtransOrderId, payload.order_id))
					.for("update");

				if (!paymentRow) {
					throw new ApiDomainError(404, {
						code: "PAYMENT_NOT_FOUND",
						message: `Transaksi pembayaran '${payload.order_id}' tidak ditemukan.`,
					});
				}

				const [claimedLog] = await tx
					.insert(paymentWebhookLogs)
					.values({
						paymentId: paymentRow.id,
						idempotencyKey: canonicalKey,
						midtransOrderId: payload.order_id,
						transactionStatus: txStatus.slice(0, 30),
						statusCode: statusCodeStr,
						signatureValid: true,
						httpStatusReturned: 200,
						payload,
						receivedAt: referenceTime,
					})
					.onConflictDoNothing({ target: paymentWebhookLogs.idempotencyKey })
					.returning({ id: paymentWebhookLogs.id });

				if (!claimedLog) {
					return {
						status: "ok" as const,
						idempotentReplay: true,
						action: "ignored_out_of_order" as const,
						midtransOrderId: payload.order_id,
						orderId: paymentRow.orderId,
					};
				}

				const parsedGrossAmount = Number(payload.gross_amount);
				if (
					!Number.isFinite(parsedGrossAmount) ||
					Math.round(parsedGrossAmount) !== paymentRow.grossAmountIdr
				) {
					throw new ApiDomainError(422, {
						code: "GROSS_AMOUNT_MISMATCH",
						message: `Nominal gross_amount webhook (${payload.gross_amount}) tidak cocok dengan pembayaran (${paymentRow.grossAmountIdr}).`,
					});
				}

				const [orderRow] = await tx
					.select()
					.from(orders)
					.where(eq(orders.id, paymentRow.orderId))
					.for("update");

				if (!orderRow) {
					throw new ApiDomainError(404, {
						code: "ORDER_NOT_FOUND",
						message: "Pesanan induk tidak ditemukan.",
					});
				}

				const meta = extractPaymentMetadata(payload);
				const effectiveFraudStatus = meta.fraudStatus;
				const isSettledTransition =
					txStatus === "settlement" ||
					(txStatus === "capture" &&
						(!effectiveFraudStatus || effectiveFraudStatus === "accept"));
				const isFraudChallenge =
					txStatus === "capture" && effectiveFraudStatus === "challenge";
				const isCancellationTransition =
					FAILED_PAYMENT_STATUSES.has(txStatus) ||
					(txStatus === "capture" && effectiveFraudStatus === "deny");

				const commonPaymentPatch = {
					midtransTransactionId:
						payload.transaction_id?.trim() || paymentRow.midtransTransactionId,
					paymentType: meta.paymentType ?? paymentRow.paymentType,
					acquiringBank: meta.acquiringBank ?? paymentRow.acquiringBank,
					vaNumber: meta.vaNumber ?? paymentRow.vaNumber,
					fraudStatus: effectiveFraudStatus ?? paymentRow.fraudStatus,
					rawResponse: payload,
					updatedAt: referenceTime,
				};

				// Out-of-order guard: never regress terminal/settled payment states
				if (isTerminalPaymentState(paymentRow)) {
					return {
						status: "ok" as const,
						idempotentReplay: false,
						action: "ignored_out_of_order" as const,
						midtransOrderId: payload.order_id,
						orderId: orderRow.id,
					};
				}

				let action: WebhookHandlingAction = "ignored_out_of_order";

				if (txStatus === "pending") {
					if (paymentRow.midtransStatus === "initiated") {
						await tx
							.update(payments)
							.set({
								...commonPaymentPatch,
								midtransStatus: "pending",
							})
							.where(eq(payments.id, paymentRow.id));
						action = "pending";
					}
				} else if (isSettledTransition) {
					const settledAt = parseSettlementTimestamp(payload, referenceTime);
					if (FINALIZED_ORDER_STATUSES.has(orderRow.orderStatus)) {
						action = "ignored_out_of_order";
					} else {
						await commitOrderStock(tx, { order: orderRow, referenceTime });

						await tx
							.update(payments)
							.set({
								...commonPaymentPatch,
								midtransStatus: "settlement",
								settledAt,
							})
							.where(eq(payments.id, paymentRow.id));

						await tx
							.update(orders)
							.set({
								orderStatus: "paid",
								paymentStatus: "paid",
								paidAt: settledAt,
								updatedAt: referenceTime,
							})
							.where(eq(orders.id, orderRow.id));

						action = "settled";
						settledEvent = {
							orderId: orderRow.id,
							orderNumber: orderRow.orderNumber,
							paymentId: paymentRow.id,
							midtransOrderId: paymentRow.midtransOrderId,
							customerEmail: orderRow.customerEmailSnapshot,
							grandTotalIdr: orderRow.grandTotalIdr,
							paidAt: settledAt,
						};
					}
				} else if (isFraudChallenge) {
					await tx
						.update(payments)
						.set({
							...commonPaymentPatch,
							midtransStatus: "capture",
							fraudStatus: "challenge",
						})
						.where(eq(payments.id, paymentRow.id));

					if (orderRow.orderStatus === "pending_payment") {
						await tx
							.update(orders)
							.set({
								orderStatus: "fraud_review",
								updatedAt: referenceTime,
							})
							.where(eq(orders.id, orderRow.id));
					}

					action = "fraud_review";
				} else if (isCancellationTransition) {
					const targetPaymentStatus: MidtransDbStatus =
						txStatus === "capture" ? "deny" : (txStatus as MidtransDbStatus);

					await tx
						.update(payments)
						.set({
							...commonPaymentPatch,
							midtransStatus: targetPaymentStatus,
						})
						.where(eq(payments.id, paymentRow.id));

					const hasOtherActivePayment = await hasSiblingActiveOrSettledPayment(
						tx,
						orderRow.id,
						paymentRow.id,
						referenceTime,
					);

					if (
						hasOtherActivePayment ||
						FINALIZED_ORDER_STATUSES.has(orderRow.orderStatus)
					) {
						action = FINALIZED_ORDER_STATUSES.has(orderRow.orderStatus)
							? "ignored_out_of_order"
							: "payment_attempt_closed";
					} else {
						const cancelReason = resolveCancellationReason(targetPaymentStatus);
						await releaseOrderStock(tx, {
							order: orderRow,
							referenceTime,
							reason: cancelReason,
						});

						await tx
							.update(orders)
							.set({
								orderStatus: "cancelled",
								paymentStatus:
									targetPaymentStatus === "expire" ? "expired" : "failed",
								cancelledAt: referenceTime,
								cancelReason,
								updatedAt: referenceTime,
							})
							.where(eq(orders.id, orderRow.id));

						action = "cancelled";
					}
				}

				return {
					status: "ok" as const,
					idempotentReplay: false,
					action,
					midtransOrderId: payload.order_id,
					orderId: orderRow.id,
				};
			});

			if (settledEvent && onPaymentSettled) {
				try {
					await onPaymentSettled(settledEvent);
				} catch (error) {
					console.error(
						"[Webhook Email Hook Error] Gagal memicu notifikasi konfirmasi pesanan:",
						error,
					);
				}
			}

			return txResult;
		},
	};
}

export const webhookHandlerService = createWebhookHandlerService();
