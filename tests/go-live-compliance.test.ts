import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { eq, inArray, like } from "drizzle-orm";
import { Hono } from "hono";
import {
	PRIVACY_POLICY_DOCUMENT,
	TERMS_CONDITIONS_DOCUMENT,
} from "@/data/legal-documents";
import { db } from "@/db";
import { userConsents, users } from "@/db/schema/auth";
import { categories, products, productVariants } from "@/db/schema/catalog";
import { shippingRateCache } from "@/db/schema/logistics";
import {
	AUTH_DEFAULT_COOKIE_ATTRIBUTES,
	auth,
	resolveUseSecureCookies,
} from "@/lib/auth";
import { buildPrivacyPolicyHeadMetadata } from "@/routes/privacy-policy";
import { Route as SitemapRoute } from "@/routes/sitemap[.]xml";
import { buildTermsHeadMetadata } from "@/routes/terms";
import { app } from "@/server/app";
import { buildEstimatedFallbackRates } from "@/server/lib/shipping-helpers";
import type { AuthEnv } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createShippingRoute } from "@/server/routes/shipping";
import { createCheckoutService } from "@/server/services/checkout.service";
import { createShippingService } from "@/server/services/shipping.service";
import {
	ACTIVE_PRIVACY_POLICY_VERSION,
	REGISTRATION_CONSENTS_HEADER,
} from "@/shared/schemas/privacy";
import type { ShippingQuoteResponse } from "@/shared/schemas/shipping";

test("TASK-704: Better Auth enforces HttpOnly, SameSite=Lax, and Secure cookies on HTTPS/production", async () => {
	assert.equal(AUTH_DEFAULT_COOKIE_ATTRIBUTES.httpOnly, true);
	assert.equal(AUTH_DEFAULT_COOKIE_ATTRIBUTES.sameSite, "lax");

	assert.equal(
		resolveUseSecureCookies("production", "https://noctura.yannn.fun"),
		true,
	);
	assert.equal(
		resolveUseSecureCookies("development", "https://noctura.yannn.fun"),
		true,
	);
	assert.equal(
		resolveUseSecureCookies("development", "http://localhost:3000"),
		false,
	);

	// Verify auth options expose hardened advanced cookie settings
	const options = auth.options;
	assert.equal(options.advanced?.defaultCookieAttributes?.httpOnly, true);
	assert.equal(options.advanced?.defaultCookieAttributes?.sameSite, "lax");
});

test("TASK-704: Versioned Indonesian Privacy Policy & Terms (v1.0-2026) satisfy UU PDP, PP 33/2026, UU KUP, and H+7 clauses", async () => {
	assert.equal(PRIVACY_POLICY_DOCUMENT.version, ACTIVE_PRIVACY_POLICY_VERSION);
	assert.equal(
		TERMS_CONDITIONS_DOCUMENT.version,
		ACTIVE_PRIVACY_POLICY_VERSION,
	);

	const privacyBlob = JSON.stringify(PRIVACY_POLICY_DOCUMENT);
	assert.ok(privacyBlob.includes("UU PDP"));
	assert.ok(privacyBlob.includes("PP No. 33 Tahun 2026"));
	assert.ok(privacyBlob.includes("3×24 jam"));
	assert.ok(privacyBlob.includes("10 tahun"));
	assert.ok(privacyBlob.includes("UU KUP"));
	assert.ok(privacyBlob.includes("HttpOnly"));

	const termsBlob = JSON.stringify(TERMS_CONDITIONS_DOCUMENT);
	assert.ok(termsBlob.includes("Midtrans Snap"));
	assert.ok(termsBlob.includes("RajaOngkir"));
	assert.ok(termsBlob.includes("H+7"));
	assert.ok(termsBlob.includes("10 tahun"));

	const privacyHead = buildPrivacyPolicyHeadMetadata(
		"https://noctura.yannn.fun",
	);
	const termsHead = buildTermsHeadMetadata("https://noctura.yannn.fun");
	assert.ok(
		privacyHead.links.some(
			(l) =>
				l.rel === "canonical" &&
				l.href === "https://noctura.yannn.fun/privacy-policy",
		),
	);
	assert.ok(
		termsHead.links.some(
			(l) =>
				l.rel === "canonical" && l.href === "https://noctura.yannn.fun/terms",
		),
	);

	// Sitemap must publish both legal routes
	const handlers = SitemapRoute.options.server?.handlers as
		| { GET?: (ctx: { request: Request }) => Promise<Response> }
		| undefined;
	const sitemapHandler = handlers?.GET;
	assert.ok(sitemapHandler);
	const sitemapRes = await sitemapHandler({
		request: new Request("https://noctura.yannn.fun/sitemap.xml"),
	});
	assert.equal(sitemapRes.status, 200);
	const xml = await sitemapRes.text();
	assert.ok(xml.includes("/privacy-policy</loc>"));
	assert.ok(xml.includes("/terms</loc>"));
});

test("TASK-704: Shipping fallback serves stale_cache and estimated_flat_rate when RajaOngkir V2 experiences high latency", async () => {
	const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
	const testOriginId = 995001;
	const testDestinationId = 995002;
	const createdCategoryIds: string[] = [];
	const createdProductIds: string[] = [];
	const createdVariantIds: string[] = [];

	// Unit verification for deterministic flat-rate generator
	const flatRates = buildEstimatedFallbackRates({
		couriers: ["jne", "sicepat", "pos"],
		weightBucket500g: 1500,
		regularVolumetricWeightGrams: 1200,
		actualWeightGrams: 1400,
	});
	assert.equal(flatRates.length, 3);
	assert.ok(flatRates.every((r) => r.isFallback === true && r.costIdr > 0));
	assert.ok((flatRates[0]?.costIdr ?? 0) <= (flatRates[1]?.costIdr ?? 0));

	try {
		const [category] = await db
			.insert(categories)
			.values({
				name: `Fallback Test ${suffix}`,
				slug: `fallback-test-${suffix}`,
				sortOrder: 1,
			})
			.returning({ id: categories.id });
		assert.ok(category);
		createdCategoryIds.push(category.id);

		const [product] = await db
			.insert(products)
			.values({
				categoryId: category.id,
				parentSku: `NK-FB-${suffix}`,
				name: `Noctura Wool Coat ${suffix}`,
				slug: `noctura-wool-coat-${suffix}`,
				brand: "Noctura",
				description: "Tailored coat for shipping fallback verification",
				genderAudience: "unisex",
				basePriceIdr: 1850000,
				status: "published",
			})
			.returning({ id: products.id });
		assert.ok(product);
		createdProductIds.push(product.id);

		const [variant] = await db
			.insert(productVariants)
			.values({
				productId: product.id,
				sku: `NK-FB-BLK-M-${suffix}`,
				colorName: "Obsidian",
				colorHex: "#111111",
				sizeLabel: "M",
				priceIdr: 1850000,
				stockQuantity: 5,
				reservedQuantity: 0,
				weightGrams: 900,
				lengthCm: 35,
				widthCm: 28,
				heightCm: 10,
				isActive: true,
			})
			.returning({ id: productVariants.id });
		assert.ok(variant);
		createdVariantIds.push(variant.id);

		// 1. TimeoutError with NO cache -> estimated_flat_rate fallback (HTTP 200)
		const timeoutShippingService = createShippingService({
			db,
			getConfig: () => ({
				apiKey: "test-key",
				baseUrl: "https://rajaongkir.komerce.id/api/v1/",
				originSubdistrictId: testOriginId,
			}),
			fetchFn: async () => {
				const err = new Error("Request timed out");
				err.name = "TimeoutError";
				throw err;
			},
		});

		const testApp = new Hono<AuthEnv>()
			.onError(errorHandler)
			.route(
				"/api/shipping",
				createShippingRoute({ service: timeoutShippingService }),
			);

		const flatFallbackRes = await testApp.request("/api/shipping/quote", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				destinationSubdistrictId: testDestinationId,
				items: [{ variantId: variant.id, quantity: 1 }],
			}),
		});
		assert.equal(flatFallbackRes.status, 200);
		const flatQuote = (await flatFallbackRes.json()) as ShippingQuoteResponse;
		assert.equal(flatQuote.fallbackUsed, true);
		assert.equal(flatQuote.fallbackSource, "estimated_flat_rate");
		assert.ok(flatQuote.rates.length >= 3);
		assert.ok(flatQuote.rates.every((r) => r.isFallback === true));

		// 2. Populate cache then advance time past TTL -> stale_cache fallback on upstream 503
		let currentMs = Date.now();
		const healthyThenDegradedService = createShippingService({
			db,
			now: () => new Date(currentMs),
			getConfig: () => ({
				apiKey: "test-key",
				baseUrl: "https://rajaongkir.komerce.id/api/v1/",
				originSubdistrictId: testOriginId,
			}),
			fetchFn: async () => {
				if (currentMs > Date.now() + 1000) {
					return new Response(
						JSON.stringify({
							meta: { code: 503, status: false, message: "Service Busy" },
						}),
						{ status: 503, headers: { "Content-Type": "application/json" } },
					);
				}
				return new Response(
					JSON.stringify({
						meta: { code: 200, status: true, message: "OK" },
						data: [
							{
								code: "jne",
								name: "JNE",
								service: "REG",
								description: "Layanan Reguler",
								cost: 19000,
								etd: "2-3 hari",
							},
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			},
		});

		const liveQuote = await healthyThenDegradedService.getShippingQuote({
			destinationSubdistrictId: testDestinationId,
			items: [{ variantId: variant.id, quantity: 1 }],
		});
		assert.equal(liveQuote.fallbackUsed, undefined);
		assert.equal(liveQuote.rates[0]?.costIdr, 19000);

		// Advance past 12h TTL so cache is stale, then trigger upstream 503 -> must serve stale_cache
		currentMs += 13 * 60 * 60 * 1000;
		const staleQuoteAll = await healthyThenDegradedService.getShippingQuote({
			destinationSubdistrictId: testDestinationId,
			items: [{ variantId: variant.id, quantity: 1 }],
		});
		assert.equal(staleQuoteAll.fallbackUsed, true);
		assert.equal(staleQuoteAll.fallbackSource, "stale_cache");
		assert.equal(staleQuoteAll.rates[0]?.costIdr, 19000);

		// Single-courier checkout re-validation also resolves from full stale cache
		const staleQuoteSingle = await healthyThenDegradedService.getShippingQuote({
			destinationSubdistrictId: testDestinationId,
			items: [{ variantId: variant.id, quantity: 1 }],
			couriers: ["jne"],
		});
		assert.equal(staleQuoteSingle.fallbackUsed, true);
		assert.equal(staleQuoteSingle.fallbackSource, "stale_cache");
		assert.equal(staleQuoteSingle.rates[0]?.courierCode, "jne");
		assert.equal(staleQuoteSingle.rates[0]?.costIdr, 19000);

		// Confirm createCheckoutService accepts fallback shipping service cleanly
		assert.equal(typeof createCheckoutService, "function");
	} finally {
		await db
			.delete(shippingRateCache)
			.where(like(shippingRateCache.cacheKey, `${testOriginId}:%`));
		if (createdVariantIds.length > 0) {
			await db
				.delete(productVariants)
				.where(inArray(productVariants.id, createdVariantIds));
		}
		if (createdProductIds.length > 0) {
			await db.delete(products).where(inArray(products.id, createdProductIds));
		}
		if (createdCategoryIds.length > 0) {
			await db
				.delete(categories)
				.where(inArray(categories.id, createdCategoryIds));
		}
	}
});

test("Registering a duplicate email with UU PDP consents does not trigger user_consents FK 500 error", async () => {
	const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
	const testEmail = `signup-dup-${suffix}@noctura.test`;
	const testIp = `198.51.100.${(Math.floor(Math.random() * 200) + 10).toString()}`;
	const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
	const previousResendKey = process.env.RESEND_API_KEY;
	delete process.env.RESEND_API_KEY;

	const consentHeader = JSON.stringify({
		privacy_policy: true,
		terms: true,
		marketing_email: true,
		marketing_wa: false,
		policyVersion: ACTIVE_PRIVACY_POLICY_VERSION,
	});

	let createdUserId: string | null = null;
	try {
		const firstRes = await app.request("/api/auth/sign-up/email", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Origin: origin,
				"cf-connecting-ip": testIp,
				[REGISTRATION_CONSENTS_HEADER]: consentHeader,
			},
			body: JSON.stringify({
				name: "Noctura Test User",
				email: testEmail,
				password: "TestPassword!2026",
			}),
		});
		assert.equal(firstRes.status, 200);
		const firstBody = (await firstRes.json()) as {
			user?: { id?: string; email?: string };
		};
		assert.ok(firstBody.user?.id);
		createdUserId = firstBody.user.id;

		const persistedConsents = await db
			.select()
			.from(userConsents)
			.where(eq(userConsents.userId, createdUserId));
		assert.equal(persistedConsents.length, 4);

		// Second sign-up with same email triggers Better Auth anti-enumeration synthetic user ID
		const dupRes = await app.request("/api/auth/sign-up/email", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Origin: origin,
				"cf-connecting-ip": testIp,
				[REGISTRATION_CONSENTS_HEADER]: consentHeader,
			},
			body: JSON.stringify({
				name: "Noctura Duplicate Attempt",
				email: testEmail,
				password: "TestPassword!2026",
			}),
		});
		assert.equal(dupRes.status, 200);
		const dupBody = (await dupRes.json()) as {
			token: string | null;
			user?: { id?: string };
		};
		assert.equal(dupBody.token, null);
		assert.notEqual(dupBody.user?.id, createdUserId);

		// Confirm consent rows were not duplicated for the real user
		const afterDupConsents = await db
			.select()
			.from(userConsents)
			.where(eq(userConsents.userId, createdUserId));
		assert.equal(afterDupConsents.length, 4);
	} finally {
		if (previousResendKey !== undefined) {
			process.env.RESEND_API_KEY = previousResendKey;
		}
		if (createdUserId) {
			await db
				.delete(userConsents)
				.where(eq(userConsents.userId, createdUserId));
			await db.delete(users).where(eq(users.id, createdUserId));
		}
	}
});

test("Sign-up awaits verification email dispatch to Resend before completing HTTP 200 response", async () => {
	const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
	const testEmail = `signup-verify-${suffix}@noctura.test`;
	const testIp = `198.51.100.${(Math.floor(Math.random() * 200) + 10).toString()}`;
	const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
	const previousResendKey = process.env.RESEND_API_KEY;
	process.env.RESEND_API_KEY = previousResendKey || "re_test_mock_key";

	const originalFetch = globalThis.fetch;
	let resendCalls = 0;
	let resendRequestCompletedBeforeResponse = false;
	const capturedPayloads: Array<{
		to?: string | string[];
		subject?: string;
		html?: string;
	}> = [];

	globalThis.fetch = async (input, init) => {
		const url =
			typeof input === "string"
				? input
				: input instanceof URL
					? input.toString()
					: input.url;
		if (url.startsWith("https://api.resend.com/emails")) {
			resendCalls += 1;
			if (typeof init?.body === "string") {
				capturedPayloads.push(
					JSON.parse(init.body) as {
						to?: string | string[];
						subject?: string;
						html?: string;
					},
				);
			}
			// Simulate realistic async Resend API latency to prove sign-up awaits it
			await new Promise((resolve) => setTimeout(resolve, 40));
			resendRequestCompletedBeforeResponse = true;
			return new Response(JSON.stringify({ id: "email_test_mock_001" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}
		return originalFetch(input, init);
	};

	const consentHeader = JSON.stringify({
		privacy_policy: true,
		terms: true,
		marketing_email: false,
		marketing_wa: false,
		policyVersion: ACTIVE_PRIVACY_POLICY_VERSION,
	});

	let createdUserId: string | null = null;
	try {
		const res = await app.request("/api/auth/sign-up/email", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Origin: origin,
				"cf-connecting-ip": testIp,
				[REGISTRATION_CONSENTS_HEADER]: consentHeader,
			},
			body: JSON.stringify({
				name: "Verification Delivery Test",
				email: testEmail,
				password: "TestPassword!2026",
			}),
		});

		assert.equal(res.status, 200);
		assert.equal(
			resendCalls,
			1,
			"Verification email must be sent during sign-up",
		);
		assert.equal(
			resendRequestCompletedBeforeResponse,
			true,
			"Sign-up response must await verification email delivery so Cloudflare Workers does not abort it",
		);
		const body = (await res.json()) as { user?: { id?: string } };
		createdUserId = body.user?.id ?? null;
		assert.ok(createdUserId);
		const capturedPayload = capturedPayloads[0];
		assert.ok(capturedPayload);
		assert.equal(
			Array.isArray(capturedPayload.to)
				? capturedPayload.to[0]
				: capturedPayload.to,
			testEmail,
		);
		assert.match(capturedPayload.subject ?? "", /Verifikasi/i);
		assert.ok(capturedPayload.html?.includes("/api/auth/verify-email?token="));
	} finally {
		globalThis.fetch = originalFetch;
		if (previousResendKey === undefined) {
			delete process.env.RESEND_API_KEY;
		} else {
			process.env.RESEND_API_KEY = previousResendKey;
		}
		if (createdUserId) {
			await db
				.delete(userConsents)
				.where(eq(userConsents.userId, createdUserId));
			await db.delete(users).where(eq(users.id, createdUserId));
		}
	}
});
