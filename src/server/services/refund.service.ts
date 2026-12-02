import { and, count, desc, eq, inArray, type SQL, sql } from "drizzle-orm";
import { type Database, db } from "@/db";
import { paymentRefunds, payments } from "@/db/schema/logistics";
import { orderItems, orders, returnRequests } from "@/db/schema/orders";
import { buildPaginationMeta } from "@/server/lib/query-utils";
import {
	buildDefaultRefundReason,
	evaluateRefundChannel,
	generateRefundKey,
	mapRefundRecordToDto,
} from "@/server/lib/refund-helpers";
import { reconcileConfirmedRefundInTx } from "@/server/lib/refund-reconciliation";
import { ApiDomainError } from "@/server/middleware/error-handler";
import { midtransService } from "@/server/services/midtrans.service";
import type { ServiceActor } from "@/server/types/common";
import type { MidtransRefundResult } from "@/server/types/midtrans";
import type {
	MidtransRefundGateway,
	PaymentRefundRecord,
	RefundHydrationMaps,
	RefundOrderItemRecord,
	RefundOrderRecord,
	RefundPaymentRecord,
	RefundRepository,
	RefundReturnRecord,
	RefundService,
	RefundServiceDeps,
} from "@/server/types/refunds";
import {
	type AdminRefundsListResponse,
	type AdminRefundsQuery,
	type ConfirmManualRefundInput,
	type ExecuteAdminRefundInput,
	type ManualBankAccountInput,
	type ManualBankInfoSnapshot,
	manualBankAccountSchema,
	type PaymentRefundDto,
	type RefundActionResponse,
} from "@/shared/schemas/refunds";

const SETTLED_OR_REFUNDED_PAYMENT_STATUSES = [
	"settlement",
	"capture",
	"partial_refund",
	"refund",
] as const;

const CUSTOMER_BANK_EDITABLE_RMA_STATUSES = new Set([
	"requested",
	"approved",
	"item_shipped_back",
	"qc_passed",
]);

export function createDrizzleRefundRepository(
	database: Database,
): RefundRepository {
	return {
		async findReturnById(returnId: string): Promise<RefundReturnRecord | null> {
			const [row] = await database
				.select({
					id: returnRequests.id,
					rmaNumber: returnRequests.rmaNumber,
					orderId: returnRequests.orderId,
					orderItemId: returnRequests.orderItemId,
					userId: returnRequests.userId,
					requestType: returnRequests.requestType,
					reasonCode: returnRequests.reasonCode,
					reasonDetail: returnRequests.reasonDetail,
					status: returnRequests.status,
					refundAmountIdr: returnRequests.refundAmountIdr,
				})
				.from(returnRequests)
				.where(eq(returnRequests.id, returnId))
				.limit(1);

			return row ?? null;
		},

		async findOrderById(orderId: string): Promise<RefundOrderRecord | null> {
			const [row] = await database
				.select({
					id: orders.id,
					orderNumber: orders.orderNumber,
					paymentStatus: orders.paymentStatus,
					grandTotalIdr: orders.grandTotalIdr,
				})
				.from(orders)
				.where(eq(orders.id, orderId))
				.limit(1);

			return row ?? null;
		},

		async findOrderItemById(
			orderItemId: string,
		): Promise<RefundOrderItemRecord | null> {
			const [row] = await database
				.select({
					id: orderItems.id,
					subtotalIdr: orderItems.subtotalIdr,
					productNameSnapshot: orderItems.productNameSnapshot,
				})
				.from(orderItems)
				.where(eq(orderItems.id, orderItemId))
				.limit(1);

			return row ?? null;
		},

		async findSettledPaymentByOrderId(
			orderId: string,
		): Promise<RefundPaymentRecord | null> {
			const [row] = await database
				.select({
					id: payments.id,
					orderId: payments.orderId,
					midtransOrderId: payments.midtransOrderId,
					midtransTransactionId: payments.midtransTransactionId,
					paymentType: payments.paymentType,
					acquiringBank: payments.acquiringBank,
					grossAmountIdr: payments.grossAmountIdr,
					midtransStatus: payments.midtransStatus,
					settledAt: payments.settledAt,
					createdAt: payments.createdAt,
				})
				.from(payments)
				.where(
					and(
						eq(payments.orderId, orderId),
						inArray(payments.midtransStatus, [
							...SETTLED_OR_REFUNDED_PAYMENT_STATUSES,
						]),
					),
				)
				.orderBy(desc(payments.settledAt), desc(payments.createdAt))
				.limit(1);

			return row ?? null;
		},

		async findRefundById(
			refundId: string,
		): Promise<PaymentRefundRecord | null> {
			const [row] = await database
				.select()
				.from(paymentRefunds)
				.where(eq(paymentRefunds.id, refundId))
				.limit(1);

			return row ?? null;
		},

		async findRefundByReturnId(
			returnId: string,
		): Promise<PaymentRefundRecord | null> {
			const [row] = await database
				.select()
				.from(paymentRefunds)
				.where(eq(paymentRefunds.returnRequestId, returnId))
				.orderBy(desc(paymentRefunds.createdAt))
				.limit(1);

			return row ?? null;
		},

		async findRefundsByReturnIds(
			returnIds: readonly string[],
		): Promise<PaymentRefundRecord[]> {
			if (returnIds.length === 0) return [];
			return database
				.select()
				.from(paymentRefunds)
				.where(inArray(paymentRefunds.returnRequestId, [...returnIds]))
				.orderBy(desc(paymentRefunds.createdAt));
		},

		async sumConfirmedRefundsForPayment(paymentId: string): Promise<number> {
			const [row] = await database
				.select({
					total: sql<number>`COALESCE(SUM(${paymentRefunds.amountIdr}), 0)`,
				})
				.from(paymentRefunds)
				.where(
					and(
						eq(paymentRefunds.paymentId, paymentId),
						eq(paymentRefunds.status, "confirmed"),
					),
				);

			return Number(row?.total ?? 0);
		},

		async listAdminRefunds(
			query: AdminRefundsQuery,
		): Promise<{ rows: PaymentRefundRecord[]; total: number }> {
			const conditions: SQL[] = [];
			if (query.status) {
				conditions.push(eq(paymentRefunds.status, query.status));
			}
			if (query.refundChannel) {
				conditions.push(eq(paymentRefunds.refundChannel, query.refundChannel));
			}

			const whereClause =
				conditions.length > 0 ? and(...conditions) : undefined;
			const offset = (query.page - 1) * query.limit;

			const [countRows, rows] = await Promise.all([
				database
					.select({ total: count() })
					.from(paymentRefunds)
					.where(whereClause),
				database
					.select()
					.from(paymentRefunds)
					.where(whereClause)
					.orderBy(desc(paymentRefunds.createdAt), desc(paymentRefunds.id))
					.limit(query.limit)
					.offset(offset),
			]);

			return {
				rows,
				total: Number(countRows[0]?.total ?? 0),
			};
		},

		async loadHydrationMaps(
			records: readonly PaymentRefundRecord[],
		): Promise<RefundHydrationMaps> {
			const returnIds = Array.from(
				new Set(
					records
						.map((r) => r.returnRequestId)
						.filter((id): id is string => Boolean(id)),
				),
			);
			const paymentIds = Array.from(new Set(records.map((r) => r.paymentId)));

			const [returnRows, paymentRows] = await Promise.all([
				returnIds.length > 0
					? database
							.select({
								id: returnRequests.id,
								rmaNumber: returnRequests.rmaNumber,
								orderId: returnRequests.orderId,
							})
							.from(returnRequests)
							.where(inArray(returnRequests.id, returnIds))
					: Promise.resolve([]),
				paymentIds.length > 0
					? database
							.select({
								id: payments.id,
								orderId: payments.orderId,
								paymentType: payments.paymentType,
								acquiringBank: payments.acquiringBank,
							})
							.from(payments)
							.where(inArray(payments.id, paymentIds))
					: Promise.resolve([]),
			]);

			const orderIds = Array.from(
				new Set([
					...returnRows.map((r) => r.orderId),
					...paymentRows.map((p) => p.orderId),
				]),
			);
			const orderRows =
				orderIds.length > 0
					? await database
							.select({
								id: orders.id,
								orderNumber: orders.orderNumber,
								paymentStatus: orders.paymentStatus,
							})
							.from(orders)
							.where(inArray(orders.id, orderIds))
					: [];

			return {
				returnsById: new Map(returnRows.map((r) => [r.id, r])),
				ordersById: new Map(orderRows.map((o) => [o.id, o])),
				paymentsById: new Map(paymentRows.map((p) => [p.id, p])),
			};
		},

		async upsertCustomerManualBankInfo(params: {
			returnId: string;
			paymentId: string;
			refundKey: string;
			amountIdr: number;
			reason: string;
			bankInfo: ManualBankInfoSnapshot;
			now: Date;
		}): Promise<PaymentRefundRecord> {
			return database.transaction(async (tx) => {
				const [lockedRma] = await tx
					.select({ id: returnRequests.id })
					.from(returnRequests)
					.where(eq(returnRequests.id, params.returnId))
					.for("update");

				if (!lockedRma) {
					throw new ApiDomainError(404, {
						code: "RMA_NOT_FOUND",
						message: "Tiket retur tidak ditemukan.",
					});
				}

				const [existing] = await tx
					.select()
					.from(paymentRefunds)
					.where(eq(paymentRefunds.returnRequestId, params.returnId))
					.orderBy(desc(paymentRefunds.createdAt))
					.limit(1);

				if (existing) {
					if (existing.status === "confirmed") {
						throw new ApiDomainError(409, {
							code: "REFUND_ALREADY_CONFIRMED",
							message:
								"Refund sudah dikonfirmasi sehingga rekening tujuan tidak dapat diubah.",
						});
					}
					if (
						existing.status === "processing" ||
						(existing.status === "requested" &&
							existing.refundChannel === "midtrans_online")
					) {
						throw new ApiDomainError(409, {
							code: "REFUND_ALREADY_IN_PROGRESS",
							message:
								"Proses refund sedang berjalan sehingga data rekening tidak dapat diubah.",
						});
					}

					const [updated] = await tx
						.update(paymentRefunds)
						.set({
							refundChannel: "manual_bank_transfer",
							amountIdr: params.amountIdr,
							reason: params.reason,
							status: "requested",
							manualBankInfo: {
								...(existing.manualBankInfo ?? {}),
								...params.bankInfo,
							},
							updatedAt: params.now,
						})
						.where(eq(paymentRefunds.id, existing.id))
						.returning();

					return updated;
				}

				const [created] = await tx
					.insert(paymentRefunds)
					.values({
						paymentId: params.paymentId,
						returnRequestId: params.returnId,
						refundKey: params.refundKey,
						refundChannel: "manual_bank_transfer",
						amountIdr: params.amountIdr,
						reason: params.reason,
						status: "requested",
						manualBankInfo: params.bankInfo,
						createdAt: params.now,
						updatedAt: params.now,
					})
					.returning();

				return created;
			});
		},

		async claimOnlineRefundExecution(params: {
			returnId: string;
			paymentId: string;
			refundKey: string;
			amountIdr: number;
			reason: string;
			initiatedBy: string;
			now: Date;
		}): Promise<PaymentRefundRecord> {
			return database.transaction(async (tx) => {
				const [lockedRma] = await tx
					.select({ id: returnRequests.id })
					.from(returnRequests)
					.where(eq(returnRequests.id, params.returnId))
					.for("update");

				if (!lockedRma) {
					throw new ApiDomainError(404, {
						code: "RMA_NOT_FOUND",
						message: "Tiket retur tidak ditemukan.",
					});
				}

				const [existing] = await tx
					.select()
					.from(paymentRefunds)
					.where(eq(paymentRefunds.returnRequestId, params.returnId))
					.orderBy(desc(paymentRefunds.createdAt))
					.limit(1);

				if (existing) {
					if (existing.status === "confirmed") {
						throw new ApiDomainError(409, {
							code: "REFUND_ALREADY_CONFIRMED",
							message: "Refund untuk tiket RMA ini sudah dikonfirmasi selesai.",
						});
					}
					if (
						existing.status === "processing" ||
						(existing.status === "requested" &&
							existing.refundChannel === "midtrans_online")
					) {
						throw new ApiDomainError(409, {
							code: "REFUND_ALREADY_IN_PROGRESS",
							message: `Pengajuan refund online (${existing.refundKey}) sedang diproses atau menunggu konfirmasi bank dari Midtrans.`,
							details: {
								refundId: existing.id,
								refundKey: existing.refundKey,
								status: existing.status,
							},
						});
					}

					const [claimed] = await tx
						.update(paymentRefunds)
						.set({
							refundChannel: "midtrans_online",
							amountIdr: params.amountIdr,
							reason: params.reason,
							status: "processing",
							initiatedBy: params.initiatedBy,
							updatedAt: params.now,
						})
						.where(eq(paymentRefunds.id, existing.id))
						.returning();

					return claimed;
				}

				const [inserted] = await tx
					.insert(paymentRefunds)
					.values({
						paymentId: params.paymentId,
						returnRequestId: params.returnId,
						refundKey: params.refundKey,
						refundChannel: "midtrans_online",
						amountIdr: params.amountIdr,
						reason: params.reason,
						status: "processing",
						initiatedBy: params.initiatedBy,
						createdAt: params.now,
						updatedAt: params.now,
					})
					.returning();

				return inserted;
			});
		},

		async finalizeOnlineRefundAttempt(params: {
			refundId: string;
			returnId: string;
			paymentId: string;
			orderId: string;
			paymentGrossAmountIdr: number;
			gatewayResult: MidtransRefundResult;
			now: Date;
		}): Promise<PaymentRefundRecord> {
			return database.transaction(async (tx) => {
				const { gatewayResult } = params;
				const nextStatus =
					gatewayResult.outcome === "confirmed"
						? "confirmed"
						: gatewayResult.outcome === "requested"
							? "requested"
							: "failed";
				const bankConfirmedAt =
					gatewayResult.outcome === "confirmed"
						? (gatewayResult.bankConfirmedAt ?? params.now)
						: null;

				const [updated] = await tx
					.update(paymentRefunds)
					.set({
						status: nextStatus,
						midtransRefundId: gatewayResult.midtransRefundId,
						bankConfirmedAt,
						updatedAt: params.now,
					})
					.where(eq(paymentRefunds.id, params.refundId))
					.returning();

				if (nextStatus === "confirmed") {
					await reconcileConfirmedRefundInTx(tx, {
						paymentId: params.paymentId,
						orderId: params.orderId,
						returnRequestId: params.returnId,
						paymentGrossAmountIdr: params.paymentGrossAmountIdr,
						now: params.now,
					});
				}

				return updated;
			});
		},

		async executeManualRefund(params: {
			returnId: string;
			paymentId: string;
			orderId: string;
			paymentGrossAmountIdr: number;
			refundKey: string;
			amountIdr: number;
			reason: string;
			bankInfo: ManualBankInfoSnapshot;
			initiatedBy: string;
			confirmNow: boolean;
			now: Date;
		}): Promise<PaymentRefundRecord> {
			return database.transaction(async (tx) => {
				const [lockedRma] = await tx
					.select({ id: returnRequests.id })
					.from(returnRequests)
					.where(eq(returnRequests.id, params.returnId))
					.for("update");

				if (!lockedRma) {
					throw new ApiDomainError(404, {
						code: "RMA_NOT_FOUND",
						message: "Tiket retur tidak ditemukan.",
					});
				}

				const [existing] = await tx
					.select()
					.from(paymentRefunds)
					.where(eq(paymentRefunds.returnRequestId, params.returnId))
					.orderBy(desc(paymentRefunds.createdAt))
					.limit(1);

				if (existing) {
					if (existing.status === "confirmed") {
						throw new ApiDomainError(409, {
							code: "REFUND_ALREADY_CONFIRMED",
							message: "Refund untuk tiket RMA ini sudah dikonfirmasi selesai.",
						});
					}
					if (
						existing.refundChannel === "midtrans_online" &&
						(existing.status === "requested" ||
							existing.status === "processing")
					) {
						throw new ApiDomainError(409, {
							code: "REFUND_ALREADY_IN_PROGRESS",
							message:
								"Refund online Midtrans untuk tiket RMA ini sedang diproses.",
						});
					}
				}

				const targetStatus = params.confirmNow ? "confirmed" : "processing";
				const bankConfirmedAt = params.confirmNow ? params.now : null;

				const saved = existing
					? (
							await tx
								.update(paymentRefunds)
								.set({
									refundChannel: "manual_bank_transfer",
									amountIdr: params.amountIdr,
									reason: params.reason,
									status: targetStatus,
									bankConfirmedAt,
									manualBankInfo: {
										...(existing.manualBankInfo ?? {}),
										...params.bankInfo,
									},
									initiatedBy: params.initiatedBy,
									updatedAt: params.now,
								})
								.where(eq(paymentRefunds.id, existing.id))
								.returning()
						)[0]
					: (
							await tx
								.insert(paymentRefunds)
								.values({
									paymentId: params.paymentId,
									returnRequestId: params.returnId,
									refundKey: params.refundKey,
									refundChannel: "manual_bank_transfer",
									amountIdr: params.amountIdr,
									reason: params.reason,
									status: targetStatus,
									bankConfirmedAt,
									manualBankInfo: params.bankInfo,
									initiatedBy: params.initiatedBy,
									createdAt: params.now,
									updatedAt: params.now,
								})
								.returning()
						)[0];

				if (params.confirmNow) {
					await reconcileConfirmedRefundInTx(tx, {
						paymentId: params.paymentId,
						orderId: params.orderId,
						returnRequestId: params.returnId,
						paymentGrossAmountIdr: params.paymentGrossAmountIdr,
						now: params.now,
					});
				}

				return saved;
			});
		},

		async confirmManualRefund(params: {
			refundId: string;
			proofImageUrl: string;
			transferReference?: string;
			notes?: string;
			confirmedBy: string;
			now: Date;
		}): Promise<PaymentRefundRecord> {
			return database.transaction(async (tx) => {
				const [lockedRefund] = await tx
					.select()
					.from(paymentRefunds)
					.where(eq(paymentRefunds.id, params.refundId))
					.for("update");

				if (!lockedRefund) {
					throw new ApiDomainError(404, {
						code: "REFUND_NOT_FOUND",
						message: "Catatan refund tidak ditemukan.",
					});
				}

				if (lockedRefund.refundChannel !== "manual_bank_transfer") {
					throw new ApiDomainError(409, {
						code: "INVALID_REFUND_CHANNEL",
						message:
							"Konfirmasi bukti transfer manual hanya berlaku untuk refund berkanal manual_bank_transfer.",
					});
				}

				if (lockedRefund.status === "confirmed") {
					throw new ApiDomainError(409, {
						code: "REFUND_ALREADY_CONFIRMED",
						message: "Refund transfer bank ini sudah dikonfirmasi sebelumnya.",
					});
				}

				if (lockedRefund.status === "failed") {
					throw new ApiDomainError(409, {
						code: "INVALID_REFUND_STATUS",
						message:
							"Refund berstatus failed tidak dapat langsung dikonfirmasi.",
					});
				}

				if (
					!lockedRefund.manualBankInfo?.bankName ||
					!lockedRefund.manualBankInfo?.accountNumber ||
					!lockedRefund.manualBankInfo?.accountHolderName
				) {
					throw new ApiDomainError(409, {
						code: "MANUAL_BANK_INFO_REQUIRED",
						message:
							"Data rekening bank tujuan pelanggan belum lengkap pada catatan refund.",
					});
				}

				const [paymentRow] = await tx
					.select({
						id: payments.id,
						orderId: payments.orderId,
						grossAmountIdr: payments.grossAmountIdr,
					})
					.from(payments)
					.where(eq(payments.id, lockedRefund.paymentId))
					.for("update");

				if (!paymentRow) {
					throw new ApiDomainError(404, {
						code: "PAYMENT_NOT_FOUND",
						message: "Pembayaran terkait refund tidak ditemukan.",
					});
				}

				const nextBankInfo: ManualBankInfoSnapshot = {
					...lockedRefund.manualBankInfo,
					proofImageUrl: params.proofImageUrl,
					...(params.transferReference?.trim()
						? { transferReference: params.transferReference.trim() }
						: {}),
					...(params.notes?.trim()
						? { confirmedNotes: params.notes.trim() }
						: {}),
				};

				const [confirmed] = await tx
					.update(paymentRefunds)
					.set({
						status: "confirmed",
						bankConfirmedAt: params.now,
						manualBankInfo: nextBankInfo,
						initiatedBy: lockedRefund.initiatedBy ?? params.confirmedBy,
						updatedAt: params.now,
					})
					.where(eq(paymentRefunds.id, lockedRefund.id))
					.returning();

				await reconcileConfirmedRefundInTx(tx, {
					paymentId: paymentRow.id,
					orderId: paymentRow.orderId,
					returnRequestId: lockedRefund.returnRequestId,
					paymentGrossAmountIdr: paymentRow.grossAmountIdr,
					now: params.now,
				});

				return confirmed;
			});
		},
	};
}

export function createRefundService(
	deps: RefundServiceDeps = {},
): RefundService {
	const repository = deps.repository ?? createDrizzleRefundRepository(db);
	const midtransGateway: MidtransRefundGateway =
		deps.midtransGateway ?? midtransService;
	const now = deps.now ?? (() => new Date());

	async function hydrateRefund(
		record: PaymentRefundRecord,
	): Promise<PaymentRefundDto> {
		const maps = await repository.loadHydrationMaps([record]);
		return mapRefundRecordToDto(record, maps);
	}

	async function resolveRefundBalance(
		payment: RefundPaymentRecord,
		rma: RefundReturnRecord,
		requestedAmountIdr?: number,
	): Promise<number> {
		const alreadyConfirmedIdr = await repository.sumConfirmedRefundsForPayment(
			payment.id,
		);
		const remainingRefundableIdr = Math.max(
			0,
			payment.grossAmountIdr - alreadyConfirmedIdr,
		);

		if (remainingRefundableIdr <= 0) {
			throw new ApiDomainError(409, {
				code: "NO_REFUNDABLE_BALANCE",
				message:
					"Seluruh nominal transaksi pembayaran ini sudah pernah di-refund.",
			});
		}

		if (requestedAmountIdr !== undefined) {
			if (requestedAmountIdr > remainingRefundableIdr) {
				throw new ApiDomainError(422, {
					code: "REFUND_AMOUNT_EXCEEDS_BALANCE",
					message: `Nominal refund (Rp ${requestedAmountIdr}) melebihi sisa saldo yang dapat di-refund (Rp ${remainingRefundableIdr}).`,
				});
			}
			return requestedAmountIdr;
		}

		const orderItem = await repository.findOrderItemById(rma.orderItemId);
		const targetAmount = rma.refundAmountIdr ?? orderItem?.subtotalIdr;
		if (!targetAmount || targetAmount <= 0) {
			throw new ApiDomainError(422, {
				code: "INVALID_REFUND_AMOUNT",
				message: "Nominal refund item tidak valid.",
			});
		}

		return Math.min(targetAmount, remainingRefundableIdr);
	}

	return {
		async submitCustomerRefundBankInfo(
			returnId: string,
			input: ManualBankAccountInput,
			actor: ServiceActor,
		): Promise<PaymentRefundDto> {
			const rma = await repository.findReturnById(returnId);
			if (!rma) {
				throw new ApiDomainError(404, {
					code: "RMA_NOT_FOUND",
					message: "Tiket retur tidak ditemukan.",
				});
			}

			if (rma.userId !== actor.id) {
				throw new ApiDomainError(403, {
					code: "FORBIDDEN",
					message:
						"Anda tidak memiliki izin mengubah data rekening pada tiket retur ini.",
				});
			}

			if (rma.requestType !== "refund") {
				throw new ApiDomainError(409, {
					code: "NOT_REFUND_REQUEST",
					message:
						"Data rekening bank tujuan hanya diperlukan untuk tiket retur berjenis refund.",
				});
			}

			if (!CUSTOMER_BANK_EDITABLE_RMA_STATUSES.has(rma.status)) {
				throw new ApiDomainError(409, {
					code: "INVALID_RMA_STATUS",
					message: `Data rekening bank tidak dapat diperbarui pada status RMA '${rma.status}'.`,
				});
			}

			const payment = await repository.findSettledPaymentByOrderId(rma.orderId);
			if (!payment) {
				throw new ApiDomainError(409, {
					code: "NO_SETTLED_PAYMENT",
					message:
						"Pesanan belum memiliki transaksi pembayaran terkonfirmasi untuk di-refund.",
				});
			}

			const referenceTime = now();
			const amountIdr = await resolveRefundBalance(payment, rma);
			const saved = await repository.upsertCustomerManualBankInfo({
				returnId: rma.id,
				paymentId: payment.id,
				refundKey: generateRefundKey(rma.rmaNumber, referenceTime),
				amountIdr,
				reason: buildDefaultRefundReason(rma),
				bankInfo: {
					bankName: input.bankName,
					accountNumber: input.accountNumber,
					accountHolderName: input.accountHolderName,
					submittedAt: referenceTime.toISOString(),
				},
				now: referenceTime,
			});

			return hydrateRefund(saved);
		},

		async executeReturnRefund(
			returnId: string,
			input: ExecuteAdminRefundInput,
			actor: ServiceActor,
		): Promise<RefundActionResponse> {
			const rma = await repository.findReturnById(returnId);
			if (!rma) {
				throw new ApiDomainError(404, {
					code: "RMA_NOT_FOUND",
					message: "Tiket retur tidak ditemukan.",
				});
			}

			if (rma.requestType !== "refund") {
				throw new ApiDomainError(409, {
					code: "INVALID_RMA_REQUEST_TYPE",
					message:
						"Eksekusi refund hanya berlaku untuk tiket RMA berjenis pengembalian dana (refund).",
				});
			}

			if (rma.status !== "qc_passed") {
				throw new ApiDomainError(409, {
					code: "INVALID_RMA_STATUS",
					message: `Refund hanya dapat dieksekusi setelah barang lolos inspeksi QC gudang (status saat ini: ${rma.status}).`,
				});
			}

			const [order, payment, existingRefund] = await Promise.all([
				repository.findOrderById(rma.orderId),
				repository.findSettledPaymentByOrderId(rma.orderId),
				repository.findRefundByReturnId(rma.id),
			]);

			if (!order) {
				throw new ApiDomainError(404, {
					code: "ORDER_NOT_FOUND",
					message: "Pesanan terkait tiket retur tidak ditemukan.",
				});
			}

			if (!payment) {
				throw new ApiDomainError(409, {
					code: "NO_SETTLED_PAYMENT",
					message:
						"Tidak ditemukan transaksi pembayaran settled/capture untuk pesanan ini.",
				});
			}

			const referenceTime = now();
			const amountIdr = await resolveRefundBalance(
				payment,
				rma,
				input.amountIdr,
			);
			const reason = input.reason?.trim() || buildDefaultRefundReason(rma);
			const channelEvaluation = evaluateRefundChannel(payment, referenceTime);

			if (channelEvaluation.channel === "midtrans_online") {
				const claimed = await repository.claimOnlineRefundExecution({
					returnId: rma.id,
					paymentId: payment.id,
					refundKey: generateRefundKey(rma.rmaNumber, referenceTime),
					amountIdr,
					reason,
					initiatedBy: actor.id,
					now: referenceTime,
				});

				const gatewayResult = await midtransGateway.refundPaymentTransaction({
					midtransOrderId: payment.midtransOrderId,
					refundKey: claimed.refundKey,
					amountIdr,
					reason,
				});

				const finalized = await repository.finalizeOnlineRefundAttempt({
					refundId: claimed.id,
					returnId: rma.id,
					paymentId: payment.id,
					orderId: order.id,
					paymentGrossAmountIdr: payment.grossAmountIdr,
					gatewayResult,
					now: now(),
				});

				if (gatewayResult.outcome === "rejected") {
					throw new ApiDomainError(422, {
						code: "MIDTRANS_REFUND_REJECTED",
						message: `Midtrans menolak refund online: ${gatewayResult.message}. Gunakan alur transfer bank manual bila diperlukan.`,
						details: {
							refundId: finalized.id,
							refundKey: finalized.refundKey,
							statusCode: gatewayResult.statusCode,
							fallbackChannel: "manual_bank_transfer",
						},
					});
				}

				if (gatewayResult.outcome === "failed") {
					throw new ApiDomainError(502, {
						code: "MIDTRANS_REFUND_FAILED",
						message: `Gagal menghubungi Midtrans Refund API: ${gatewayResult.message}. Silakan coba ulang dengan aman menggunakan refund_key yang sama.`,
						details: {
							refundId: finalized.id,
							refundKey: finalized.refundKey,
							retryable: true,
						},
					});
				}

				return {
					refund: await hydrateRefund(finalized),
					channelEvaluation,
					nextAction:
						finalized.status === "confirmed"
							? "completed"
							: "await_midtrans_webhook",
				};
			}

			// Manual bank transfer channel (VA, OTC, BNPL, or expired online window)
			const candidateBankInfo =
				input.manualBankInfo ?? existingRefund?.manualBankInfo ?? null;
			const parsedBankInfo = manualBankAccountSchema.safeParse(
				candidateBankInfo
					? {
							bankName: candidateBankInfo.bankName,
							accountNumber: candidateBankInfo.accountNumber,
							accountHolderName: candidateBankInfo.accountHolderName,
						}
					: null,
			);

			if (!parsedBankInfo.success) {
				throw new ApiDomainError(409, {
					code: "MANUAL_BANK_INFO_REQUIRED",
					message:
						"Pembayaran kanal VA/OTC/BNPL dialihkan ke transfer bank manual, namun data rekening tujuan pelanggan belum tersedia atau belum valid.",
					details: {
						channelEvaluation,
						requiresCustomerBankInfo: true,
					},
				});
			}

			const mergedBankInfo: ManualBankInfoSnapshot = {
				...parsedBankInfo.data,
				submittedAt:
					existingRefund?.manualBankInfo?.submittedAt ??
					referenceTime.toISOString(),
				...(input.proofImageUrl ? { proofImageUrl: input.proofImageUrl } : {}),
				...(input.transferReference?.trim()
					? { transferReference: input.transferReference.trim() }
					: {}),
			};

			const savedManual = await repository.executeManualRefund({
				returnId: rma.id,
				paymentId: payment.id,
				orderId: order.id,
				paymentGrossAmountIdr: payment.grossAmountIdr,
				refundKey:
					existingRefund?.refundKey ??
					generateRefundKey(rma.rmaNumber, referenceTime),
				amountIdr,
				reason,
				bankInfo: mergedBankInfo,
				initiatedBy: actor.id,
				confirmNow: Boolean(input.proofImageUrl),
				now: referenceTime,
			});

			return {
				refund: await hydrateRefund(savedManual),
				channelEvaluation,
				nextAction:
					savedManual.status === "confirmed"
						? "completed"
						: "upload_transfer_proof",
			};
		},

		async confirmManualRefund(
			refundId: string,
			input: ConfirmManualRefundInput,
			actor: ServiceActor,
		): Promise<RefundActionResponse> {
			const confirmed = await repository.confirmManualRefund({
				refundId,
				proofImageUrl: input.proofImageUrl,
				transferReference: input.transferReference,
				notes: input.notes,
				confirmedBy: actor.id,
				now: now(),
			});

			const hydrated = await hydrateRefund(confirmed);
			return {
				refund: hydrated,
				channelEvaluation: {
					channel: "manual_bank_transfer",
					paymentType: hydrated.paymentType,
					acquiringBank: hydrated.acquiringBank,
					onlineWindowExpired: false,
					reason: "Bukti transfer bank manual telah diverifikasi oleh admin.",
				},
				nextAction: "completed",
			};
		},

		async listAdminRefunds(
			query: AdminRefundsQuery,
		): Promise<AdminRefundsListResponse> {
			const { rows, total } = await repository.listAdminRefunds(query);
			const maps = await repository.loadHydrationMaps(rows);
			return {
				items: rows.map((row) => mapRefundRecordToDto(row, maps)),
				pagination: buildPaginationMeta(query.page, query.limit, total),
			};
		},

		async getAdminRefundById(refundId: string): Promise<PaymentRefundDto> {
			const existing = await repository.findRefundById(refundId);
			if (!existing) {
				throw new ApiDomainError(404, {
					code: "REFUND_NOT_FOUND",
					message: "Catatan refund tidak ditemukan.",
				});
			}
			return hydrateRefund(existing);
		},
	};
}

export const refundService = createRefundService();
