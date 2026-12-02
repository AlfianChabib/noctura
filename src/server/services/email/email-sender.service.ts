import type { ReactElement } from "react";
import type {
	Attachment,
	CreateEmailOptions,
	CreateEmailRequestOptions,
	CreateEmailResponse,
	Tag,
} from "resend";
import { getDefaultFromEmail, getResendClient } from "./resend-client";

export const MAX_IDEMPOTENCY_KEY_LENGTH = 256;
export const DEFAULT_EMAIL_MAX_RETRIES = 2;
export const DEFAULT_RETRY_BASE_DELAY_MS = 500;

export type EmailEventType =
	| "email-verification"
	| "password-reset"
	| "order-confirmation"
	| "shipping-update"
	| "rma-status"
	| "dsr-notification"
	| "test-delivery"
	| (string & {});

export interface SendEmailOptions {
	to: string | string[];
	subject: string;
	idempotencyKey: string;
	from?: string;
	replyTo?: string | string[];
	react?: ReactElement;
	html?: string;
	text?: string;
	headers?: Record<string, string>;
	tags?: Tag[];
	attachments?: Attachment[];
}

export interface EmailSendError {
	name: string;
	message: string;
	statusCode: number | null;
	retryable: boolean;
}

export type SendEmailResult =
	| {
			success: true;
			emailId: string;
			idempotencyKey: string;
	  }
	| {
			success: false;
			idempotencyKey: string;
			error: EmailSendError;
	  };

export interface ResendEmailTransport {
	emails: {
		send: (
			payload: CreateEmailOptions,
			options?: CreateEmailRequestOptions,
		) => Promise<CreateEmailResponse>;
	};
}

export interface EmailSenderServiceDeps {
	getClient?: () => ResendEmailTransport;
	getFromEmail?: () => string;
	isEmailSuppressed?: (email: string) => Promise<boolean>;
	maxRetries?: number;
	baseDelayMs?: number;
	jitterMs?: number;
	sleep?: (ms: number) => Promise<void>;
	logger?: Pick<Console, "error" | "warn">;
}

const RETRYABLE_ERROR_NAMES = new Set([
	"rate_limit_exceeded",
	"concurrent_idempotent_requests",
	"internal_server_error",
	"application_error",
]);

function defaultSleep(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}

/**
 * Builds a deterministic `<event-type>/<entity-id>` idempotency key within Resend's 256-char limit.
 */
export function buildEmailIdempotencyKey(
	eventType: EmailEventType,
	entityId: string,
): string {
	const normalizedEvent = eventType.trim();
	const normalizedEntity = entityId.trim();

	if (!normalizedEvent || !normalizedEntity) {
		throw new Error(
			"eventType dan entityId wajib diisi untuk membuat idempotencyKey.",
		);
	}

	const key = `${normalizedEvent}/${normalizedEntity}`;
	if (key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
		throw new Error(
			`Idempotency key melebihi batas maksimal ${MAX_IDEMPOTENCY_KEY_LENGTH} karakter.`,
		);
	}

	return key;
}

/**
 * Determines whether a Resend API error is transient and safe to retry with the same idempotencyKey.
 */
export function isRetryableResendError(error: {
	name?: string;
	statusCode?: number | null;
}): boolean {
	if (error.name && RETRYABLE_ERROR_NAMES.has(error.name)) {
		return true;
	}
	if (typeof error.statusCode === "number") {
		return error.statusCode === 429 || error.statusCode >= 500;
	}
	return false;
}

function validateSendOptions(options: SendEmailOptions): EmailSendError | null {
	const key = options.idempotencyKey.trim();
	if (!key || key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
		return {
			name: "invalid_idempotency_key",
			message: `idempotencyKey wajib 1–${MAX_IDEMPOTENCY_KEY_LENGTH} karakter.`,
			statusCode: 400,
			retryable: false,
		};
	}

	const recipients = Array.isArray(options.to) ? options.to : [options.to];
	if (
		recipients.length === 0 ||
		recipients.some((addr) => addr.trim().length === 0)
	) {
		return {
			name: "validation_error",
			message: "Minimal satu alamat email penerima (to) wajib diisi.",
			statusCode: 400,
			retryable: false,
		};
	}

	if (!options.subject.trim()) {
		return {
			name: "validation_error",
			message: "Subjek email wajib diisi.",
			statusCode: 400,
			retryable: false,
		};
	}

	if (!options.react && !options.html && !options.text) {
		return {
			name: "validation_error",
			message: "Konten email wajib menyertakan react, html, atau text.",
			statusCode: 400,
			retryable: false,
		};
	}

	return null;
}

function buildCreateEmailPayload(
	options: SendEmailOptions,
	defaultFrom: string,
): CreateEmailOptions {
	const common = {
		from: options.from?.trim() || defaultFrom,
		to: options.to,
		subject: options.subject,
		replyTo: options.replyTo,
		headers: options.headers,
		tags: options.tags,
		attachments: options.attachments,
	};

	if (options.react) {
		return {
			...common,
			react: options.react,
			html: options.html,
			text: options.text,
		};
	}

	if (options.html !== undefined) {
		return {
			...common,
			html: options.html,
			text: options.text,
		};
	}

	return {
		...common,
		text: options.text ?? "",
	};
}

async function defaultIsEmailSuppressed(email: string): Promise<boolean> {
	if (!process.env.DATABASE_URL && !process.env.DATABASE_URL_POOLER) {
		return false;
	}
	const { suppressionService } = await import("./suppression.service");
	return suppressionService.isEmailSuppressed(email);
}

/**
 * Creates a transactional email sender service with explicit `{ data, error }` handling and bounded retries.
 */
export function createEmailSenderService(deps: EmailSenderServiceDeps = {}) {
	const getClient = deps.getClient ?? getResendClient;
	const getFromEmail = deps.getFromEmail ?? getDefaultFromEmail;
	const checkSuppressed = deps.isEmailSuppressed ?? defaultIsEmailSuppressed;
	const maxRetries = deps.maxRetries ?? DEFAULT_EMAIL_MAX_RETRIES;
	const baseDelayMs = deps.baseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
	const jitterMs = deps.jitterMs ?? 250;
	const sleep = deps.sleep ?? defaultSleep;
	const logger = deps.logger ?? console;

	async function sendTransactionalEmail(
		options: SendEmailOptions,
	): Promise<SendEmailResult> {
		const normalizedKey = options.idempotencyKey.trim();
		const validationError = validateSendOptions(options);
		if (validationError) {
			logger.error(
				`[Email Error] Validasi gagal (${normalizedKey || "empty-key"}): ${validationError.message}`,
			);
			return {
				success: false,
				idempotencyKey: normalizedKey,
				error: validationError,
			};
		}

		const requestedRecipients = Array.isArray(options.to)
			? options.to
			: [options.to];
		const allowedRecipients: string[] = [];

		for (const recipient of requestedRecipients) {
			let suppressed = false;
			try {
				suppressed = await checkSuppressed(recipient);
			} catch (err) {
				logger.warn(
					`[Email Suppression] Gagal memeriksa daftar supresi untuk ${recipient}:`,
					err instanceof Error ? err.message : String(err),
				);
			}

			if (suppressed) {
				logger.warn(
					`[Email Suppression] Pengiriman dilewati ke ${recipient} (${normalizedKey}) karena masuk daftar supresi.`,
				);
			} else {
				allowedRecipients.push(recipient);
			}
		}

		if (allowedRecipients.length === 0) {
			return {
				success: false,
				idempotencyKey: normalizedKey,
				error: {
					name: "recipient_suppressed",
					message:
						"Seluruh alamat email penerima terdaftar pada daftar supresi.",
					statusCode: null,
					retryable: false,
				},
			};
		}

		let client: ResendEmailTransport;
		try {
			client = getClient();
		} catch (configError) {
			const message =
				configError instanceof Error
					? configError.message
					: "Resend client tidak terkonfigurasi.";
			logger.error(`[Email Error] Konfigurasi Resend gagal: ${message}`);
			return {
				success: false,
				idempotencyKey: normalizedKey,
				error: {
					name: "missing_api_key",
					message,
					statusCode: null,
					retryable: false,
				},
			};
		}

		const filteredTo = Array.isArray(options.to)
			? allowedRecipients
			: (allowedRecipients[0] ?? "");
		const payload = buildCreateEmailPayload(
			{ ...options, to: filteredTo },
			getFromEmail(),
		);
		const recipientSummary = allowedRecipients.join(", ");

		for (let attempt = 0; attempt <= maxRetries; attempt++) {
			let response: CreateEmailResponse;
			try {
				response = await client.emails.send(payload, {
					idempotencyKey: normalizedKey,
				});
			} catch (networkError) {
				const message =
					networkError instanceof Error
						? networkError.message
						: "Kesalahan jaringan saat menghubungi Resend API.";
				const canRetry = attempt < maxRetries;
				if (!canRetry) {
					logger.error(
						`[Email Error] Gagal kirim ke ${recipientSummary} (${normalizedKey}): ${message}`,
					);
					return {
						success: false,
						idempotencyKey: normalizedKey,
						error: {
							name: "network_error",
							message,
							statusCode: null,
							retryable: true,
						},
					};
				}

				const delay =
					baseDelayMs * 2 ** attempt + Math.floor(Math.random() * jitterMs);
				logger.warn(
					`[Email Retry] Percobaan ${attempt + 1} gagal (${message}), mengulang dalam ${delay}ms...`,
				);
				await sleep(delay);
				continue;
			}

			const { data, error } = response;
			if (!error) {
				return {
					success: true,
					emailId: data.id,
					idempotencyKey: normalizedKey,
				};
			}

			const retryable = isRetryableResendError(error);
			if (!retryable || attempt === maxRetries) {
				logger.error(
					`[Email Error] Gagal kirim ke ${recipientSummary} [${error.name}] (${normalizedKey}): ${error.message}`,
				);
				return {
					success: false,
					idempotencyKey: normalizedKey,
					error: {
						name: error.name,
						message: error.message,
						statusCode: error.statusCode,
						retryable,
					},
				};
			}

			const delay =
				baseDelayMs * 2 ** attempt + Math.floor(Math.random() * jitterMs);
			logger.warn(
				`[Email Retry] Error sementara [${error.name}] ke ${recipientSummary}, mengulang percobaan ${attempt + 2} dalam ${delay}ms...`,
			);
			await sleep(delay);
		}

		return {
			success: false,
			idempotencyKey: normalizedKey,
			error: {
				name: "unknown_error",
				message: "Pengiriman email gagal setelah seluruh percobaan ulang.",
				statusCode: null,
				retryable: false,
			},
		};
	}

	return {
		sendTransactionalEmail,
	};
}

export const emailSenderService = createEmailSenderService();

export const sendTransactionalEmail = emailSenderService.sendTransactionalEmail;
