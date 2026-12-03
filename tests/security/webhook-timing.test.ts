import "dotenv/config";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { Hono } from "hono";
import { errorHandler } from "@/server/middleware/error-handler";
import { createEmailWebhooksRoute } from "@/server/routes/email-webhooks";
import { createWebhooksRoute } from "@/server/routes/webhooks";
import {
	computeMidtransSignature,
	createWebhookHandlerService,
	verifyMidtransSignature,
} from "@/server/services/webhook-handler.service";

function flipHexCharAt(hex: string, index: number): string {
	const current = hex[index] ?? "0";
	const replacement = current === "0" ? "1" : "0";
	return `${hex.slice(0, index)}${replacement}${hex.slice(index + 1)}`;
}

function median(values: readonly number[]): number {
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	if (sorted.length % 2 === 0) {
		return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
	}
	return sorted[mid] ?? 0;
}

test("TASK-702: Midtrans SHA-512 verification rejects 1-char-diff, wrong-length, and malformed signatures while supporting key rotation", () => {
	const currentKey = "midtrans-sig-current-test-key-2026";
	const previousKey = "midtrans-sig-previous-test-key-2026";
	const candidateKeys = [currentKey, previousKey] as const;

	const basePayload = {
		order_id: "INV-261203-TIMING01-A1",
		status_code: "200",
		gross_amount: "450000.00",
	};

	const validSigCurrent = computeMidtransSignature({
		orderId: basePayload.order_id,
		statusCode: basePayload.status_code,
		grossAmount: basePayload.gross_amount,
		secretKey: currentKey,
	});
	const validSigPrevious = computeMidtransSignature({
		orderId: basePayload.order_id,
		statusCode: basePayload.status_code,
		grossAmount: basePayload.gross_amount,
		secretKey: previousKey,
	});

	assert.equal(validSigCurrent.length, 128);
	assert.equal(
		verifyMidtransSignature(
			{ ...basePayload, signature_key: validSigCurrent },
			candidateKeys,
		),
		true,
	);
	assert.equal(
		verifyMidtransSignature(
			{ ...basePayload, signature_key: validSigCurrent.toUpperCase() },
			candidateKeys,
		),
		true,
	);
	assert.equal(
		verifyMidtransSignature(
			{ ...basePayload, signature_key: validSigPrevious },
			candidateKeys,
		),
		true,
	);

	// 1-character forgery at first, middle, and last nibble must all fail
	const diffFirst = flipHexCharAt(validSigCurrent, 0);
	const diffMiddle = flipHexCharAt(validSigCurrent, 64);
	const diffLast = flipHexCharAt(validSigCurrent, 127);

	for (const forged of [diffFirst, diffMiddle, diffLast]) {
		assert.equal(forged.length, 128);
		assert.equal(
			verifyMidtransSignature(
				{ ...basePayload, signature_key: forged },
				candidateKeys,
			),
			false,
		);
	}

	// Wrong length / non-hex / wrong key must fail
	assert.equal(
		verifyMidtransSignature(
			{ ...basePayload, signature_key: validSigCurrent.slice(0, 127) },
			candidateKeys,
		),
		false,
	);
	assert.equal(
		verifyMidtransSignature(
			{ ...basePayload, signature_key: `${"z".repeat(128)}` },
			candidateKeys,
		),
		false,
	);
	assert.equal(
		verifyMidtransSignature(
			{ ...basePayload, signature_key: validSigCurrent },
			["completely-different-secret"],
		),
		false,
	);
});

test("TASK-702: timing-safe evaluation exhibits statistically uniform duration between 1-char-diff (first vs last) and completely random 128-hex signatures", () => {
	const candidateKeys = [
		"timing-secret-key-primary-2026",
		"timing-secret-key-rotated-2026",
	] as const;
	const basePayload = {
		order_id: "INV-261203-TIMING02-A1",
		status_code: "200",
		gross_amount: "990000.00",
	};

	const validSig = computeMidtransSignature({
		orderId: basePayload.order_id,
		statusCode: basePayload.status_code,
		grossAmount: basePayload.gross_amount,
		secretKey: candidateKeys[0],
	});
	const diffFirst = flipHexCharAt(validSig, 0);
	const diffLast = flipHexCharAt(validSig, 127);
	const diffAll = validSig
		.split("")
		.map((ch) => (ch === "a" ? "b" : "a"))
		.join("");

	// JIT warmup
	for (let i = 0; i < 400; i += 1) {
		verifyMidtransSignature(
			{ ...basePayload, signature_key: i % 2 === 0 ? diffFirst : diffLast },
			candidateKeys,
		);
	}

	// Interleaved micro-batch measurements to minimize OS scheduler skew
	const batchSize = 50;
	const batches = 30;
	const firstBatches: number[] = [];
	const lastBatches: number[] = [];
	const allBatches: number[] = [];

	for (let b = 0; b < batches; b += 1) {
		const t1Start = performance.now();
		for (let i = 0; i < batchSize; i += 1) {
			verifyMidtransSignature(
				{ ...basePayload, signature_key: diffFirst },
				candidateKeys,
			);
		}
		firstBatches.push(performance.now() - t1Start);

		const t2Start = performance.now();
		for (let i = 0; i < batchSize; i += 1) {
			verifyMidtransSignature(
				{ ...basePayload, signature_key: diffLast },
				candidateKeys,
			);
		}
		lastBatches.push(performance.now() - t2Start);

		const t3Start = performance.now();
		for (let i = 0; i < batchSize; i += 1) {
			verifyMidtransSignature(
				{ ...basePayload, signature_key: diffAll },
				candidateKeys,
			);
		}
		allBatches.push(performance.now() - t3Start);
	}

	const medFirst = median(firstBatches);
	const medLast = median(lastBatches);
	const medAll = median(allBatches);

	const maxMed = Math.max(medFirst, medLast, medAll);
	const minMed = Math.max(0.0001, Math.min(medFirst, medLast, medAll));
	const ratio = maxMed / minMed;

	assert.ok(
		ratio < 1.5,
		`Expected constant-time median ratio < 1.5x across mismatch positions, got ${ratio.toFixed(3)} (first=${medFirst.toFixed(3)}ms, last=${medLast.toFixed(3)}ms, all=${medAll.toFixed(3)}ms)`,
	);
});

test("TASK-702: POST /api/webhooks/midtrans rejects 1-char-diff forged signature with 401 and strips sensitive fields from audit log", async () => {
	const insertedAuditLogs: Array<Record<string, unknown>> = [];
	let txEntered = false;

	const fakeDb = {
		insert: () => ({
			values: async (row: Record<string, unknown>) => {
				insertedAuditLogs.push(row);
				return [];
			},
		}),
		transaction: async () => {
			txEntered = true;
			throw new Error("Transaction must not execute on invalid signature");
		},
	};

	const service = createWebhookHandlerService({
		db: fakeDb as unknown as NonNullable<
			Parameters<typeof createWebhookHandlerService>[0]
		>["db"],
		getSignatureKeys: () => ({
			currentKey: "webhook-pen-test-key",
		}),
	});

	const app = new Hono();
	app.onError(errorHandler);
	app.route("/api/webhooks", createWebhooksRoute({ service }));

	const validSig = computeMidtransSignature({
		orderId: "INV-261203-PEN01-A1",
		statusCode: "200",
		grossAmount: "500000.00",
		secretKey: "webhook-pen-test-key",
	});
	const oneCharForgedSig = flipHexCharAt(validSig, 127);

	const res = await app.request("/api/webhooks/midtrans", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			order_id: "INV-261203-PEN01-A1",
			status_code: "200",
			gross_amount: "500000.00",
			transaction_status: "settlement",
			signature_key: oneCharForgedSig,
			payment_type: "credit_card",
			saved_token_id: "tok_secret_saved_card_123",
			card_number: "4811111111111114",
		}),
	});

	assert.equal(res.status, 401);
	const body = (await res.json()) as {
		success: false;
		error: { code?: string };
	};
	assert.equal(body.error.code, "INVALID_WEBHOOK_SIGNATURE");
	assert.equal(txEntered, false);
	assert.equal(insertedAuditLogs.length, 1);
	assert.equal(insertedAuditLogs[0]?.signatureValid, false);
	assert.equal(insertedAuditLogs[0]?.httpStatusReturned, 401);

	const loggedPayload = insertedAuditLogs[0]?.payload as Record<
		string,
		unknown
	>;
	assert.equal(loggedPayload.signature_key, undefined);
	assert.equal(loggedPayload.saved_token_id, undefined);
	assert.equal(loggedPayload.card_number, undefined);
});

test("TASK-702: POST /api/webhooks/resend rejects tampered Svix HMAC signature and missing headers", async () => {
	const rawSecretBytes = Buffer.from("resend-svix-secret-key-2026-test");
	const webhookSecret = `whsec_${rawSecretBytes.toString("base64")}`;
	let serviceCalled = false;

	const route = createEmailWebhooksRoute({
		getWebhookSecret: () => webhookSecret,
		service: {
			handleResendWebhookEvent: async () => {
				serviceCalled = true;
				return {
					idempotentReplay: false,
					eventType: "email.bounced",
					suppressedEmails: [],
					consentRevokedUserIds: [],
				};
			},
		} as unknown as NonNullable<
			Parameters<typeof createEmailWebhooksRoute>[0]
		>["service"],
	});

	const app = new Hono();
	app.route("/api/webhooks/resend", route);

	const payloadStr = JSON.stringify({
		type: "email.bounced",
		created_at: new Date().toISOString(),
		data: { email_id: "em_123", to: ["buyer@example.com"] },
	});
	const svixId = "msg_test_timing_01";
	const svixTimestamp = String(Math.floor(Date.now() / 1000));
	const signedContent = `${svixId}.${svixTimestamp}.${payloadStr}`;
	const validDigest = createHmac("sha256", rawSecretBytes)
		.update(signedContent)
		.digest("base64");
	const tamperedSig = `v1,${validDigest.slice(0, -2)}AA`;

	const missingHeadersRes = await app.request("/api/webhooks/resend", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: payloadStr,
	});
	assert.equal(missingHeadersRes.status, 400);

	const invalidSigRes = await app.request("/api/webhooks/resend", {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			"svix-id": svixId,
			"svix-timestamp": svixTimestamp,
			"svix-signature": tamperedSig,
		},
		body: payloadStr,
	});
	assert.equal(invalidSigRes.status, 400);
	const body = (await invalidSigRes.json()) as { error: string };
	assert.equal(body.error, "INVALID_WEBHOOK_SIGNATURE");
	assert.equal(serviceCalled, false);
});
