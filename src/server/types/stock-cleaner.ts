import type { Database } from "@/db";
import type { MidtransCancelOutcome, MidtransService } from "./midtrans";

export interface StockCleanerLogger {
	info(message: string, meta?: Record<string, unknown>): void;
	warn(message: string, meta?: Record<string, unknown>): void;
	error(message: string, meta?: Record<string, unknown>): void;
}

export interface StockCleanerWorkerDeps {
	db?: Database;
	midtransGateway?: Pick<MidtransService, "cancelPaymentTransaction"> | null;
	now?: () => Date;
	logger?: StockCleanerLogger;
}

export interface StockCleanerRunOptions {
	batchSize?: number;
	maxBatches?: number;
	dryRun?: boolean;
}

export interface MidtransCancelAttemptSummary {
	paymentId: string;
	orderId: string;
	orderNumber: string;
	midtransOrderId: string;
	outcome: MidtransCancelOutcome;
	message: string;
}

export interface CancelledExpiredOrderSummary {
	id: string;
	orderNumber: string;
	reservedUntil: string;
	releasedUnits: number;
	midtransOrderIds: string[];
}

export interface StockCleanerRunResult {
	runId: string;
	dryRun: boolean;
	startedAt: string;
	finishedAt: string;
	durationMs: number;
	batchesProcessed: number;
	cancelledOrderCount: number;
	releasedVariantUnits: number;
	midtransCancelledCount: number;
	midtransSkippedCount: number;
	midtransFailedCount: number;
	cancelledOrders: CancelledExpiredOrderSummary[];
	midtransCancelOutcomes: MidtransCancelAttemptSummary[];
}

export interface StockCleanerWorker {
	run(options?: StockCleanerRunOptions): Promise<StockCleanerRunResult>;
}
