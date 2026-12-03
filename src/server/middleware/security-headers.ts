import { secureHeaders } from "hono/secure-headers";

export const STRICT_TRANSPORT_SECURITY_VALUE =
	"max-age=31536000; includeSubDomains";
export const X_CONTENT_TYPE_OPTIONS_VALUE = "nosniff";
export const X_FRAME_OPTIONS_VALUE = "DENY";
export const REFERRER_POLICY_VALUE = "strict-origin-when-cross-origin";
export const PERMISSIONS_POLICY_VALUE =
	"camera=(), microphone=(), geolocation=(), browsing-topics=()";

export const SECURITY_HEADERS_RECORD: Readonly<Record<string, string>> = {
	"Strict-Transport-Security": STRICT_TRANSPORT_SECURITY_VALUE,
	"X-Content-Type-Options": X_CONTENT_TYPE_OPTIONS_VALUE,
	"X-Frame-Options": X_FRAME_OPTIONS_VALUE,
	"Referrer-Policy": REFERRER_POLICY_VALUE,
	"Permissions-Policy": PERMISSIONS_POLICY_VALUE,
};

/**
 * Hono `secureHeaders` middleware configured to satisfy TASK-702 security baselines.
 */
export function createApiSecurityHeadersMiddleware() {
	return secureHeaders({
		strictTransportSecurity: STRICT_TRANSPORT_SECURITY_VALUE,
		xContentTypeOptions: X_CONTENT_TYPE_OPTIONS_VALUE,
		xFrameOptions: X_FRAME_OPTIONS_VALUE,
		referrerPolicy: REFERRER_POLICY_VALUE,
		permissionsPolicy: {
			camera: [],
			microphone: [],
			geolocation: [],
			browsingTopics: [],
		},
		// Keep COOP/CORP compatible with Midtrans Snap popup & ImageKit CDN assets.
		crossOriginOpenerPolicy: "same-origin-allow-popups",
		crossOriginResourcePolicy: "cross-origin",
		removePoweredBy: true,
	});
}

/**
 * Applies TASK-702 security headers onto any Web `Response` (e.g. TanStack Start SSR HTML).
 */
export function applySecurityHeadersToResponse(response: Response): Response {
	const headers = new Headers(response.headers);
	for (const [name, value] of Object.entries(SECURITY_HEADERS_RECORD)) {
		if (!headers.has(name)) {
			headers.set(name, value);
		}
	}
	headers.delete("X-Powered-By");

	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

function tryNormalizeOrigin(rawUrl: string | undefined): string | null {
	const trimmed = rawUrl?.trim();
	if (!trimmed) return null;
	try {
		return new URL(trimmed).origin;
	} catch {
		return null;
	}
}

export interface CorsOriginConfig {
	nodeEnv?: string;
	betterAuthUrl?: string;
	serverUrl?: string;
	viteAppUrl?: string;
	corsAllowedOrigins?: string;
}

/**
 * Resolves the strict CORS origin allowlist from server configuration.
 * Never returns a wildcard when `credentials: true` is active.
 */
export function resolveAllowedCorsOrigins(
	config: CorsOriginConfig = {
		nodeEnv: process.env.NODE_ENV,
		betterAuthUrl: process.env.BETTER_AUTH_URL,
		serverUrl: process.env.SERVER_URL,
		viteAppUrl: process.env.VITE_APP_URL,
		corsAllowedOrigins: process.env.CORS_ALLOWED_ORIGINS,
	},
): Set<string> {
	const origins = new Set<string>();

	for (const candidate of [
		config.betterAuthUrl,
		config.serverUrl,
		config.viteAppUrl,
	]) {
		const normalized = tryNormalizeOrigin(candidate);
		if (normalized) origins.add(normalized);
	}

	if (config.corsAllowedOrigins) {
		for (const item of config.corsAllowedOrigins.split(",")) {
			const normalized = tryNormalizeOrigin(item);
			if (normalized) origins.add(normalized);
		}
	}

	if (config.nodeEnv !== "production") {
		origins.add("http://localhost:3000");
		origins.add("http://127.0.0.1:3000");
	}

	return origins;
}

/**
 * Evaluates an incoming `Origin` header against the strict allowlist.
 * Returns the exact matching origin, or `undefined` to reject cross-origin reads.
 */
export function evaluateCorsOrigin(
	origin: string | undefined,
	allowedOrigins: ReadonlySet<string> = resolveAllowedCorsOrigins(),
): string | undefined {
	if (!origin) return undefined;
	const normalized = tryNormalizeOrigin(origin);
	if (!normalized) return undefined;
	return allowedOrigins.has(normalized) ? normalized : undefined;
}
