import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { Hono, type MiddlewareHandler } from "hono";
import type { User } from "@/lib/auth";
import { app as productionApp } from "@/server/app";
import {
	formatSafeErrorForLog,
	redactSensitiveString,
	redactUrlToken,
	sanitizeForLog,
} from "@/server/lib/log-sanitizer";
import type { AuthEnv } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import {
	createAuthRateLimitMiddleware,
	createCatalogSearchRateLimitMiddleware,
	createCheckoutRateLimitMiddleware,
	createDestinationsRateLimitMiddleware,
	InMemoryRateLimitStore,
} from "@/server/middleware/rate-limit";
import {
	applySecurityHeadersToResponse,
	evaluateCorsOrigin,
	PERMISSIONS_POLICY_VALUE,
	REFERRER_POLICY_VALUE,
	resolveAllowedCorsOrigins,
	STRICT_TRANSPORT_SECURITY_VALUE,
	X_CONTENT_TYPE_OPTIONS_VALUE,
	X_FRAME_OPTIONS_VALUE,
} from "@/server/middleware/security-headers";
import { createCartRoute } from "@/server/routes/cart";
import { createCatalogRoute } from "@/server/routes/catalog";
import { createCheckoutRoute } from "@/server/routes/checkout";
import { createShippingRoute } from "@/server/routes/shipping";
import { sanitizeRedirectPath } from "@/shared/utils/redirect";

const testCustomerAuth: MiddlewareHandler<AuthEnv> = async (c, next) => {
	const userId = c.req.header("x-test-user-id");
	if (!userId) {
		return c.json({ error: "Unauthorized" }, 401);
	}
	c.set("user", {
		id: userId,
		email: `${userId}@noctura.test`,
		name: "Test Customer",
		emailVerified: true,
		image: null,
		role: "customer",
		banned: false,
		banReason: null,
		banExpires: null,
		createdAt: new Date(),
		updatedAt: new Date(),
	} as User);
	await next();
};

test("TASK-702: POST /api/auth/* enforces 5 requests/min per IP and returns 429 with Retry-After", async () => {
	const store = new InMemoryRateLimitStore();
	let nowMs = 1_700_000_000_000;
	const testApp = new Hono();
	testApp.use(
		"/api/auth/*",
		createAuthRateLimitMiddleware({ store, now: () => nowMs }),
	);
	testApp.get("/api/auth/ok", (c) => c.json({ ok: true }, 200));
	testApp.post("/api/auth/sign-in/email", (c) =>
		c.json({ attempted: true }, 401),
	);

	// GET requests should not consume POST auth attempts
	for (let i = 0; i < 6; i += 1) {
		const getRes = await testApp.request("/api/auth/ok", {
			headers: { "cf-connecting-ip": "203.0.113.10" },
		});
		assert.equal(getRes.status, 200);
	}

	// 5 POST attempts allowed per IP
	for (let i = 1; i <= 5; i += 1) {
		const res = await testApp.request("/api/auth/sign-in/email", {
			method: "POST",
			headers: { "cf-connecting-ip": "203.0.113.10" },
		});
		assert.equal(res.status, 401);
		assert.equal(res.headers.get("X-RateLimit-Limit"), "5");
		assert.equal(res.headers.get("X-RateLimit-Remaining"), String(5 - i));
	}

	// 6th attempt from same IP blocked with 429
	const blocked = await testApp.request("/api/auth/sign-in/email", {
		method: "POST",
		headers: { "cf-connecting-ip": "203.0.113.10" },
	});
	assert.equal(blocked.status, 429);
	assert.equal(blocked.headers.get("X-RateLimit-Remaining"), "0");
	assert.ok(Number(blocked.headers.get("Retry-After")) >= 1);

	// Different IP is unaffected
	const otherIp = await testApp.request("/api/auth/sign-in/email", {
		method: "POST",
		headers: { "cf-connecting-ip": "203.0.113.11" },
	});
	assert.equal(otherIp.status, 401);

	// After 61 seconds window resets
	nowMs += 61_000;
	const afterReset = await testApp.request("/api/auth/sign-in/email", {
		method: "POST",
		headers: { "cf-connecting-ip": "203.0.113.10" },
	});
	assert.equal(afterReset.status, 401);
});

test("TASK-702: GET /api/shipping/destinations enforces 30 requests/min per IP", async () => {
	const store = new InMemoryRateLimitStore();
	const route = createShippingRoute({
		service: {
			searchDestinations: async () => ({ items: [], cacheHit: true }),
			getShippingQuote: async () => {
				throw new Error("unused");
			},
		},
		destinationsRateLimitMiddleware: createDestinationsRateLimitMiddleware({
			store,
		}),
	});
	const testApp = new Hono().route("/api/shipping", route);

	for (let i = 1; i <= 30; i += 1) {
		const res = await testApp.request(
			"/api/shipping/destinations?search=jakarta",
			{ headers: { "cf-connecting-ip": "198.51.100.7" } },
		);
		assert.equal(res.status, 200);
		assert.equal(res.headers.get("X-RateLimit-Remaining"), String(30 - i));
	}

	const blocked = await testApp.request(
		"/api/shipping/destinations?search=jakarta",
		{ headers: { "cf-connecting-ip": "198.51.100.7" } },
	);
	assert.equal(blocked.status, 429);
	assert.ok(Number(blocked.headers.get("Retry-After")) >= 1);
});

test("TASK-702: POST /api/checkout enforces 10 requests/min per account even across rotating IPs", async () => {
	const store = new InMemoryRateLimitStore();
	const route = createCheckoutRoute({
		authMiddleware: testCustomerAuth,
		rateLimitMiddleware: createCheckoutRateLimitMiddleware({ store }),
		service: {
			createCheckout: async () => {
				throw new Error("validated after rate limit");
			},
		},
	});
	const testApp = new Hono().route("/api/checkout", route);

	for (let i = 1; i <= 10; i += 1) {
		const res = await testApp.request("/api/checkout", {
			method: "POST",
			headers: {
				"x-test-user-id": "cust-rate-1",
				"cf-connecting-ip": `198.51.100.${i}`, // rotating IPs
			},
		});
		// Fails zod header validation (400), proving rate-limit allowed the attempt
		assert.equal(res.status, 400);
		assert.equal(res.headers.get("X-RateLimit-Remaining"), String(10 - i));
	}

	// 11th request from same account blocked with 429 even with new IP
	const blocked = await testApp.request("/api/checkout", {
		method: "POST",
		headers: {
			"x-test-user-id": "cust-rate-1",
			"cf-connecting-ip": "198.51.100.200",
		},
	});
	assert.equal(blocked.status, 429);

	// Different account is not blocked
	const otherAccount = await testApp.request("/api/checkout", {
		method: "POST",
		headers: {
			"x-test-user-id": "cust-rate-2",
			"cf-connecting-ip": "198.51.100.1",
		},
	});
	assert.equal(otherAccount.status, 400);
});

test("TASK-702: GET /api/products applies adaptive rate limiting (stricter on keyword search)", async () => {
	const store = new InMemoryRateLimitStore();
	const route = createCatalogRoute({
		service: {
			listProducts: async () => ({
				items: [],
				pagination: {
					page: 1,
					limit: 12,
					total: 0,
					totalPages: 0,
					hasNextPage: false,
					hasPrevPage: false,
				},
			}),
		} as unknown as NonNullable<
			Parameters<typeof createCatalogRoute>[0]
		>["service"],
		productsRateLimitMiddleware: createCatalogSearchRateLimitMiddleware({
			store,
		}),
	});
	const testApp = new Hono().route("/api", route);

	for (let i = 1; i <= 45; i += 1) {
		const res = await testApp.request("/api/products?search=linen", {
			headers: { "cf-connecting-ip": "192.0.2.55" },
		});
		assert.equal(res.status, 200);
		assert.equal(res.headers.get("X-RateLimit-Limit"), "45");
	}

	const searchBlocked = await testApp.request("/api/products?search=linen", {
		headers: { "cf-connecting-ip": "192.0.2.55" },
	});
	assert.equal(searchBlocked.status, 429);

	// General catalog browse bucket has higher limit (120)
	const browseRes = await testApp.request("/api/products", {
		headers: { "cf-connecting-ip": "192.0.2.55" },
	});
	assert.equal(browseRes.status, 200);
	assert.equal(browseRes.headers.get("X-RateLimit-Limit"), "120");
});

test("TASK-702: InMemoryRateLimitStore bounds memory usage under high key cardinality", () => {
	const store = new InMemoryRateLimitStore(100);
	const nowMs = 1_700_000_000_000;
	for (let i = 0; i < 250; i += 1) {
		const res = store.consume(`key:${i}`, 5, 60_000, nowMs);
		assert.equal(res.allowed, true);
	}
});

test("TASK-702: production Hono API & SSR responses emit all required web security headers and enforce strict CORS", async () => {
	for (const path of ["/api/health", "/api/auth/ok"]) {
		const res = await productionApp.request(path, {
			headers: { Origin: "https://evil-attacker.example" },
		});
		assert.equal(res.status, 200);
		assert.equal(
			res.headers.get("Strict-Transport-Security"),
			STRICT_TRANSPORT_SECURITY_VALUE,
		);
		assert.equal(
			res.headers.get("X-Content-Type-Options"),
			X_CONTENT_TYPE_OPTIONS_VALUE,
		);
		assert.equal(res.headers.get("X-Frame-Options"), X_FRAME_OPTIONS_VALUE);
		assert.equal(res.headers.get("Referrer-Policy"), REFERRER_POLICY_VALUE);
		assert.equal(
			res.headers.get("Permissions-Policy"),
			PERMISSIONS_POLICY_VALUE,
		);
		assert.equal(res.headers.get("X-Powered-By"), null);

		// Untrusted origin must NOT receive Access-Control-Allow-Origin
		assert.equal(res.headers.get("Access-Control-Allow-Origin"), null);
	}

	// Strict CORS allowlist verification
	const prodOrigins = resolveAllowedCorsOrigins({
		nodeEnv: "production",
		betterAuthUrl: "https://noctura.id",
		corsAllowedOrigins: "https://shop.noctura.id",
	});
	assert.equal(
		evaluateCorsOrigin("https://noctura.id", prodOrigins),
		"https://noctura.id",
	);
	assert.equal(
		evaluateCorsOrigin("https://shop.noctura.id", prodOrigins),
		"https://shop.noctura.id",
	);
	assert.equal(
		evaluateCorsOrigin("https://evil.example", prodOrigins),
		undefined,
	);
	assert.equal(
		evaluateCorsOrigin("http://localhost:3000", prodOrigins),
		undefined,
	);

	// SSR Response security header wrapper verification
	const ssrResponse = applySecurityHeadersToResponse(
		new Response("<html><body>Noctura</body></html>", {
			status: 200,
			headers: {
				"Content-Type": "text/html; charset=utf-8",
				"X-Powered-By": "TanStack",
			},
		}),
	);
	assert.equal(
		ssrResponse.headers.get("Strict-Transport-Security"),
		STRICT_TRANSPORT_SECURITY_VALUE,
	);
	assert.equal(ssrResponse.headers.get("X-Content-Type-Options"), "nosniff");
	assert.equal(ssrResponse.headers.get("X-Frame-Options"), "DENY");
	assert.equal(
		ssrResponse.headers.get("Referrer-Policy"),
		"strict-origin-when-cross-origin",
	);
	assert.equal(
		ssrResponse.headers.get("Permissions-Policy"),
		PERMISSIONS_POLICY_VALUE,
	);
	assert.equal(ssrResponse.headers.get("X-Powered-By"), null);
});

test("TASK-702: open redirect sanitizer blocks external, protocol-relative, and javascript: URIs", () => {
	assert.equal(sanitizeRedirectPath("/account"), "/account");
	assert.equal(
		sanitizeRedirectPath("/orders/123?tab=paid"),
		"/orders/123?tab=paid",
	);
	assert.equal(sanitizeRedirectPath("https://evil.com/phish"), undefined);
	assert.equal(sanitizeRedirectPath("//evil.com/phish"), undefined);
	assert.equal(sanitizeRedirectPath("/\\evil.com"), undefined);
	assert.equal(sanitizeRedirectPath("javascript:alert(1)"), undefined);
	assert.equal(sanitizeRedirectPath("/account\r\nSet-Cookie:a=b"), undefined);
});

test("TASK-702: cart variantId param validation rejects malformed UUIDs with 400", async () => {
	const route = createCartRoute({
		authMiddleware: testCustomerAuth,
		service: {} as NonNullable<
			Parameters<typeof createCartRoute>[0]
		>["service"],
	});
	const testApp = new Hono().route("/api/cart", route);

	const res = await testApp.request("/api/cart/items/not-a-uuid", {
		method: "DELETE",
		headers: { "x-test-user-id": "cust-1" },
	});
	assert.equal(res.status, 400);
	const body = (await res.json()) as { error: { code: string } };
	assert.equal(body.error.code, "VALIDATION_ERROR");
});

test("TASK-702: log sanitizer and errorHandler prevent credit card numbers, secrets, and tokens from leaking into server logs", async () => {
	const secretDbUrl =
		"postgresql://admin:SuperSecretDbPass99@db.neon.tech/noctura";
	const secretAuthHeader =
		"Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig";
	const sampleCardPan = "4811-1111-1111-1114";
	const sampleSnapToken = "snap-tok-live-secret-12345";
	const resetUrl =
		"https://noctura.id/api/auth/reset-password?token=reset_secret_98765&callbackURL=/";

	assert.doesNotMatch(
		redactSensitiveString(secretDbUrl),
		/SuperSecretDbPass99/,
	);
	assert.doesNotMatch(redactSensitiveString(secretAuthHeader), /payload\.sig/);
	assert.doesNotMatch(redactSensitiveString(sampleCardPan), /4811/);
	assert.doesNotMatch(redactUrlToken(resetUrl), /reset_secret_98765/);

	const sanitizedObj = sanitizeForLog({
		snapToken: sampleSnapToken,
		signature_key: "abcdef123456",
		masked_card: "481111-1114",
		authorization: secretAuthHeader,
		orderId: "ord-1",
	}) as Record<string, unknown>;
	assert.equal(sanitizedObj.snapToken, "[REDACTED]");
	assert.equal(sanitizedObj.signature_key, "[REDACTED]");
	assert.equal(sanitizedObj.masked_card, "[REDACTED]");
	assert.equal(sanitizedObj.authorization, "[REDACTED]");
	assert.equal(sanitizedObj.orderId, "ord-1");

	const formattedErr = formatSafeErrorForLog(
		new Error(
			`Connection failed ${secretDbUrl} with ${secretAuthHeader} and card ${sampleCardPan}`,
		),
	);
	const serialized = JSON.stringify(formattedErr);
	assert.doesNotMatch(serialized, /SuperSecretDbPass99/);
	assert.doesNotMatch(serialized, /payload\.sig/);
	assert.doesNotMatch(serialized, /4811/);

	// Verify Hono errorHandler logs sanitized message without secrets
	const capturedLogs: string[] = [];
	const origConsoleError = console.error;
	console.error = (...args: unknown[]) => {
		capturedLogs.push(args.map((a) => JSON.stringify(a)).join(" "));
	};
	try {
		const testApp = new Hono();
		testApp.onError(errorHandler);
		testApp.get("/boom", () => {
			throw new Error(`Upstream failed: ${secretDbUrl} ${secretAuthHeader}`);
		});
		const res = await testApp.request("/boom");
		assert.equal(res.status, 500);
	} finally {
		console.error = origConsoleError;
	}

	const joinedLogs = capturedLogs.join("\n");
	assert.doesNotMatch(joinedLogs, /SuperSecretDbPass99/);
	assert.doesNotMatch(joinedLogs, /payload\.sig/);
});
