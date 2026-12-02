import { privacyService } from "@/server/services/privacy.service";
import type {
	DsrEscalationLogger,
	DsrEscalationRunOptions,
	DsrEscalationWorker,
	DsrEscalationWorkerDeps,
} from "@/server/types/privacy";
import type { DsrEscalationSweepResponse } from "@/shared/schemas/privacy";

const defaultLogger: DsrEscalationLogger = {
	info(message, meta) {
		if (meta) console.info(message, meta);
		else console.info(message);
	},
	warn(message, meta) {
		if (meta) console.warn(message, meta);
		else console.warn(message);
	},
	error(message, meta) {
		if (meta) console.error(message, meta);
		else console.error(message);
	},
};

export function createDsrEscalationWorker(
	deps: DsrEscalationWorkerDeps = {},
): DsrEscalationWorker {
	const service = deps.privacyService ?? privacyService;
	const logger = deps.logger ?? defaultLogger;

	return {
		async run(
			options: DsrEscalationRunOptions = {},
		): Promise<DsrEscalationSweepResponse> {
			const result = await service.runSlaEscalationCheck(options);

			if (result.eligibleCount > 0) {
				logger.warn(
					`[DsrEscalationWorker] Run ${result.runId} (dryRun=${result.dryRun}): ${result.eligibleCount} DSR ticket(s) within H-${options.horizonHours ?? 24}h SLA window, escalated=${result.escalatedCount}.`,
					{
						runId: result.runId,
						eligibleCount: result.eligibleCount,
						escalatedCount: result.escalatedCount,
						ticketIds: result.tickets.map((t) => t.id),
					},
				);
			} else {
				logger.info(
					`[DsrEscalationWorker] Run ${result.runId} (dryRun=${result.dryRun}): zero DSR tickets require H-24h escalation.`,
				);
			}

			return result;
		},
	};
}

export const dsrEscalationWorker = createDsrEscalationWorker();
