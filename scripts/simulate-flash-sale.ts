import "dotenv/config";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { config } from "dotenv";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle as drizzleNodePg } from "drizzle-orm/node-postgres";
import { Hono, type MiddlewareHandler } from "hono";
import { Pool } from "pg";
import type { Database } from "@/db";
import { normalizeDatabaseUrl } from "@/db/connection-url";
import * as schema from "@/db/schema";
import { users } from "@/db/schema/auth";
import {
	categories,
	products,
	productVariants,
	stockMovements,
} from "@/db/schema/catalog";
import { payments, shipments } from "@/db/schema/logistics";
import { orderItems, orders } from "@/db/schema/orders";
import type { AuthEnv } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { timingMiddleware } from "@/server/middleware/timing";
import { createCheckoutRoute } from "@/server/routes/checkout";
import { createCheckoutService } from "@/server/services/checkout.service";
import type { SnapPaymentGateway } from "@/server/types/checkout";
import type { MidtransCancelResult } from "@/server/types/midtrans";
import type { StockCleanerLogger } from "@/server/types/stock-cleaner";
import { createStockCleanerWorker } from "@/server/workers/stock-cleaner.worker";
import type { CheckoutResponse } from "@/shared/schemas/checkout";
import type { ShippingQuoteResponse } from "@/shared/schemas/shipping";

export type DbDriverMode = "pg" | "neon";

export interface FlashSaleSimulationOptions {
	concurrency?: number;
	stockQuantity?: number;
	driver?: DbDriverMode;
	poolMax?: number;
	reportOutPath?: string | null;
	verifyAutoRelease?: boolean;
}

export interface LatencyStats {
	count: number;
	minMs: number;
	avgMs: number;
	p50Ms: number;
	p95Ms: number;
	p99Ms: number;
	maxMs: number;
}

export interface AutoReleaseVerificationResult {
	executed: boolean;
	cancelledOrderCount: number;
	releasedVariantUnits: number;
	midtransCancelledCount: number;
	finalStockQuantity: number;
	finalReservedQuantity: number;
	releaseMovementsCount: number;
	releaseMovementsQtySum: number;
	durationMs: number;
}

export interface FlashSaleSimulationResult {
	runId: string;
	startedAt: string;
	finishedAt: string;
	totalDurationMs: number;
	driver: DbDriverMode;
	concurrency: number;
	initialStock: number;
	variantName: string;
	variantSku: string;
	http201Count: number;
	http200Count: number;
	http409Count: number;
	unexpectedStatusCount: number;
	unexpectedStatuses: number[];
	snapTokensIssuedCount: number;
	deadlockCount: number;
	errorCodes: Record<string, number>;
	finalStockQuantity: number;
	finalReservedQuantity: number;
	oversellUnits: number;
	oversellRatePercent: number;
	persistedOrdersCount: number;
	persistedOrderItemsQtySum: number;
	persistedPaymentsCount: number;
	reserveMovementsQtySum: number;
	httpLatency: LatencyStats;
	txExecutionLatency: LatencyStats;
	amortizedTxMs: number;
	autoRelease: AutoReleaseVerificationResult | null;
	reportPath: string | null;
}

export const DEFAULT_REPORT_PATH = "docs/concurrency-load-test-report.md";

export function loadEnvCascade() {
	const mode = process.env.APP_ENV || process.env.NODE_ENV || "development";
	config({
		path: [`.env.${mode}.local`, `.env.${mode}`, ".env.local", ".env"],
	});
}

function parseBoundedInt(
	raw: string,
	flagName: string,
	min: number,
	max: number,
): number {
	const parsed = Number.parseInt(raw, 10);
	if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
		throw new Error(
			`Invalid ${flagName} value "${raw}". Expected integer between ${min} and ${max}.`,
		);
	}
	return parsed;
}

export function resolveSafeWorkspacePath(
	targetPath: string,
	workspaceRoot = process.cwd(),
): string {
	const rootResolved = path.resolve(workspaceRoot);
	const resolved = path.resolve(rootResolved, targetPath);
	const relative = path.relative(rootResolved, resolved);
	if (
		relative === "" ||
		relative.startsWith("..") ||
		path.isAbsolute(relative)
	) {
		throw new Error(
			`Unsafe report path "${targetPath}": path must stay within workspace root.`,
		);
	}
	return resolved;
}

export function parseSimulationCliArgs(argv: readonly string[]): {
	help: boolean;
	options: FlashSaleSimulationOptions;
} {
	let help = false;
	const options: FlashSaleSimulationOptions = {
		concurrency: 100,
		stockQuantity: 5,
		driver: "neon",
		reportOutPath: DEFAULT_REPORT_PATH,
		verifyAutoRelease: true,
	};

	for (const arg of argv) {
		if (arg === "--help" || arg === "-h") {
			help = true;
			continue;
		}
		if (arg === "--no-report") {
			options.reportOutPath = null;
			continue;
		}
		if (arg === "--skip-auto-release") {
			options.verifyAutoRelease = false;
			continue;
		}
		if (arg.startsWith("--concurrency=")) {
			options.concurrency = parseBoundedInt(
				arg.slice("--concurrency=".length),
				"--concurrency",
				10,
				500,
			);
			continue;
		}
		if (arg.startsWith("--stock=")) {
			options.stockQuantity = parseBoundedInt(
				arg.slice("--stock=".length),
				"--stock",
				1,
				100,
			);
			continue;
		}
		if (arg.startsWith("--pool-max=")) {
			options.poolMax = parseBoundedInt(
				arg.slice("--pool-max=".length),
				"--pool-max",
				1,
				100,
			);
			continue;
		}
		if (arg.startsWith("--driver=")) {
			const driver = arg.slice("--driver=".length);
			if (driver !== "pg" && driver !== "neon") {
				throw new Error(
					`Invalid --driver value "${driver}". Expected "pg" or "neon".`,
				);
			}
			options.driver = driver;
			continue;
		}
		if (arg.startsWith("--report-out=")) {
			const rawPath = arg.slice("--report-out=".length).trim();
			if (!rawPath) {
				throw new Error("Invalid --report-out value: cannot be empty.");
			}
			options.reportOutPath = rawPath;
			continue;
		}
		throw new Error(`Unknown CLI argument: ${arg}`);
	}

	return { help, options };
}

export function computeLatencyStats(samples: readonly number[]): LatencyStats {
	if (samples.length === 0) {
		return {
			count: 0,
			minMs: 0,
			avgMs: 0,
			p50Ms: 0,
			p95Ms: 0,
			p99Ms: 0,
			maxMs: 0,
		};
	}

	const sorted = [...samples].sort((a, b) => a - b);
	const sum = sorted.reduce((acc, value) => acc + value, 0);
	const round2 = (value: number) => Math.round(value * 100) / 100;
	const percentile = (p: number) => {
		const idx = Math.min(
			sorted.length - 1,
			Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
		);
		return sorted[idx] ?? 0;
	};

	return {
		count: sorted.length,
		minMs: round2(sorted[0] ?? 0),
		avgMs: round2(sum / sorted.length),
		p50Ms: round2(percentile(50)),
		p95Ms: round2(percentile(95)),
		p99Ms: round2(percentile(99)),
		maxMs: round2(sorted[sorted.length - 1] ?? 0),
	};
}

function createStubShippingQuoteResolver(
	originSubdistrictId = 17543,
	costIdr = 24_000,
) {
	return async (input: {
		destinationSubdistrictId: number;
		items: Array<{ variantId: string; quantity: number }>;
	}): Promise<ShippingQuoteResponse> => {
		const totalQty = input.items.reduce((sum, item) => sum + item.quantity, 0);
		return {
			originSubdistrictId,
			destinationSubdistrictId: input.destinationSubdistrictId,
			weightSummary: {
				rawActualWeightGrams: 350 * totalQty,
				actualWeightGrams: 350 * totalQty + 100,
				packagingWeightBufferGrams: 100,
				parcelDimensionsCm: { lengthCm: 30, widthCm: 22, heightCm: 6 },
				regularVolumetricWeightGrams: 660,
				cargoVolumetricWeightGrams: 990,
				chargeableWeightGrams: Math.max(350 * totalQty + 100, 660),
				weightBucket500g: 1000,
			},
			rates: [
				{
					courierCode: "jne",
					courierName: "JNE",
					service: "REG",
					description: "Layanan Reguler",
					costIdr,
					etd: "2-3 hari",
					divisorUsed: 6000,
					volumetricWeightGrams: 660,
					chargeableWeightGrams: Math.max(350 * totalQty + 100, 660),
				},
			],
			cacheHit: true,
			cachedAt: new Date().toISOString(),
			expiresAt: new Date(Date.now() + 3600_000).toISOString(),
		};
	};
}

function createSilentLogger(): StockCleanerLogger {
	return {
		info() {},
		warn() {},
		error() {},
	};
}

function createHeaderMappedAuthMiddleware(
	usersById: ReadonlyMap<
		string,
		{ id: string; email: string; name: string; phone: string | null }
	>,
): MiddlewareHandler<AuthEnv> {
	return async (c, next) => {
		const userId = c.req.header("x-test-user-id");
		const actor = userId ? usersById.get(userId) : undefined;
		if (!actor) {
			return c.json(
				{
					error: "Unauthorized",
					message: "Test actor header tidak valid.",
				},
				401,
			);
		}
		c.set("user", {
			id: actor.id,
			email: actor.email,
			name: actor.name,
			phone: actor.phone,
			emailVerified: true,
			image: null,
			role: "customer",
			banned: false,
			banReason: null,
			banExpires: null,
			createdAt: new Date(),
			updatedAt: new Date(),
		} as AuthEnv["Variables"]["user"]);
		c.set("session", {
			id: `sess-${actor.id}`,
			userId: actor.id,
			token: `tok-${actor.id}`,
			expiresAt: new Date(Date.now() + 3600_000),
			createdAt: new Date(),
			updatedAt: new Date(),
			ipAddress: "127.0.0.1",
			userAgent: "flash-sale-load-runner",
			impersonatedBy: null,
		} as AuthEnv["Variables"]["session"]);
		await next();
	};
}

function wrapDatabaseForTxTiming(
	database: Database,
	txDurationsMs: number[],
): Database {
	return new Proxy(database, {
		get(target, prop, receiver) {
			if (prop === "transaction") {
				return async (...args: unknown[]) => {
					const started = performance.now();
					try {
						return await (
							target.transaction as (...txArgs: unknown[]) => Promise<unknown>
						)(...args);
					} finally {
						txDurationsMs.push(performance.now() - started);
					}
				};
			}
			const value = Reflect.get(target, prop, receiver);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
}

async function createPooledDatabase(poolMax: number): Promise<{
	database: Database;
	close: () => Promise<void>;
}> {
	const rawConnectionString =
		process.env.DATABASE_URL_POOLER ||
		process.env.DATABASE_URL_POOLED ||
		process.env.DATABASE_URL;

	if (!rawConnectionString) {
		throw new Error(
			"Database connection string is missing. Set DATABASE_URL or DATABASE_URL_POOLER.",
		);
	}

	const connectionString = normalizeDatabaseUrl(rawConnectionString);
	const pool = new Pool({
		connectionString,
		max: poolMax,
		idleTimeoutMillis: 15_000,
		connectionTimeoutMillis: 60_000,
	});

	// Pre-warm pooled TCP/TLS connections before releasing the concurrency barrier.
	const warmupCount = Math.min(poolMax, 10);
	await Promise.all(
		Array.from({ length: warmupCount }, () => pool.query("SELECT 1")),
	);

	const database = drizzleNodePg({
		client: pool,
		relations: schema.relations,
		logger: process.env.DRIZZLE_LOG === "true",
	}) as unknown as Database;

	return {
		database,
		close: () => pool.end(),
	};
}

export function formatConcurrencyReportMarkdown(
	result: FlashSaleSimulationResult,
): string {
	const statusIcon =
		result.oversellUnits === 0 &&
		result.deadlockCount === 0 &&
		result.unexpectedStatusCount === 0
			? "PASS"
			: "FAIL";

	const lines: string[] = [
		"# Noctura Concurrency Load Test & Zero-Overselling Report (TASK-701)",
		"",
		`> **Status:** \`${statusIcon}\`  `,
		`> **Run ID:** \`${result.runId}\`  `,
		`> **Executed At (UTC):** \`${result.startedAt}\`  `,
		`> **Reproduce Command:** \`npm run test:concurrency\` / \`npm run simulate:flash-sale -- --concurrency=${result.concurrency} --stock=${result.initialStock} --driver=${result.driver}\``,
		"",
		"## 1. Test Scenario Summary",
		"",
		"| Parameter | Value |",
		"| :--- | :--- |",
		`| Variant Under Test | ${result.variantName} (\`${result.variantSku}\`) |`,
		`| Initial Physical Stock (\`stock_quantity\`) | ${result.initialStock} |`,
		`| Initial Reserved Stock (\`reserved_quantity\`) | 0 |`,
		`| Concurrent Checkout Agents | ${result.concurrency} |`,
		`| Database Driver Mode | \`${result.driver}\` |`,
		`| Total Burst Wall-Clock Duration | ${result.totalDurationMs} ms |`,
		`| Amortized Time per Serialized Checkout | ${result.amortizedTxMs} ms (${result.concurrency} reqs / ${result.totalDurationMs} ms) |`,
		"",
		"## 2. HTTP & Zero-Overselling Verification",
		"",
		"> **API Contract Note:** Noctura's `POST /api/checkout` returns `201 Created` on new order reservations (and `200 OK` only on idempotent replays). Every `201` response is verified to carry a non-empty `order.payment.snapToken`.",
		"",
		"| Metric | Expected | Observed | Verdict |",
		"| :--- | :--- | :--- | :--- |",
		`| Successful Reservations (HTTP 201 + Snap Token) | ${result.initialStock} | ${result.http201Count} (Snap tokens: ${result.snapTokensIssuedCount}) | ${result.http201Count === result.initialStock && result.snapTokensIssuedCount === result.initialStock ? "PASS" : "FAIL"} |`,
		`| Conflict Rejections (HTTP 409 \`INSUFFICIENT_STOCK\`) | ${result.concurrency - result.initialStock} | ${result.http409Count} | ${result.http409Count === result.concurrency - result.initialStock ? "PASS" : "FAIL"} |`,
		`| Unexpected Responses | 0 | ${result.unexpectedStatusCount} | ${result.unexpectedStatusCount === 0 ? "PASS" : "FAIL"} |`,
		`| PostgreSQL Deadlocks (\`40P01\`) | 0 | ${result.deadlockCount} | ${result.deadlockCount === 0 ? "PASS" : "FAIL"} |`,
		`| Final \`stock_quantity\` | ${result.initialStock} | ${result.finalStockQuantity} | ${result.finalStockQuantity === result.initialStock ? "PASS" : "FAIL"} |`,
		`| Final \`reserved_quantity\` | ${result.initialStock} | ${result.finalReservedQuantity} | ${result.finalReservedQuantity === result.initialStock ? "PASS" : "FAIL"} |`,
		`| Overselling Rate | 0% | ${result.oversellRatePercent.toFixed(2)}% (${result.oversellUnits} units) | ${result.oversellUnits === 0 ? "PASS" : "FAIL"} |`,
		`| Persisted Orders / Item Qty / Payments / Reserve Delta | ${result.initialStock} / ${result.initialStock} / ${result.initialStock} / -${result.initialStock} | ${result.persistedOrdersCount} / ${result.persistedOrderItemsQtySum} / ${result.persistedPaymentsCount} / ${result.reserveMovementsQtySum} | ${result.persistedOrdersCount === result.initialStock && result.persistedOrderItemsQtySum === result.initialStock && result.persistedPaymentsCount === result.initialStock && result.reserveMovementsQtySum === -result.initialStock ? "PASS" : "FAIL"} |`,
		`| Amortized Checkout Transaction Time (< 250 ms target) | < 250 ms | ${result.amortizedTxMs} ms | ${result.amortizedTxMs < 250 ? "PASS" : "FAIL"} |`,
		"",
		"## 3. Latency Percentiles Under Peak Contention",
		"",
		"> **Contention Note:** Because all concurrent agents target the same single SKU row, `SELECT ... FOR UPDATE` serializes lock acquisition. Therefore `p50`/`p99`/`max` reflect lock-queue waiting time across the burst, while **Amortized Time per Serialized Checkout** (`totalBurstDuration / concurrency`) measures effective per-transaction throughput.",
		"",
		"| Layer | Samples | Min (ms) | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |",
		"| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
		`| DB Transaction (\`BEGIN..COMMIT/ROLLBACK\`) | ${result.txExecutionLatency.count} | ${result.txExecutionLatency.minMs} | ${result.txExecutionLatency.avgMs} | ${result.txExecutionLatency.p50Ms} | ${result.txExecutionLatency.p95Ms} | ${result.txExecutionLatency.p99Ms} | ${result.txExecutionLatency.maxMs} |`,
		`| End-to-End Hono \`POST /api/checkout\` | ${result.httpLatency.count} | ${result.httpLatency.minMs} | ${result.httpLatency.avgMs} | ${result.httpLatency.p50Ms} | ${result.httpLatency.p95Ms} | ${result.httpLatency.p99Ms} | ${result.httpLatency.maxMs} |`,
		"",
	];

	if (result.autoRelease?.executed) {
		const ar = result.autoRelease;
		lines.push(
			"## 4. Auto-Release Worker (`stock-cleaner.worker.ts`) Verification",
			"",
			"| Check | Expected | Observed | Verdict |",
			"| :--- | :--- | :--- | :--- |",
			`| Expired Orders Cancelled | ${result.initialStock} | ${ar.cancelledOrderCount} | ${ar.cancelledOrderCount === result.initialStock ? "PASS" : "FAIL"} |`,
			`| Released Variant Units | ${result.initialStock} | ${ar.releasedVariantUnits} | ${ar.releasedVariantUnits === result.initialStock ? "PASS" : "FAIL"} |`,
			`| Midtrans Gateway Cancels | ${result.initialStock} | ${ar.midtransCancelledCount} | ${ar.midtransCancelledCount === result.initialStock ? "PASS" : "FAIL"} |`,
			`| Post-Release \`stock_quantity\` | ${result.initialStock} | ${ar.finalStockQuantity} | ${ar.finalStockQuantity === result.initialStock ? "PASS" : "FAIL"} |`,
			`| Post-Release \`reserved_quantity\` | 0 | ${ar.finalReservedQuantity} | ${ar.finalReservedQuantity === 0 ? "PASS" : "FAIL"} |`,
			`| \`stock_movements\` \`release\` Entries | ${result.initialStock} (+${result.initialStock}) | ${ar.releaseMovementsCount} (+${ar.releaseMovementsQtySum}) | ${ar.releaseMovementsCount === result.initialStock && ar.releaseMovementsQtySum === result.initialStock ? "PASS" : "FAIL"} |`,
			`| Worker Execution Time | — | ${ar.durationMs} ms | INFO |`,
			"",
		);
	}

	return lines.join("\n");
}

export async function runFlashSaleSimulation(
	rawOptions: FlashSaleSimulationOptions = {},
): Promise<FlashSaleSimulationResult> {
	const runId = crypto.randomUUID();
	const suffix = runId.slice(0, 8);
	const concurrency = rawOptions.concurrency ?? 100;
	const stockQuantity = rawOptions.stockQuantity ?? 5;
	const driver: DbDriverMode = rawOptions.driver ?? "neon";
	const poolMax = rawOptions.poolMax ?? Math.min(concurrency, 20);
	const verifyAutoRelease = rawOptions.verifyAutoRelease ?? true;
	const startedDate = new Date();

	const pooledClient =
		driver === "pg" ? await createPooledDatabase(poolMax) : null;
	const baseDatabase = pooledClient
		? pooledClient.database
		: (await import("@/db")).db;
	const txDurationsMs: number[] = [];
	const instrumentedDb = wrapDatabaseForTxTiming(baseDatabase, txDurationsMs);

	const createdUserIds: string[] = [];
	const createdOrderIds: string[] = [];
	let categoryId: string | null = null;
	let productId: string | null = null;
	let variantId: string | null = null;

	const variantName = "Kemeja Linen Sage - Size M";
	const variantSku = `NOC-LINEN-${suffix}-M`;

	try {
		// 1. Seed initial variant & synthetic shoppers
		const [categoryRow] = await baseDatabase
			.insert(categories)
			.values({
				name: `Flash Sale Linen ${suffix}`,
				slug: `flash-sale-linen-${suffix}`,
			})
			.returning({ id: categories.id });
		categoryId = categoryRow.id;

		const [productRow] = await baseDatabase
			.insert(products)
			.values({
				categoryId,
				parentSku: `NOC-LINEN-${suffix}`,
				name: "Kemeja Linen Sage",
				slug: `kemeja-linen-sage-${suffix}`,
				description: "Kemeja linen kasual edisi terbatas untuk uji konkurensi.",
				genderAudience: "unisex",
				basePriceIdr: 399_000,
				status: "published",
			})
			.returning({ id: products.id });
		productId = productRow.id;

		const [variantRow] = await baseDatabase
			.insert(productVariants)
			.values({
				productId,
				sku: variantSku,
				colorName: "Sage",
				colorHex: "#8A9A5B",
				sizeLabel: "M",
				priceIdr: 399_000,
				stockQuantity,
				reservedQuantity: 0,
				weightGrams: 350,
				lengthCm: 30,
				widthCm: 22,
				heightCm: 6,
				isActive: true,
			})
			.returning({ id: productVariants.id });
		variantId = variantRow.id;

		const insertedUsers = await baseDatabase
			.insert(users)
			.values(
				Array.from({ length: concurrency }, (_, index) => ({
					name: `Shopper ${String(index + 1).padStart(3, "0")}`,
					email: `flash-${suffix}-${String(index + 1).padStart(3, "0")}@noctura.test`,
					phone: `0812000${String(index + 1).padStart(5, "0")}`,
					role: "customer" as const,
				})),
			)
			.returning({
				id: users.id,
				email: users.email,
				name: users.name,
				phone: users.phone,
			});

		const usersById = new Map<
			string,
			{ id: string; email: string; name: string; phone: string | null }
		>();
		for (const u of insertedUsers) {
			createdUserIds.push(u.id);
			usersById.set(u.id, {
				id: u.id,
				email: u.email,
				name: u.name,
				phone: u.phone ?? null,
			});
		}

		// 2. Wire Hono checkout route with stubbed external gateways
		const snapGateway: SnapPaymentGateway = {
			async createSnapTransaction(req) {
				return {
					midtransOrderId: `${req.orderNumber}-A${req.attempt}`,
					snapToken: `snap-tok-${req.orderNumber}`,
					snapRedirectUrl: `https://app.sandbox.midtrans.com/snap/v2/vtweb/${req.orderNumber}`,
					expiresAt: req.reservedUntil,
					rawResponse: { token: `snap-tok-${req.orderNumber}` },
				};
			},
		};

		const checkoutTime = new Date();
		const service = createCheckoutService({
			db: instrumentedDb,
			resolveShippingQuote: createStubShippingQuoteResolver(17543, 24_000),
			paymentGateway: snapGateway,
			now: () => checkoutTime,
		});

		const testApp = new Hono<AuthEnv>();
		testApp.use("*", timingMiddleware());
		testApp.onError(errorHandler);
		testApp.route(
			"/api/checkout",
			createCheckoutRoute({
				service,
				authMiddleware: createHeaderMappedAuthMiddleware(usersById),
			}),
		);

		// 3. Prepare N requests & fire simultaneously behind a barrier
		let releaseBarrier!: () => void;
		const barrier = new Promise<void>((resolve) => {
			releaseBarrier = resolve;
		});

		const shippingAddress = {
			recipientName: "Pembeli Flash Sale",
			recipientPhone: "081234567890",
			addressLine: "Jl. Senopati No. 10, Kebayoran Baru",
			rajaongkirSubdistrictId: 17545,
			provinceName: "DKI Jakarta",
			cityName: "Jakarta Selatan",
			districtName: "Kebayoran Baru",
			subdistrictName: "Senayan",
			postalCode: "12190",
		};

		const requestBody = JSON.stringify({
			shippingAddress,
			items: [{ variantId, quantity: 1 }],
			courierCode: "jne",
			courierService: "REG",
			isFlashSale: true,
		});

		const workerPromises = insertedUsers.map(async (shopper, index) => {
			await barrier;
			const reqStarted = performance.now();
			const res = await testApp.request("/api/checkout", {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					"x-test-user-id": shopper.id,
					"Idempotency-Key": `fs-${suffix}-${String(index + 1).padStart(3, "0")}`,
				},
				body: requestBody,
			});
			const latencyMs = performance.now() - reqStarted;
			const rawText = await res.text();
			let parsedBody: unknown = null;
			try {
				parsedBody = JSON.parse(rawText);
			} catch {
				parsedBody = null;
			}
			return {
				status: res.status,
				latencyMs,
				body: parsedBody,
			};
		});

		const burstStarted = performance.now();
		releaseBarrier();
		const responses = await Promise.all(workerPromises);
		const burstDurationMs =
			Math.round((performance.now() - burstStarted) * 100) / 100;

		// 4. Aggregate response metrics
		let http201Count = 0;
		let http200Count = 0;
		let http409Count = 0;
		let snapTokensIssuedCount = 0;
		let deadlockCount = 0;
		const unexpectedStatuses: number[] = [];
		const errorCodes: Record<string, number> = {};
		const httpLatenciesMs: number[] = [];

		for (const item of responses) {
			httpLatenciesMs.push(item.latencyMs);
			if (item.status === 201) {
				http201Count += 1;
				const data = item.body as CheckoutResponse | null;
				if (data?.order?.id) {
					createdOrderIds.push(data.order.id);
				}
				if (data?.order?.payment?.snapToken) {
					snapTokensIssuedCount += 1;
				}
			} else if (item.status === 200) {
				http200Count += 1;
			} else if (item.status === 409) {
				http409Count += 1;
				const errPayload = item.body as {
					error?: { code?: string };
				} | null;
				const code = errPayload?.error?.code ?? "CONFLICT";
				errorCodes[code] = (errorCodes[code] ?? 0) + 1;
			} else {
				unexpectedStatuses.push(item.status);
				const errPayload = item.body as {
					error?: { code?: string; message?: string };
				} | null;
				const code = errPayload?.error?.code ?? `HTTP_${item.status}`;
				errorCodes[code] = (errorCodes[code] ?? 0) + 1;
				if (
					code.includes("40P01") ||
					String(errPayload?.error?.message ?? "")
						.toLowerCase()
						.includes("deadlock")
				) {
					deadlockCount += 1;
				}
			}
		}

		// 5. Inspect DB invariants immediately after burst
		const [variantAfterBurst] = await baseDatabase
			.select({
				stockQuantity: productVariants.stockQuantity,
				reservedQuantity: productVariants.reservedQuantity,
			})
			.from(productVariants)
			.where(eq(productVariants.id, variantId));

		const persistedOrders =
			createdOrderIds.length > 0
				? await baseDatabase
						.select({ id: orders.id })
						.from(orders)
						.where(inArray(orders.id, createdOrderIds))
				: [];

		const persistedOrderItems =
			createdOrderIds.length > 0
				? await baseDatabase
						.select({ quantity: orderItems.quantity })
						.from(orderItems)
						.where(inArray(orderItems.orderId, createdOrderIds))
				: [];

		const persistedPayments =
			createdOrderIds.length > 0
				? await baseDatabase
						.select({ id: payments.id })
						.from(payments)
						.where(inArray(payments.orderId, createdOrderIds))
				: [];

		const reserveMovements =
			createdOrderIds.length > 0
				? await baseDatabase
						.select({
							quantityDelta: stockMovements.quantityDelta,
						})
						.from(stockMovements)
						.where(
							and(
								inArray(stockMovements.referenceId, createdOrderIds),
								eq(stockMovements.movementType, "reserve"),
							),
						)
				: [];

		const reserveMovementsQtySum = reserveMovements.reduce(
			(sum, row) => sum + row.quantityDelta,
			0,
		);

		const finalStockQuantity = variantAfterBurst?.stockQuantity ?? -1;
		const finalReservedQuantity = variantAfterBurst?.reservedQuantity ?? -1;
		const oversellUnits = Math.max(0, finalReservedQuantity - stockQuantity);
		const oversellRatePercent = (oversellUnits / stockQuantity) * 100;

		// 6. Verify Stock Cleaner Worker auto-release after 15-minute flash-sale expiry
		let autoRelease: AutoReleaseVerificationResult | null = null;
		if (verifyAutoRelease) {
			const workerStart = performance.now();
			const afterExpiryNow = new Date(checkoutTime.getTime() + 16 * 60 * 1000);
			const cleanerWorker = createStockCleanerWorker({
				db: baseDatabase,
				now: () => afterExpiryNow,
				logger: createSilentLogger(),
				midtransGateway: {
					async cancelPaymentTransaction(
						midtransOrderId: string,
					): Promise<MidtransCancelResult> {
						return {
							outcome: "cancelled",
							midtransOrderId,
							httpStatus: 200,
							statusCode: "200",
							message: "Simulated cancel",
						};
					},
				},
			});

			const cleanerResult = await cleanerWorker.run({
				batchSize: 50,
				maxBatches: 10,
			});

			const ourCancelled = cleanerResult.cancelledOrders.filter((o) =>
				createdOrderIds.includes(o.id),
			);
			const releasedUnitsForRun = ourCancelled.reduce(
				(sum, o) => sum + o.releasedUnits,
				0,
			);

			const [variantAfterCleaner] = await baseDatabase
				.select({
					stockQuantity: productVariants.stockQuantity,
					reservedQuantity: productVariants.reservedQuantity,
				})
				.from(productVariants)
				.where(eq(productVariants.id, variantId));

			const releaseMovements =
				createdOrderIds.length > 0
					? await baseDatabase
							.select({ quantityDelta: stockMovements.quantityDelta })
							.from(stockMovements)
							.where(
								and(
									inArray(stockMovements.referenceId, createdOrderIds),
									eq(stockMovements.movementType, "release"),
								),
							)
					: [];

			autoRelease = {
				executed: true,
				cancelledOrderCount: ourCancelled.length,
				releasedVariantUnits: releasedUnitsForRun,
				midtransCancelledCount: cleanerResult.midtransCancelOutcomes.filter(
					(o) =>
						createdOrderIds.includes(o.orderId) && o.outcome === "cancelled",
				).length,
				finalStockQuantity: variantAfterCleaner?.stockQuantity ?? -1,
				finalReservedQuantity: variantAfterCleaner?.reservedQuantity ?? -1,
				releaseMovementsCount: releaseMovements.length,
				releaseMovementsQtySum: releaseMovements.reduce(
					(sum, row) => sum + row.quantityDelta,
					0,
				),
				durationMs: Math.round((performance.now() - workerStart) * 100) / 100,
			};
		}

		const finishedDate = new Date();
		const result: FlashSaleSimulationResult = {
			runId,
			startedAt: startedDate.toISOString(),
			finishedAt: finishedDate.toISOString(),
			totalDurationMs: burstDurationMs,
			driver,
			concurrency,
			initialStock: stockQuantity,
			variantName,
			variantSku,
			http201Count,
			http200Count,
			http409Count,
			unexpectedStatusCount: unexpectedStatuses.length,
			unexpectedStatuses,
			snapTokensIssuedCount,
			deadlockCount,
			errorCodes,
			finalStockQuantity,
			finalReservedQuantity,
			oversellUnits,
			oversellRatePercent,
			persistedOrdersCount: persistedOrders.length,
			persistedOrderItemsQtySum: persistedOrderItems.reduce(
				(sum, row) => sum + row.quantity,
				0,
			),
			persistedPaymentsCount: persistedPayments.length,
			reserveMovementsQtySum,
			httpLatency: computeLatencyStats(httpLatenciesMs),
			txExecutionLatency: computeLatencyStats(txDurationsMs),
			amortizedTxMs:
				Math.round((burstDurationMs / Math.max(1, concurrency)) * 100) / 100,
			autoRelease,
			reportPath: null,
		};

		if (rawOptions.reportOutPath !== null) {
			const targetRelPath = rawOptions.reportOutPath ?? DEFAULT_REPORT_PATH;
			const resolvedReportPath = resolveSafeWorkspacePath(targetRelPath);
			await mkdir(path.dirname(resolvedReportPath), { recursive: true });
			await writeFile(
				resolvedReportPath,
				formatConcurrencyReportMarkdown(result),
				"utf8",
			);
			result.reportPath = path.relative(process.cwd(), resolvedReportPath);
		}

		return result;
	} finally {
		if (createdOrderIds.length > 0) {
			await baseDatabase
				.delete(stockMovements)
				.where(inArray(stockMovements.referenceId, createdOrderIds));
			await baseDatabase
				.delete(payments)
				.where(inArray(payments.orderId, createdOrderIds));
			await baseDatabase
				.delete(shipments)
				.where(inArray(shipments.orderId, createdOrderIds));
			await baseDatabase
				.delete(orders)
				.where(inArray(orders.id, createdOrderIds));
		}
		if (variantId) {
			await baseDatabase
				.delete(productVariants)
				.where(eq(productVariants.id, variantId));
		}
		if (productId) {
			await baseDatabase.delete(products).where(eq(products.id, productId));
		}
		if (categoryId) {
			await baseDatabase.delete(categories).where(eq(categories.id, categoryId));
		}
		if (createdUserIds.length > 0) {
			await baseDatabase
				.delete(users)
				.where(inArray(users.id, createdUserIds));
		}
		if (pooledClient) {
			await pooledClient.close();
		}
	}
}

export async function runSimulateFlashSaleCli(argv = process.argv.slice(2)) {
	const { help, options } = parseSimulationCliArgs(argv);
	if (help) {
		console.log(`Usage: tsx scripts/simulate-flash-sale.ts [options]

Options:
  --concurrency=<n>     Concurrent checkout requests (10-500, default: 100)
  --stock=<n>           Initial physical stock for test SKU (1-100, default: 5)
  --driver=<pg|neon>    DB client mode: neon (serverless) or pg (pooled) (default: neon)
  --pool-max=<n>        Max connections for pg pool (1-100, default: min(concurrency, 20))
  --report-out=<path>   Write Markdown report inside workspace (default: ${DEFAULT_REPORT_PATH})
  --no-report           Skip writing Markdown report file
  --skip-auto-release   Skip running stock-cleaner.worker.ts post-expiry check
  -h, --help            Show this help message`);
		return;
	}

	loadEnvCascade();
	const result = await runFlashSaleSimulation(options);

	console.log(
		`[simulate-flash-sale] runId=${result.runId} driver=${result.driver} concurrency=${result.concurrency} stock=${result.initialStock} http201=${result.http201Count} http409=${result.http409Count} unexpected=${result.unexpectedStatusCount} deadlocks=${result.deadlockCount} oversell=${result.oversellRatePercent.toFixed(2)}% amortizedTxMs=${result.amortizedTxMs} txP50Ms=${result.txExecutionLatency.p50Ms} httpP50Ms=${result.httpLatency.p50Ms}`,
	);
	if (result.autoRelease?.executed) {
		console.log(
			`[simulate-flash-sale] autoRelease cancelled=${result.autoRelease.cancelledOrderCount} releasedUnits=${result.autoRelease.releasedVariantUnits} finalReserved=${result.autoRelease.finalReservedQuantity} releaseMovements=${result.autoRelease.releaseMovementsCount}`,
		);
	}
	if (result.reportPath) {
		console.log(`[simulate-flash-sale] report=${result.reportPath}`);
	}

	if (
		result.http201Count !== result.initialStock ||
		result.http409Count !== result.concurrency - result.initialStock ||
		result.unexpectedStatusCount > 0 ||
		result.deadlockCount > 0 ||
		result.oversellUnits > 0
	) {
		throw new Error(
			`Flash sale invariants violated: expected ${result.initialStock} HTTP 201 and ${result.concurrency - result.initialStock} HTTP 409 with 0 deadlocks/overselling.`,
		);
	}
}

const isDirectExecution =
	typeof process !== "undefined" &&
	Boolean(process.argv[1]) &&
	import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
	runSimulateFlashSaleCli()
		.then(() => process.exit(0))
		.catch((err) => {
			console.error("[simulate-flash-sale] Fatal error:", err);
			process.exit(1);
		});
}
