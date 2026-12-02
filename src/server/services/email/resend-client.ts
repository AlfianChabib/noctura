import { Resend } from "resend";
import { env } from "@/env";

export const FALLBACK_FROM_EMAIL = "Noctura Official <noreply@yannn.fun>";

let cachedResendClient: Resend | null = null;
let cachedApiKey: string | undefined;

/**
 * Resolves the verified sender address from environment configuration.
 */
export function getDefaultFromEmail(): string {
	const configured = env.RESEND_FROM_EMAIL?.trim();
	return configured && configured.length > 0 ? configured : FALLBACK_FROM_EMAIL;
}

/**
 * Instantiates a Resend SDK client with an explicit or environment API key.
 */
export function createResendClient(apiKey = env.RESEND_API_KEY): Resend {
	const normalizedKey = apiKey?.trim();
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
	const currentKey = env.RESEND_API_KEY?.trim();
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
