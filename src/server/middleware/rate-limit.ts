import type { Context, Env, MiddlewareHandler } from "hono";
import type { AuthEnv } from "./auth";

export interface RateLimitConsumeResult {
	allowed: boolean;
	limit: number;
	remaining: number;
	resetAtMs: number;
	retryAfterSeconds: number;
}

export interface RateLimitStore {
	consume(
		key: string,
		limit: number,
		windowMs: number,
		nowMs: number,
	): RateLimitConsumeResult | Promise<RateLimitConsumeResult>;
	clear?(): void;
}

interface BucketEntry {
	timestamps: number[];
	resetAtMs: number;
}

const DEFAULT_MAX_STORE_ENTRIES = 10_000;
const MAX_IP_LENGTH = 45;

/**
 * Bounded in-memory sliding-window rate-limit store with expired-entry sweeping
 * and oldest-key eviction to prevent unbounded memory growth.
 */
export class InMemoryRateLimitStore implements RateLimitStore {
	private readonly buckets = new Map<string, BucketEntry>();
	private readonly maxEntries: number;

	constructor(maxEntries = DEFAULT_MAX_STORE_ENTRIES) {
		this.maxEntries = Math.max(100, maxEntries);
	}

	consume(
		key: string,
		limit: number,
		windowMs: number,
		nowMs: number,
	): RateLimitConsumeResult {
		const effectiveLimit = Math.max(1, Math.trunc(limit));
		const effectiveWindow = Math.max(1_000, Math.trunc(windowMs));
		const windowStart = nowMs - effectiveWindow;

		let entry = this.buckets.get(key);
		if (entry) {
			// Prune timestamps outside the active sliding window
			entry.timestamps = entry.timestamps.filter((ts) => ts > windowStart);
			// Refresh insertion order for LRU-style eviction
			this.buckets.delete(key);
			this.buckets.set(key, entry);
		} else {
			if (this.buckets.size >= this.maxEntries) {
				this.sweepExpired(nowMs);
			}
			if (this.buckets.size >= this.maxEntries) {
				const oldestKey = this.buckets.keys().next().value;
				if (oldestKey !== undefined) {
					this.buckets.delete(oldestKey);
				}
			}
			entry = { timestamps: [], resetAtMs: nowMs + effectiveWindow };
			this.buckets.set(key, entry);
		}

		if (entry.timestamps.length >= effectiveLimit) {
			const oldestInWindow = entry.timestamps[0] ?? nowMs;
			const resetAtMs = oldestInWindow + effectiveWindow;
			const retryAfterSeconds = Math.max(
				1,
				Math.ceil((resetAtMs - nowMs) / 1000),
			);
			entry.resetAtMs = resetAtMs;
			return {
				allowed: false,
				limit: effectiveLimit,
				remaining: 0,
				resetAtMs,
				retryAfterSeconds,
			};
		}

		entry.timestamps.push(nowMs);
		const oldestInWindow = entry.timestamps[0] ?? nowMs;
		const resetAtMs = oldestInWindow + effectiveWindow;
		entry.resetAtMs = resetAtMs;

		return {
			allowed: true,
			limit: effectiveLimit,
			remaining: Math.max(0, effectiveLimit - entry.timestamps.length),
			resetAtMs,
			retryAfterSeconds: 0,
		};
	}

	private sweepExpired(nowMs: number): void {
		for (const [bucketKey, bucket] of this.buckets.entries()) {
			if (bucket.resetAtMs <= nowMs) {
				this.buckets.delete(bucketKey);
			}
		}
	}

	clear(): void {
		this.buckets.clear();
	}
}

/**
 * Extracts client IP safely, prioritizing Cloudflare's authoritative `cf-connecting-ip`.
 */
export function extractRateLimitClientIp(headers: Headers): string {
	const cfIp = headers.get("cf-connecting-ip")?.trim();
	const realIp = headers.get("x-real-ip")?.trim();
	const forwardedFor = headers.get("x-forwarded-for")?.split(",")[0]?.trim();

	const candidate = cfIp || realIp || forwardedFor || "unknown";
	return candidate.toLowerCase().slice(0, MAX_IP_LENGTH) || "unknown";
}

export interface RateLimitMiddlewareOptions<E extends Env = Env> {
	keyPrefix: string;
	limit: number | ((c: Context<E>) => number);
	windowMs?: number;
	keyGenerator?: (c: Context<E>) => string;
	skip?: (c: Context<E>) => boolean;
	message?: string;
	store?: RateLimitStore;
	now?: () => number;
}

export function createRateLimitMiddleware<E extends Env = Env>(
	options: RateLimitMiddlewareOptions<E>,
): MiddlewareHandler<E> {
	const windowMs = options.windowMs ?? 60_000;
	const store = options.store ?? new InMemoryRateLimitStore();
	const now = options.now ?? (() => Date.now());
	const keyGenerator =
		options.keyGenerator ??
		((c: Context<E>) => `ip:${extractRateLimitClientIp(c.req.raw.headers)}`);

	return async (c, next) => {
		if (options.skip?.(c)) {
			await next();
			return;
		}

		const limitValue =
			typeof options.limit === "function" ? options.limit(c) : options.limit;
		const identity = keyGenerator(c);
		const compositeKey = `${options.keyPrefix}:${identity}`;
		const result = await store.consume(
			compositeKey,
			limitValue,
			windowMs,
			now(),
		);

		c.header("X-RateLimit-Limit", String(result.limit));
		c.header("X-RateLimit-Remaining", String(result.remaining));
		c.header("X-RateLimit-Reset", String(Math.ceil(result.resetAtMs / 1000)));

		if (!result.allowed) {
			c.header("Retry-After", String(result.retryAfterSeconds));
			return c.json(
				{
					success: false,
					error: {
						message:
							options.message ??
							"Terlalu banyak permintaan. Silakan coba kembali beberapa saat lagi.",
						status: 429,
						code: "RATE_LIMIT_EXCEEDED",
						retryAfterSeconds: result.retryAfterSeconds,
					},
				},
				429,
			);
		}

		await next();
	};
}

/**
 * Resolves rate-limit key by authenticated user ID (falling back to IP if absent).
 */
export function resolveAccountRateLimitKey(c: Context<AuthEnv>): string {
	const user = c.get("user");
	if (user?.id) {
		return `account:${user.id}`;
	}
	return `ip:${extractRateLimitClientIp(c.req.raw.headers)}`;
}

/**
 * `POST /api/auth/*`: max 5 requests/minute per IP to mitigate credential stuffing.
 */
export function createAuthRateLimitMiddleware(
	overrides: Partial<RateLimitMiddlewareOptions> = {},
): MiddlewareHandler {
	return createRateLimitMiddleware({
		keyPrefix: "auth-post",
		limit: 5,
		windowMs: 60_000,
		skip: (c) => c.req.method !== "POST",
		message:
			"Terlalu banyak percobaan autentikasi. Silakan tunggu 1 menit sebelum mencoba kembali.",
		...overrides,
	});
}

/**
 * `GET /api/shipping/destinations`: max 30 requests/minute per IP to protect RajaOngkir quota.
 */
export function createDestinationsRateLimitMiddleware(
	overrides: Partial<RateLimitMiddlewareOptions> = {},
): MiddlewareHandler {
	return createRateLimitMiddleware({
		keyPrefix: "shipping-destinations",
		limit: 30,
		windowMs: 60_000,
		message:
			"Batas pencarian wilayah pengiriman tercapai. Silakan coba lagi dalam 1 menit.",
		...overrides,
	});
}

/**
 * `POST /api/shipping/quote`: max 30 requests/minute per IP to protect shipping quote APIs.
 */
export function createShippingQuoteRateLimitMiddleware(
	overrides: Partial<RateLimitMiddlewareOptions> = {},
): MiddlewareHandler {
	return createRateLimitMiddleware({
		keyPrefix: "shipping-quote",
		limit: 30,
		windowMs: 60_000,
		message:
			"Batas permintaan kalkulasi ongkos kirim tercapai. Silakan coba kembali sebentar lagi.",
		...overrides,
	});
}

/**
 * `POST /api/checkout`: max 10 requests/minute per authenticated account.
 */
export function createCheckoutRateLimitMiddleware(
	overrides: Partial<RateLimitMiddlewareOptions<AuthEnv>> = {},
): MiddlewareHandler<AuthEnv> {
	return createRateLimitMiddleware<AuthEnv>({
		keyPrefix: "checkout-account",
		limit: 10,
		windowMs: 60_000,
		keyGenerator: resolveAccountRateLimitKey,
		message:
			"Terlalu banyak percobaan checkout pada akun ini. Silakan tunggu sebelum mencoba kembali.",
		...overrides,
	});
}

/**
 * Adaptive rate limiter for `GET /api/products`:
 * stricter limit (45/min) when active keyword `search` is supplied, 120/min for general browsing.
 */
export function createCatalogSearchRateLimitMiddleware(
	overrides: Partial<RateLimitMiddlewareOptions> = {},
): MiddlewareHandler {
	return createRateLimitMiddleware({
		keyPrefix: "catalog-products",
		limit: (c) => {
			const searchQuery = c.req.query("search")?.trim();
			return searchQuery && searchQuery.length > 0 ? 45 : 120;
		},
		keyGenerator: (c) => {
			const searchQuery = c.req.query("search")?.trim();
			const scope = searchQuery && searchQuery.length > 0 ? "search" : "browse";
			return `${scope}:ip:${extractRateLimitClientIp(c.req.raw.headers)}`;
		},
		windowMs: 60_000,
		message:
			"Terlalu banyak permintaan pencarian katalog. Silakan coba kembali sebentar lagi.",
		...overrides,
	});
}

/**
 * Per-account rate limiter for retry-payment / voucher-validation endpoints.
 */
export function createAccountActionRateLimitMiddleware(
	keyPrefix: string,
	limit: number,
	overrides: Partial<RateLimitMiddlewareOptions<AuthEnv>> = {},
): MiddlewareHandler<AuthEnv> {
	return createRateLimitMiddleware<AuthEnv>({
		keyPrefix,
		limit,
		windowMs: 60_000,
		keyGenerator: resolveAccountRateLimitKey,
		...overrides,
	});
}
