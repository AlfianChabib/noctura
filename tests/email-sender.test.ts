import assert from "node:assert/strict";
import test from "node:test";
import type {
	CreateEmailOptions,
	CreateEmailRequestOptions,
	CreateEmailResponse,
} from "resend";
import {
	buildEmailIdempotencyKey,
	createEmailSenderService,
	isRetryableResendError,
	MAX_IDEMPOTENCY_KEY_LENGTH,
} from "@/server/services/email/email-sender.service";
import { createResendClient } from "@/server/services/email/resend-client";
import type { ResendEmailTransport } from "@/server/types/email/email-sender";

const silentLogger = {
	error: () => {},
	warn: () => {},
};

test("buildEmailIdempotencyKey formats <event-type>/<entity-id> and enforces 256-char limit", () => {
	assert.equal(
		buildEmailIdempotencyKey("order-confirmation", "INV-261124-001"),
		"order-confirmation/INV-261124-001",
	);
	assert.equal(
		buildEmailIdempotencyKey(" shipping-update ", " AWB-123456 "),
		"shipping-update/AWB-123456",
	);

	assert.throws(() => buildEmailIdempotencyKey("", "INV-1"), /wajib diisi/);
	assert.throws(
		() => buildEmailIdempotencyKey("order-confirmation", "   "),
		/wajib diisi/,
	);

	const oversizedEntity = "x".repeat(MAX_IDEMPOTENCY_KEY_LENGTH);
	assert.throws(
		() => buildEmailIdempotencyKey("order-confirmation", oversizedEntity),
		/256/,
	);
});

test("createResendClient throws descriptive error when API key is missing", () => {
	assert.throws(() => createResendClient(""), /RESEND_API_KEY/);
	assert.throws(() => createResendClient("   "), /RESEND_API_KEY/);
});

test("isRetryableResendError distinguishes transient vs permanent errors", () => {
	assert.equal(
		isRetryableResendError({ name: "rate_limit_exceeded", statusCode: 429 }),
		true,
	);
	assert.equal(
		isRetryableResendError({ name: "internal_server_error", statusCode: 500 }),
		true,
	);
	assert.equal(
		isRetryableResendError({ name: "application_error", statusCode: 503 }),
		true,
	);
	assert.equal(
		isRetryableResendError({
			name: "concurrent_idempotent_requests",
			statusCode: 409,
		}),
		true,
	);

	assert.equal(
		isRetryableResendError({ name: "validation_error", statusCode: 400 }),
		false,
	);
	assert.equal(
		isRetryableResendError({ name: "invalid_api_key", statusCode: 401 }),
		false,
	);
	assert.equal(
		isRetryableResendError({ name: "invalid_from_address", statusCode: 403 }),
		false,
	);
	assert.equal(
		isRetryableResendError({
			name: "invalid_idempotent_request",
			statusCode: 409,
		}),
		false,
	);
});

test("sendTransactionalEmail sends email with idempotencyKey and preserves duplicate emailId", async () => {
	const seenCalls: Array<{
		payload: CreateEmailOptions;
		options?: CreateEmailRequestOptions;
	}> = [];
	const idByKey = new Map<string, string>();
	let counter = 0;

	const mockTransport: ResendEmailTransport = {
		emails: {
			async send(payload, options): Promise<CreateEmailResponse> {
				seenCalls.push({ payload, options });
				const key = options?.idempotencyKey ?? "";
				const existingId = idByKey.get(key);
				if (existingId) {
					return { data: { id: existingId }, error: null, headers: null };
				}
				counter += 1;
				const generatedId = `email_${counter}`;
				idByKey.set(key, generatedId);
				return { data: { id: generatedId }, error: null, headers: null };
			},
		},
	};

	const service = createEmailSenderService({
		getClient: () => mockTransport,
		getFromEmail: () => "Noctura Official <noreply@yannn.fun>",
		logger: silentLogger,
	});

	const key = buildEmailIdempotencyKey("order-confirmation", "INV-261202-001");
	const first = await service.sendTransactionalEmail({
		to: "delivered@resend.dev",
		subject: "Konfirmasi Pesanan INV-261202-001",
		html: "<p>Terima kasih.</p>",
		idempotencyKey: key,
	});

	const second = await service.sendTransactionalEmail({
		to: "delivered@resend.dev",
		subject: "Konfirmasi Pesanan INV-261202-001",
		html: "<p>Terima kasih.</p>",
		idempotencyKey: key,
	});

	assert.deepEqual(first, {
		success: true,
		emailId: "email_1",
		idempotencyKey: key,
	});
	assert.deepEqual(second, {
		success: true,
		emailId: "email_1",
		idempotencyKey: key,
	});
	assert.equal(seenCalls.length, 2);
	assert.equal(
		seenCalls[0]?.payload.from,
		"Noctura Official <noreply@yannn.fun>",
	);
	assert.equal(seenCalls[0]?.options?.idempotencyKey, key);
});

test("sendTransactionalEmail returns { success: false } without retrying non-retryable Resend errors", async () => {
	let attempts = 0;

	const mockTransport: ResendEmailTransport = {
		emails: {
			async send(): Promise<CreateEmailResponse> {
				attempts += 1;
				return {
					data: null,
					error: {
						name: "invalid_from_address",
						message: "The noctura.id domain is not verified.",
						statusCode: 403,
					},
					headers: null,
				};
			},
		},
	};

	const service = createEmailSenderService({
		getClient: () => mockTransport,
		getFromEmail: () => "Noctura Official <noreply@yannn.fun>",
		maxRetries: 3,
		baseDelayMs: 1,
		jitterMs: 0,
		sleep: async () => {},
		logger: silentLogger,
	});

	const result = await service.sendTransactionalEmail({
		to: "delivered@resend.dev",
		subject: "Test Domain Mismatch",
		text: "Hello",
		idempotencyKey: "test-delivery/403",
	});

	assert.equal(attempts, 1);
	assert.equal(result.success, false);
	if (!result.success) {
		assert.equal(result.error.name, "invalid_from_address");
		assert.equal(result.error.statusCode, 403);
		assert.equal(result.error.retryable, false);
	}
});

test("sendTransactionalEmail retries transient 429/500 errors with backoff and succeeds on recovery", async () => {
	let attempts = 0;
	const delays: number[] = [];

	const mockTransport: ResendEmailTransport = {
		emails: {
			async send(): Promise<CreateEmailResponse> {
				attempts += 1;
				if (attempts === 1) {
					return {
						data: null,
						error: {
							name: "rate_limit_exceeded",
							message: "Too many requests",
							statusCode: 429,
						},
						headers: null,
					};
				}
				if (attempts === 2) {
					return {
						data: null,
						error: {
							name: "internal_server_error",
							message: "Temporary upstream failure",
							statusCode: 500,
						},
						headers: null,
					};
				}
				return {
					data: { id: "email_recovered_3" },
					error: null,
					headers: null,
				};
			},
		},
	};

	const service = createEmailSenderService({
		getClient: () => mockTransport,
		getFromEmail: () => "Noctura Official <noreply@yannn.fun>",
		maxRetries: 2,
		baseDelayMs: 10,
		jitterMs: 0,
		sleep: async (ms) => {
			delays.push(ms);
		},
		logger: silentLogger,
	});

	const result = await service.sendTransactionalEmail({
		to: "delivered@resend.dev",
		subject: "Retry Test",
		text: "Retry body",
		idempotencyKey: "test-delivery/retry-ok",
	});

	assert.equal(attempts, 3);
	assert.deepEqual(delays, [10, 20]);
	assert.deepEqual(result, {
		success: true,
		emailId: "email_recovered_3",
		idempotencyKey: "test-delivery/retry-ok",
	});
});

test("sendTransactionalEmail handles transport throws and invalid input without throwing", async () => {
	const mockTransport: ResendEmailTransport = {
		emails: {
			async send(): Promise<CreateEmailResponse> {
				throw new Error("Network timeout");
			},
		},
	};

	const service = createEmailSenderService({
		getClient: () => mockTransport,
		getFromEmail: () => "Noctura Official <noreply@yannn.fun>",
		maxRetries: 1,
		baseDelayMs: 1,
		jitterMs: 0,
		sleep: async () => {},
		logger: silentLogger,
	});

	const missingBody = await service.sendTransactionalEmail({
		to: "delivered@resend.dev",
		subject: "No body",
		idempotencyKey: "test-delivery/no-body",
	});
	assert.equal(missingBody.success, false);
	if (!missingBody.success) {
		assert.equal(missingBody.error.name, "validation_error");
	}

	const networkFail = await service.sendTransactionalEmail({
		to: "delivered@resend.dev",
		subject: "Timeout",
		text: "Test",
		idempotencyKey: "test-delivery/timeout",
	});
	assert.equal(networkFail.success, false);
	if (!networkFail.success) {
		assert.equal(networkFail.error.name, "network_error");
		assert.equal(networkFail.error.retryable, true);
	}
});
