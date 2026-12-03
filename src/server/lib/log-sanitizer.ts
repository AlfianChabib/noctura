const REDACTED = "[REDACTED]";

const SENSITIVE_KEY_PATTERN =
	/^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|key|password|secret|token|snap[_-]?token|signature[_-]?key|api[_-]?key|server[_-]?key|private[_-]?key|client[_-]?secret|decryption[_-]?key|passphrase|card[_-]?number|cvv|cvc|masked[_-]?card|saved[_-]?token[_-]?id|saved[_-]?token[_-]?id[_-]?expired[_-]?at|approval[_-]?code|reset[_-]?url|verification[_-]?url)$/i;

const SENSITIVE_STRING_PATTERNS: ReadonlyArray<{
	pattern: RegExp;
	replacement: string;
}> = [
	// Database / URL credentials: protocol://user:pass@host
	{
		pattern: /([a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)([^@\s/]+)(@)/gi,
		replacement: `$1${REDACTED}$3`,
	},
	// Bearer / Basic auth headers inside strings
	{
		pattern: /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi,
		replacement: `$1 ${REDACTED}`,
	},
	// Sensitive query string tokens (e.g. Better Auth ?token=... or ?code=...)
	{
		pattern: /([?&](?:token|secret|key|signature|code|password)=)([^&#\s]+)/gi,
		replacement: `$1${REDACTED}`,
	},
	// Potential PANs (Visa/MC/Amex/Discover 13-19 digits, or unformatted 15-19 digit sequences)
	{
		pattern:
			/\b(?:4\d{3}|5[1-5]\d{2}|6(?:011|5\d{2})|3[47]\d{2})(?:[ -]?\d{3,4}){2,4}\b|\b\d{15,19}\b/g,
		replacement: REDACTED,
	},
];

const MIDTRANS_SENSITIVE_PAYLOAD_KEYS = new Set([
	"card_number",
	"cvv",
	"cvc",
	"saved_token_id",
	"saved_token_id_expired_at",
	"signature_key",
]);

export function redactSensitiveString(input: string): string {
	let output = input;
	for (const { pattern, replacement } of SENSITIVE_STRING_PATTERNS) {
		output = output.replace(pattern, replacement);
	}
	return output;
}

export function redactUrlToken(rawUrl: string): string {
	try {
		const parsed = new URL(rawUrl);
		for (const key of Array.from(parsed.searchParams.keys())) {
			if (SENSITIVE_KEY_PATTERN.test(key) || key.toLowerCase() === "code") {
				parsed.searchParams.set(key, REDACTED);
			}
		}
		return `${parsed.origin}${parsed.pathname}${parsed.search}`;
	} catch {
		return redactSensitiveString(rawUrl);
	}
}

export function sanitizeForLog(
	value: unknown,
	depth = 0,
	seen = new WeakSet<object>(),
): unknown {
	if (value === null || value === undefined) return value;
	if (typeof value === "string") return redactSensitiveString(value);
	if (typeof value === "number" || typeof value === "boolean") return value;
	if (value instanceof Date) return value.toISOString();
	if (depth >= 4) return "[Truncated]";

	if (Array.isArray(value)) {
		return value
			.slice(0, 20)
			.map((item) => sanitizeForLog(item, depth + 1, seen));
	}

	if (typeof value === "object") {
		if (seen.has(value)) return "[Circular]";
		seen.add(value);

		const output: Record<string, unknown> = {};
		for (const [key, entry] of Object.entries(value)) {
			if (SENSITIVE_KEY_PATTERN.test(key)) {
				output[key] = REDACTED;
			} else {
				output[key] = sanitizeForLog(entry, depth + 1, seen);
			}
		}
		return output;
	}

	return String(value);
}

export function formatSafeErrorForLog(err: unknown): Record<string, unknown> {
	if (err instanceof Error) {
		const record: Record<string, unknown> = {
			name: err.name,
			message: redactSensitiveString(err.message),
		};
		const status = (err as { status?: unknown }).status;
		if (typeof status === "number") record.status = status;
		const code = (err as { code?: unknown }).code;
		if (typeof code === "string") record.code = code;
		if (process.env.NODE_ENV === "development" && err.stack) {
			record.stack = redactSensitiveString(err.stack);
		}
		return record;
	}

	return {
		error: sanitizeForLog(err),
	};
}

/**
 * Removes sensitive payment card/token/signature fields before persisting Midtrans webhook payloads.
 */
export function sanitizeMidtransRawPayload<T extends Record<string, unknown>>(
	payload: T,
): Record<string, unknown> {
	const sanitized: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(payload)) {
		if (MIDTRANS_SENSITIVE_PAYLOAD_KEYS.has(key.toLowerCase())) {
			continue;
		}
		sanitized[key] = value;
	}
	return sanitized;
}
