import { pathToFileURL } from "node:url";
import { config } from "dotenv";
import type { DsrEscalationRunOptions } from "@/server/types/privacy";

export function loadEnvCascade() {
	const mode = process.env.APP_ENV || process.env.NODE_ENV || "development";
	config({
		path: [`.env.${mode}.local`, `.env.${mode}`, ".env.local", ".env"],
	});
}

export function parseDsrWorkerCliArgs(argv: readonly string[]): {
	help: boolean;
	options: DsrEscalationRunOptions;
} {
	let help = false;
	const options: DsrEscalationRunOptions = {};

	for (const arg of argv) {
		if (arg === "--help" || arg === "-h") {
			help = true;
			continue;
		}
		if (arg === "--dry-run") {
			options.dryRun = true;
			continue;
		}
		if (arg.startsWith("--horizon-hours=")) {
			const parsed = Number.parseInt(arg.slice("--horizon-hours=".length), 10);
			if (!Number.isFinite(parsed) || parsed < 1) {
				throw new Error(`Invalid --horizon-hours value: ${arg}`);
			}
			options.horizonHours = parsed;
			continue;
		}
		throw new Error(`Unknown CLI argument: ${arg}`);
	}

	return { help, options };
}

export async function runDsrWorkerCli(argv = process.argv.slice(2)) {
	const { help, options } = parseDsrWorkerCliArgs(argv);

	if (help) {
		console.log(`Usage: tsx scripts/run-dsr-worker.ts [options]

Options:
  --dry-run               Inspect H-24h DSR escalation candidates without sending alerts
  --horizon-hours=<n>     Escalation horizon in calendar hours before 72h deadline (default: 24)
  -h, --help              Show this help message`);
		return;
	}

	loadEnvCascade();

	const { dsrEscalationWorker } = await import(
		"@/server/workers/dsr-escalation.worker"
	);

	const result = await dsrEscalationWorker.run(options);

	console.log(
		`[run-dsr-worker] runId=${result.runId} dryRun=${result.dryRun} eligibleCount=${result.eligibleCount} escalatedCount=${result.escalatedCount}`,
	);

	if (result.tickets.length > 0) {
		console.table(
			result.tickets.map((ticket) => ({
				id: ticket.id,
				requestType: ticket.requestType,
				status: ticket.status,
				remainingHours: ticket.remainingHours,
				slaState: ticket.slaState,
				deadlineAt: ticket.deadlineAt,
			})),
		);
	}
}

const isDirectExecution =
	typeof process !== "undefined" &&
	Boolean(process.argv[1]) &&
	import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
	runDsrWorkerCli()
		.then(() => process.exit(0))
		.catch((err) => {
			console.error("[run-dsr-worker] Fatal worker execution error:", err);
			process.exit(1);
		});
}
