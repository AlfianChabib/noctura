import { pathToFileURL } from "node:url";
import { config } from "dotenv";
import type { StockCleanerRunOptions } from "@/server/types/stock-cleaner";

export function loadEnvCascade() {
	const mode = process.env.APP_ENV || process.env.NODE_ENV || "development";
	config({
		path: [`.env.${mode}.local`, `.env.${mode}`, ".env.local", ".env"],
	});
}

export function parseWorkerCliArgs(argv: readonly string[]): {
	help: boolean;
	options: StockCleanerRunOptions;
} {
	let help = false;
	const options: StockCleanerRunOptions = {};

	for (const arg of argv) {
		if (arg === "--help" || arg === "-h") {
			help = true;
			continue;
		}
		if (arg === "--dry-run") {
			options.dryRun = true;
			continue;
		}
		if (arg.startsWith("--batch-size=")) {
			const parsed = Number.parseInt(arg.slice("--batch-size=".length), 10);
			if (!Number.isFinite(parsed) || parsed < 1) {
				throw new Error(`Invalid --batch-size value: ${arg}`);
			}
			options.batchSize = parsed;
			continue;
		}
		if (arg.startsWith("--max-batches=")) {
			const parsed = Number.parseInt(arg.slice("--max-batches=".length), 10);
			if (!Number.isFinite(parsed) || parsed < 1) {
				throw new Error(`Invalid --max-batches value: ${arg}`);
			}
			options.maxBatches = parsed;
			continue;
		}
		throw new Error(`Unknown CLI argument: ${arg}`);
	}

	return { help, options };
}

export async function runStockWorkerCli(argv = process.argv.slice(2)) {
	const { help, options } = parseWorkerCliArgs(argv);

	if (help) {
		console.log(`Usage: tsx scripts/run-stock-worker.ts [options]

Options:
  --dry-run             Scan expired pending_payment orders without mutating DB or Midtrans
  --batch-size=<n>      Max orders locked per transaction (1-200, default: 50)
  --max-batches=<n>     Max batches per execution (1-100, default: 10)
  -h, --help            Show this help message`);
		return;
	}

	loadEnvCascade();

	const { stockCleanerWorker } = await import(
		"@/server/workers/stock-cleaner.worker"
	);

	const result = await stockCleanerWorker.run(options);

	console.log(
		`[run-stock-worker] runId=${result.runId} dryRun=${result.dryRun} cancelledOrders=${result.cancelledOrderCount} releasedUnits=${result.releasedVariantUnits} midtransCancelled=${result.midtransCancelledCount} midtransSkipped=${result.midtransSkippedCount} midtransFailed=${result.midtransFailedCount} durationMs=${result.durationMs}`,
	);

	if (result.cancelledOrders.length > 0) {
		console.table(
			result.cancelledOrders.map((order) => ({
				orderNumber: order.orderNumber,
				reservedUntil: order.reservedUntil,
				releasedUnits: order.releasedUnits,
				midtransAttempts: order.midtransOrderIds.join(", ") || "-",
			})),
		);
	}
}

const isDirectExecution =
	typeof process !== "undefined" &&
	Boolean(process.argv[1]) &&
	import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
	runStockWorkerCli()
		.then(() => process.exit(0))
		.catch((err) => {
			console.error("[run-stock-worker] Fatal worker execution error:", err);
			process.exit(1);
		});
}
