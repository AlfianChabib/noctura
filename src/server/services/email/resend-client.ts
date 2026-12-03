import { Resend } from "resend";
import { env } from "@/env";

export const FALLBACK_FROM_EMAIL = "Noctura Official <noreply@yannn.fun>";

let cachedResendClient: Resend | null = null;
let cachedApiKey: string | undefined;

function resolveResendApiKey(explicitKey?: string): string | undefined {
	if (explicitKey !== undefined) {
		return explicitKey;
	}
	return typeof process !== "undefined"
		? process.env.RESEND_API_KEY?.trim()
		: env.RESEND_API_KEY?.trim();
}

/**
 * Resolves the verified sender address from environment configuration.
 */
export function getDefaultFromEmail(): string {
	const configured =
		typeof process !== "undefined"
			? process.env.RESEND_FROM_EMAIL?.trim()
			: env.RESEND_FROM_EMAIL?.trim();
	return configured && configured.length > 0 ? configured : FALLBACK_FROM_EMAIL;
}

/**
 * Instantiates a Resend SDK client with an explicit or environment API key.
 */
export function createResendClient(apiKey?: string): Resend {
	const normalizedKey = resolveResendApiKey(apiKey)?.trim();
	if (!normalizedKey) {
		throw new Error(
			"RESEND_API_KEY belum dikonfigurasi pada environment variables.",
		);
	}
	return new Resend(normalizedKey);
}

/**
 * Returns a lazily initialized Resend client without failing at module import time.
 */
export function getResendClient(): Resend {
	const currentKey = resolveResendApiKey();
	if (!currentKey) {
		throw new Error(
			"RESEND_API_KEY belum dikonfigurasi pada environment variables.",
		);
	}

	if (!cachedResendClient || cachedApiKey !== currentKey) {
		cachedResendClient = createResendClient(currentKey);
		cachedApiKey = currentKey;
	}

	return cachedResendClient;
}
