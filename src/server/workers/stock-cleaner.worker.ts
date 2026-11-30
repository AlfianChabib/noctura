import { and, asc, eq, inArray, lt } from "drizzle-orm";
import { db } from "@/db";
import { payments } from "@/db/schema/logistics";
import { orderItems, orders } from "@/db/schema/orders";
import { releaseOrderStockBatch } from "@/server/lib/order-stock-mutations";
import { midtransService } from "@/server/services/midtrans.service";
import type {
	CancelledExpiredOrderSummary,
	MidtransCancelAttemptSummary,
	StockCleanerLogger,
	StockCleanerRunOptions,
	StockCleanerRunResult,
	StockCleanerWorker,
	StockCleanerWorkerDeps,
} from "@/server/types/stock-cleaner";

export const DEFAULT_STOCK_CLEANER_BATCH_SIZE = 50;
export const MAX_STOCK_CLEANER_BATCH_SIZE = 200;
export const DEFAULT_STOCK_CLEANER_MAX_BATCHES = 10;
export const AUTO_EXPIRED_MOVEMENT_NOTES = "Auto-expired reservation";
export const AUTO_EXPIRED_CANCEL_REASON = "Payment timeout";

const SETTLED_GATEWAY_STATUSES = new Set(["settlement", "capture"]);
const CANCELLABLE_GATEWAY_STATUSES = new Set(["initiated", "pending"]);

const defaultLogger: StockCleanerLogger = {
	info(message, meta) {
		if (meta) {
			console.info(message, meta);
		} else {
			console.info(message);
		}
	},
	warn(message, meta) {
		if (meta) {
			console.warn(message, meta);
		} else {
			console.warn(message);
		}
	},
	error(message, meta) {
		if (meta) {
			console.error(message, meta);
		} else {
			console.error(message);
		}
	},
};

function clampPositiveInt(
	value: number | undefined,
	fallback: number,
	max: number,
): number {
	if (value === undefined || !Number.isFinite(value)) {
		return fallback;
	}
	return Math.max(1, Math.min(max, Math.trunc(value)));
}

interface BatchCommitOutput {
	scannedCount: number;
	cancelledOrders: CancelledExpiredOrderSummary[];
	releasedUnits: number;
	paymentsToCancel: Array<{
		paymentId: string;
		orderId: string;
		orderNumber: string;
		midtransOrderId: string;
	}>;
}

export function createStockCleanerWorker(
	deps: StockCleanerWorkerDeps = {},
): StockCleanerWorker {
	const database = deps.db ?? db;
	const midtransGateway =
		deps.midtransGateway === undefined ? midtransService : deps.midtransGateway;
	const now = deps.now ?? (() => new Date());
	const logger = deps.logger ?? defaultLogger;

	async function runDryScan(
		runId: string,
		startedAt: Date,
		batchSize: number,
	): Promise<StockCleanerRunResult> {
		const expiredOrders = await database
			.select({
				id: orders.id,
				orderNumber: orders.orderNumber,
				reservedUntil: orders.reservedUntil,
			})
			.from(orders)
			.where(
				and(
					eq(orders.orderStatus, "pending_payment"),
					lt(orders.reservedUntil, startedAt),
				),
			)
			.orderBy(asc(orders.reservedUntil), asc(orders.id))
			.limit(batchSize);

		const orderIds = expiredOrders.map((order) => order.id);
		const [itemRows, paymentRows] =
			orderIds.length > 0
				? await Promise.all([
						database
							.select({
								orderId: orderItems.orderId,
								quantity: orderItems.quantity,
							})
							.from(orderItems)
							.where(inArray(orderItems.orderId, orderIds)),
						database
							.select({
								orderId: payments.orderId,
								midtransOrderId: payments.midtransOrderId,
								midtransStatus: payments.midtransStatus,
							})
							.from(payments)
							.where(inArray(payments.orderId, orderIds)),
					])
				: [[], []];

		const unitsByOrderId = new Map<string, number>();
		let totalUnits = 0;
		for (const item of itemRows) {
			unitsByOrderId.set(
				item.orderId,
				(unitsByOrderId.get(item.orderId) ?? 0) + item.quantity,
			);
			totalUnits += item.quantity;
		}

		const midtransIdsByOrderId = new Map<string, string[]>();
		for (const payment of paymentRows) {
			if (!CANCELLABLE_GATEWAY_STATUSES.has(payment.midtransStatus)) continue;
			const bucket = midtransIdsByOrderId.get(payment.orderId);
			if (bucket) {
				bucket.push(payment.midtransOrderId);
			} else {
				midtransIdsByOrderId.set(payment.orderId, [payment.midtransOrderId]);
			}
		}

		const cancelledOrders: CancelledExpiredOrderSummary[] = expiredOrders.map(
			(order) => ({
				id: order.id,
				orderNumber: order.orderNumber,
				reservedUntil: order.reservedUntil.toISOString(),
				releasedUnits: unitsByOrderId.get(order.id) ?? 0,
				midtransOrderIds: midtransIdsByOrderId.get(order.id) ?? [],
			}),
		);

		const finishedAt = now();
		const result: StockCleanerRunResult = {
			runId,
			dryRun: true,
			startedAt: startedAt.toISOString(),
			finishedAt: finishedAt.toISOString(),
			durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
			batchesProcessed: 1,
			cancelledOrderCount: cancelledOrders.length,
			releasedVariantUnits: totalUnits,
			midtransCancelledCount: 0,
			midtransSkippedCount: 0,
			midtransFailedCount: 0,
			cancelledOrders,
			midtransCancelOutcomes: [],
		};

		logger.info(
			`[StockCleanerWorker] Dry-run completed: ${result.cancelledOrderCount} expired orders eligible (${result.releasedVariantUnits} units).`,
			{
				runId: result.runId,
				dryRun: true,
				cancelledOrderCount: result.cancelledOrderCount,
				releasedVariantUnits: result.releasedVariantUnits,
				durationMs: result.durationMs,
			},
		);

		return result;
	}

	async function processSingleBatch(
		batchSize: number,
		referenceTime: Date,
	): Promise<BatchCommitOutput> {
		return database.transaction(async (tx) => {
			// SKIP LOCKED prevents blocking active checkouts or in-flight webhooks.
			const lockedOrders = await tx
				.select({
					id: orders.id,
					orderNumber: orders.orderNumber,
					userId: orders.userId,
					voucherId: orders.voucherId,
					reservedUntil: orders.reservedUntil,
				})
				.from(orders)
				.where(
					and(
						eq(orders.orderStatus, "pending_payment"),
						lt(orders.reservedUntil, referenceTime),
					),
				)
				.orderBy(asc(orders.reservedUntil), asc(orders.id))
				.limit(batchSize)
				.for("update", { skipLocked: true });

			if (lockedOrders.length === 0) {
				return {
					scannedCount: 0,
					cancelledOrders: [],
					releasedUnits: 0,
					paymentsToCancel: [],
				};
			}

			const lockedOrderIds = lockedOrders.map((order) => order.id);
			const paymentRows = await tx
				.select({
					id: payments.id,
					orderId: payments.orderId,
					midtransOrderId: payments.midtransOrderId,
					midtransStatus: payments.midtransStatus,
				})
				.from(payments)
				.where(inArray(payments.orderId, lockedOrderIds));

			const settledOrderIds = new Set<string>();
			const paymentsByOrderId = new Map<string, typeof paymentRows>();

			for (const payment of paymentRows) {
				if (SETTLED_GATEWAY_STATUSES.has(payment.midtransStatus)) {
					settledOrderIds.add(payment.orderId);
				}
				const bucket = paymentsByOrderId.get(payment.orderId);
				if (bucket) {
					bucket.push(payment);
				} else {
					paymentsByOrderId.set(payment.orderId, [payment]);
				}
			}

			const cancellableOrders = lockedOrders.filter((order) => {
				if (settledOrderIds.has(order.id)) {
					logger.warn(
						`[StockCleanerWorker] Skipping expired order ${order.orderNumber} because a settled payment row exists.`,
						{ orderId: order.id, orderNumber: order.orderNumber },
					);
					return false;
				}
				return true;
			});

			if (cancellableOrders.length === 0) {
				return {
					scannedCount: lockedOrders.length,
					cancelledOrders: [],
					releasedUnits: 0,
					paymentsToCancel: [],
				};
			}

			const { releasedUnits, releasedUnitsByOrderId } =
				await releaseOrderStockBatch(
					tx,
					cancellableOrders.map((order) => ({
						order,
						notes: AUTO_EXPIRED_MOVEMENT_NOTES,
						actorId: null,
					})),
					{ referenceTime, defaultActorId: null },
				);

			const cancellableOrderIds = cancellableOrders.map((order) => order.id);

			await tx
				.update(orders)
				.set({
					orderStatus: "cancelled",
					paymentStatus: "expired",
					cancelReason: AUTO_EXPIRED_CANCEL_REASON,
					cancelledAt: referenceTime,
					updatedAt: referenceTime,
				})
				.where(inArray(orders.id, cancellableOrderIds));

			const paymentsToCancel: BatchCommitOutput["paymentsToCancel"] = [];
			const paymentIdsToExpire: string[] = [];

			for (const order of cancellableOrders) {
				const orderPayments = paymentsByOrderId.get(order.id) ?? [];
				for (const payment of orderPayments) {
					if (CANCELLABLE_GATEWAY_STATUSES.has(payment.midtransStatus)) {
						paymentIdsToExpire.push(payment.id);
						paymentsToCancel.push({
							paymentId: payment.id,
							orderId: order.id,
							orderNumber: order.orderNumber,
							midtransOrderId: payment.midtransOrderId,
						});
					}
				}
			}

			if (paymentIdsToExpire.length > 0) {
				await tx
					.update(payments)
					.set({
						midtransStatus: "expire",
						updatedAt: referenceTime,
					})
					.where(inArray(payments.id, paymentIdsToExpire));
			}

			const cancelledOrders: CancelledExpiredOrderSummary[] =
				cancellableOrders.map((order) => ({
					id: order.id,
					orderNumber: order.orderNumber,
					reservedUntil: order.reservedUntil.toISOString(),
					releasedUnits: releasedUnitsByOrderId.get(order.id) ?? 0,
					midtransOrderIds: (paymentsByOrderId.get(order.id) ?? [])
						.filter((payment) =>
							CANCELLABLE_GATEWAY_STATUSES.has(payment.midtransStatus),
						)
						.map((payment) => payment.midtransOrderId),
				}));

			return {
				scannedCount: lockedOrders.length,
				cancelledOrders,
				releasedUnits,
				paymentsToCancel,
			};
		});
	}

	async function cancelPaymentsOnMidtrans(
		paymentsToCancel: BatchCommitOutput["paymentsToCancel"],
	): Promise<{
		cancelledCount: number;
		skippedCount: number;
		failedCount: number;
		outcomes: MidtransCancelAttemptSummary[];
	}> {
		if (!midtransGateway || paymentsToCancel.length === 0) {
			return {
				cancelledCount: 0,
				skippedCount: 0,
				failedCount: 0,
				outcomes: [],
			};
		}

		let cancelledCount = 0;
		let skippedCount = 0;
		let failedCount = 0;
		const outcomes: MidtransCancelAttemptSummary[] = [];

		for (const target of paymentsToCancel) {
			const cancelResult = await midtransGateway.cancelPaymentTransaction(
				target.midtransOrderId,
			);

			outcomes.push({
				paymentId: target.paymentId,
				orderId: target.orderId,
				orderNumber: target.orderNumber,
				midtransOrderId: target.midtransOrderId,
				outcome: cancelResult.outcome,
				message: cancelResult.message,
			});

			if (cancelResult.outcome === "cancelled") {
				cancelledCount += 1;
				try {
					await database
						.update(payments)
						.set({
							midtransStatus: "cancel",
							rawResponse: cancelResult.rawResponse ?? null,
							updatedAt: now(),
						})
						.where(
							and(
								eq(payments.id, target.paymentId),
								inArray(payments.midtransStatus, [
									"initiated",
									"pending",
									"expire",
								]),
							),
						);
				} catch (err) {
					logger.warn(
						`[StockCleanerWorker] Cancelled ${target.midtransOrderId} on Midtrans, but failed to update local payment status.`,
						{
							midtransOrderId: target.midtransOrderId,
							error: err instanceof Error ? err.message : String(err),
						},
					);
				}
			} else if (
				cancelResult.outcome === "not_found_on_gateway" ||
				cancelResult.outcome === "already_finalized"
			) {
				skippedCount += 1;
			} else {
				failedCount += 1;
				logger.warn(
					`[StockCleanerWorker] Failed to cancel Midtrans transaction ${target.midtransOrderId}: ${cancelResult.message}`,
					{
						midtransOrderId: target.midtransOrderId,
						orderNumber: target.orderNumber,
						httpStatus: cancelResult.httpStatus,
						statusCode: cancelResult.statusCode,
					},
				);
			}
		}

		return {
			cancelledCount,
			skippedCount,
			failedCount,
			outcomes,
		};
	}

	return {
		async run(
			options: StockCleanerRunOptions = {},
		): Promise<StockCleanerRunResult> {
			const runId = crypto.randomUUID();
			const startedAt = now();
			const batchSize = clampPositiveInt(
				options.batchSize,
				DEFAULT_STOCK_CLEANER_BATCH_SIZE,
				MAX_STOCK_CLEANER_BATCH_SIZE,
			);
			const maxBatches = clampPositiveInt(
				options.maxBatches,
				DEFAULT_STOCK_CLEANER_MAX_BATCHES,
				100,
			);

			if (options.dryRun) {
				return runDryScan(runId, startedAt, batchSize);
			}

			let batchesProcessed = 0;
			let releasedVariantUnits = 0;
			let midtransCancelledCount = 0;
			let midtransSkippedCount = 0;
			let midtransFailedCount = 0;
			const cancelledOrders: CancelledExpiredOrderSummary[] = [];
			const midtransCancelOutcomes: MidtransCancelAttemptSummary[] = [];

			for (let batchIndex = 0; batchIndex < maxBatches; batchIndex++) {
				const batchTime = now();
				const batchResult = await processSingleBatch(batchSize, batchTime);

				if (batchResult.scannedCount === 0) {
					break;
				}

				batchesProcessed += 1;
				releasedVariantUnits += batchResult.releasedUnits;
				cancelledOrders.push(...batchResult.cancelledOrders);

				// External Midtrans HTTP calls run outside the PostgreSQL transaction
				// so row locks are never held across network latency.
				const gatewaySummary = await cancelPaymentsOnMidtrans(
					batchResult.paymentsToCancel,
				);
				midtransCancelledCount += gatewaySummary.cancelledCount;
				midtransSkippedCount += gatewaySummary.skippedCount;
				midtransFailedCount += gatewaySummary.failedCount;
				midtransCancelOutcomes.push(...gatewaySummary.outcomes);

				if (batchResult.scannedCount < batchSize) {
					break;
				}
			}

			const finishedAt = now();
			const result: StockCleanerRunResult = {
				runId,
				dryRun: false,
				startedAt: startedAt.toISOString(),
				finishedAt: finishedAt.toISOString(),
				durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
				batchesProcessed,
				cancelledOrderCount: cancelledOrders.length,
				releasedVariantUnits,
				midtransCancelledCount,
				midtransSkippedCount,
				midtransFailedCount,
				cancelledOrders,
				midtransCancelOutcomes,
			};

			logger.info(
				`[StockCleanerWorker] Run ${result.runId} finished: cancelled ${result.cancelledOrderCount} expired order(s), released ${result.releasedVariantUnits} unit(s), Midtrans cancelled=${result.midtransCancelledCount} skipped=${result.midtransSkippedCount} failed=${result.midtransFailedCount}.`,
				{
					runId: result.runId,
					batchesProcessed: result.batchesProcessed,
					cancelledOrderCount: result.cancelledOrderCount,
					cancelledOrderNumbers: result.cancelledOrders.map(
						(o) => o.orderNumber,
					),
					releasedVariantUnits: result.releasedVariantUnits,
					midtransCancelledCount: result.midtransCancelledCount,
					midtransSkippedCount: result.midtransSkippedCount,
					midtransFailedCount: result.midtransFailedCount,
					durationMs: result.durationMs,
				},
			);

			return result;
		},
	};
}

export const stockCleanerWorker = createStockCleanerWorker();
