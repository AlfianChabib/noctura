import "dotenv/config";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { Hono } from "hono";
import type { CreateEmailResponse } from "resend";
import { app } from "@/server/app";
import { createEmailWebhooksRoute } from "@/server/routes/email-webhooks";
import { createEmailSenderService } from "@/server/services/email/email-sender.service";
import {
	createSuppressionService,
	isHardBounce,
	normalizeEmailAddress,
} from "@/server/services/email/suppression.service";
import type { ResendEmailTransport } from "@/server/types/email/email-sender";
import type {
	RecordWebhookEventInput,
	SuppressionReason,
	SuppressionRepository,
	UpsertSuppressionInput,
} from "@/server/types/email/suppression";

const silentLogger = {
	info: () => {},
	warn: () => {},
	error: () => {},
};

function signSvixPayload(params: {
	svixId: string;
	timestampSeconds: number;
	rawBody: string;
	secret: string;
}): string {
	const rawSecret = params.secret.startsWith("whsec_")
		? params.secret.slice("whsec_".length)
		: params.secret;
	const key = Buffer.from(rawSecret, "base64");
	const signedContent = `${params.svixId}.${params.timestampSeconds}.${params.rawBody}`;
	const sig = createHmac("sha256", key).update(signedContent).digest("base64");
	return `v1,${sig}`;
}

function createInMemorySuppressionRepository(
	usersByEmail: Record<string, string> = {},
) {
	const suppressions = new Map<string, UpsertSuppressionInput>();
	const webhookEvents = new Map<string, RecordWebhookEventInput>();
	const consentRevocations: Array<{
		userId: string;
		email: string;
		recordedAt: Date;
	}> = [];

	const repository: SuppressionRepository = {
		async findSuppressionByEmail(normalizedEmail) {
			const row = suppressions.get(normalizedEmail);
			if (!row) return null;
			return {
				id: `sup_${normalizedEmail}`,
				reason: row.reason as SuppressionReason,
			};
		},
		async upsertSuppression(input) {
			suppressions.set(normalizeEmailAddress(input.email), input);
		},
		async hasWebhookEvent(svixId) {
			return webhookEvents.has(svixId);
		},
		async recordWebhookEvent(input) {
			if (!webhookEvents.has(input.svixId)) {
				webhookEvents.set(input.svixId, input);
			}
		},
		async revokeMarketingConsentByEmail(normalizedEmail, recordedAt) {
			const userId = usersByEmail[normalizedEmail];
			if (!userId) return [];
			consentRevocations.push({ userId, email: normalizedEmail, recordedAt });
			return [userId];
		},
	};

	return {
		repository,
		suppressions,
		webhookEvents,
		consentRevocations,
	};
}

test("normalizeEmailAddress and isHardBounce handle display names and bounce types", () => {
	assert.equal(
		normalizeEmailAddress("Raka Pratama <RAKA@Example.ID>"),
		"raka@example.id",
	);
	assert.equal(normalizeEmailAddress("  user@noctura.id "), "user@noctura.id");

	assert.equal(isHardBounce({ type: "Permanent", subType: "General" }), true);
	assert.equal(isHardBounce({ type: "Hard", subType: "NoEmail" }), true);
	assert.equal(
		isHardBounce({ type: "Transient", subType: "MailboxFull" }),
		false,
	);
});

test("POST /api/webhooks/resend rejects missing headers and invalid signatures with 400", async () => {
	const store = createInMemorySuppressionRepository();
	const service = createSuppressionService({
		repository: store.repository,
		logger: silentLogger,
	});
	const testSecret = `whsec_${Buffer.from("test-noctura-secret-key-32bytes!").toString("base64")}`;

	const testApp = new Hono().route(
		"/api/webhooks/resend",
		createEmailWebhooksRoute({
			service,
			getWebhookSecret: () => testSecret,
			logger: silentLogger,
		}),
	);

	const missingHeadersRes = await testApp.request("/api/webhooks/resend", {
		method: "POST",
		body: "{}",
	});
	assert.equal(missingHeadersRes.status, 400);

	const invalidSigRes = await testApp.request("/api/webhooks/resend", {
		method: "POST",
		headers: {
			"svix-id": "msg_invalid_1",
			"svix-timestamp": String(Math.floor(Date.now() / 1000)),
			"svix-signature": "v1,aW52YWxpZHNpZ25hdHVyZQ==",
		},
		body: JSON.stringify({ type: "email.delivered", data: {} }),
	});
	assert.equal(invalidSigRes.status, 400);
});

test("POST /api/webhooks/resend verifies real Svix signature, logs delivered, and handles idempotent replay", async () => {
	const store = createInMemorySuppressionRepository();
	const service = createSuppressionService({
		repository: store.repository,
		logger: silentLogger,
	});
	const testSecret = `whsec_${Buffer.from("test-noctura-secret-key-32bytes!").toString("base64")}`;

	const testApp = new Hono().route(
		"/api/webhooks/resend",
		createEmailWebhooksRoute({
			service,
			getWebhookSecret: () => testSecret,
			logger: silentLogger,
		}),
	);

	const svixId = "msg_delivered_001";
	const timestampSeconds = Math.floor(Date.now() / 1000);
	const rawBody = JSON.stringify({
		type: "email.delivered",
		created_at: "2026-12-02T12:00:00.000Z",
		data: {
			email_id: "email_deliv_1",
			message_id: "msg_1",
			from: "Noctura Official <noreply@yannn.fun>",
			to: ["delivered@resend.dev"],
			subject: "Konfirmasi Pesanan",
		},
	});
	const signature = signSvixPayload({
		svixId,
		timestampSeconds,
		rawBody,
		secret: testSecret,
	});

	const firstRes = await testApp.request("/api/webhooks/resend", {
		method: "POST",
		headers: {
			"svix-id": svixId,
			"svix-timestamp": String(timestampSeconds),
			"svix-signature": signature,
			"content-type": "application/json",
		},
		body: rawBody,
	});

	assert.equal(firstRes.status, 200);
	const firstJson = (await firstRes.json()) as {
		received: boolean;
		idempotentReplay: boolean;
		eventType: string;
	};
	assert.equal(firstJson.received, true);
	assert.equal(firstJson.idempotentReplay, false);
	assert.equal(firstJson.eventType, "email.delivered");
	assert.ok(store.webhookEvents.get(svixId)?.deliveredAt instanceof Date);

	const replayRes = await testApp.request("/api/webhooks/resend", {
		method: "POST",
		headers: {
			"svix-id": svixId,
			"svix-timestamp": String(timestampSeconds),
			"svix-signature": signature,
		},
		body: rawBody,
	});
	assert.equal(replayRes.status, 200);
	const replayJson = (await replayRes.json()) as { idempotentReplay: boolean };
	assert.equal(replayJson.idempotentReplay, true);
});

test("Hard bounce suppresses address and blocks future sendTransactionalEmail calls; soft bounce does not", async () => {
	const store = createInMemorySuppressionRepository();
	const service = createSuppressionService({
		repository: store.repository,
		logger: silentLogger,
	});
	const testSecret = `whsec_${Buffer.from("test-noctura-secret-key-32bytes!").toString("base64")}`;

	const testApp = new Hono().route(
		"/api/webhooks/resend",
		createEmailWebhooksRoute({
			service,
			getWebhookSecret: () => testSecret,
			logger: silentLogger,
		}),
	);

	const ts = Math.floor(Date.now() / 1000);
	const hardBounceBody = JSON.stringify({
		type: "email.bounced",
		created_at: "2026-12-02T12:05:00.000Z",
		data: {
			email_id: "email_bounce_hard",
			message_id: "msg_hb",
			from: "Noctura Official <noreply@yannn.fun>",
			to: ["bounced@resend.dev"],
			subject: "Test",
			bounce: {
				type: "Permanent",
				subType: "NoEmail",
				message: "550 5.1.1 User unknown",
			},
		},
	});
	const hardRes = await testApp.request("/api/webhooks/resend", {
		method: "POST",
		headers: {
			"svix-id": "msg_hb_1",
			"svix-timestamp": String(ts),
			"svix-signature": signSvixPayload({
				svixId: "msg_hb_1",
				timestampSeconds: ts,
				rawBody: hardBounceBody,
				secret: testSecret,
			}),
		},
		body: hardBounceBody,
	});
	assert.equal(hardRes.status, 200);
	assert.equal(await service.isEmailSuppressed("bounced@resend.dev"), true);

	// Soft bounce should NOT permanently suppress
	const softBounceBody = JSON.stringify({
		type: "email.bounced",
		created_at: "2026-12-02T12:06:00.000Z",
		data: {
			email_id: "email_bounce_soft",
			message_id: "msg_sb",
			from: "Noctura Official <noreply@yannn.fun>",
			to: ["mailboxfull@example.id"],
			subject: "Test",
			bounce: {
				type: "Transient",
				subType: "MailboxFull",
				message: "Mailbox full",
			},
		},
	});
	const softRes = await testApp.request("/api/webhooks/resend", {
		method: "POST",
		headers: {
			"svix-id": "msg_sb_1",
			"svix-timestamp": String(ts),
			"svix-signature": signSvixPayload({
				svixId: "msg_sb_1",
				timestampSeconds: ts,
				rawBody: softBounceBody,
				secret: testSecret,
			}),
		},
		body: softBounceBody,
	});
	assert.equal(softRes.status, 200);
	assert.equal(
		await service.isEmailSuppressed("mailboxfull@example.id"),
		false,
	);

	// Verify email-sender skips calling Resend when address is suppressed
	let transportCalled = false;
	const mockTransport: ResendEmailTransport = {
		emails: {
			async send(): Promise<CreateEmailResponse> {
				transportCalled = true;
				return { data: { id: "should_not_send" }, error: null, headers: null };
			},
		},
	};
	const sender = createEmailSenderService({
		getClient: () => mockTransport,
		getFromEmail: () => "Noctura Official <noreply@yannn.fun>",
		isEmailSuppressed: (email) => service.isEmailSuppressed(email),
		logger: silentLogger,
	});
	const sendResult = await sender.sendTransactionalEmail({
		to: "bounced@resend.dev",
		subject: "Should be skipped",
		text: "Hello",
		idempotencyKey: "test-delivery/suppressed-guard",
	});
	assert.equal(transportCalled, false);
	assert.equal(sendResult.success, false);
	if (!sendResult.success) {
		assert.equal(sendResult.error.name, "recipient_suppressed");
	}
});

test("email.complained suppresses address and revokes marketing_email consent", async () => {
	const store = createInMemorySuppressionRepository({
		"complained@resend.dev": "user-uuid-999",
	});
	const service = createSuppressionService({
		repository: store.repository,
		logger: silentLogger,
	});
	const testSecret = `whsec_${Buffer.from("test-noctura-secret-key-32bytes!").toString("base64")}`;

	const testApp = new Hono().route(
		"/api/webhooks/resend",
		createEmailWebhooksRoute({
			service,
			getWebhookSecret: () => testSecret,
			logger: silentLogger,
		}),
	);

	const ts = Math.floor(Date.now() / 1000);
	const body = JSON.stringify({
		type: "email.complained",
		created_at: "2026-12-02T12:10:00.000Z",
		data: {
			email_id: "email_comp_1",
			message_id: "msg_comp_1",
			from: "Noctura Official <noreply@yannn.fun>",
			to: ["complained@resend.dev"],
			subject: "Promo Noctura",
		},
	});

	const res = await testApp.request("/api/webhooks/resend", {
		method: "POST",
		headers: {
			"svix-id": "msg_comp_1",
			"svix-timestamp": String(ts),
			"svix-signature": signSvixPayload({
				svixId: "msg_comp_1",
				timestampSeconds: ts,
				rawBody: body,
				secret: testSecret,
			}),
		},
		body,
	});

	assert.equal(res.status, 200);
	const json = (await res.json()) as {
		suppressedEmails: string[];
		consentRevokedUserIds: string[];
	};
	assert.deepEqual(json.suppressedEmails, ["complained@resend.dev"]);
	assert.deepEqual(json.consentRevokedUserIds, ["user-uuid-999"]);
	assert.equal(
		store.suppressions.get("complained@resend.dev")?.reason,
		"complaint",
	);
	assert.equal(store.consentRevocations.length, 1);
});

test("Main Hono app mounts POST /api/webhooks/resend route", async () => {
	const res = await app.request("/api/webhooks/resend", {
		method: "POST",
		body: "{}",
	});
	// Route exists (returns 400 missing headers, not 404 Not Found)
	assert.notEqual(res.status, 404);
});
