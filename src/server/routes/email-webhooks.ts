import { Hono } from "hono";
import { Resend, type WebhookEventPayload } from "resend";
import { env } from "@/env";
import { suppressionService } from "../services/email/suppression.service";
import type { SuppressionService } from "../types/email/suppression";

export interface VerifyResendWebhookInput {
	payload: string;
	headers: {
		id: string;
		timestamp: string;
		signature: string;
	};
	webhookSecret: string;
}

export interface EmailWebhooksRouteOptions {
	service?: SuppressionService;
	getWebhookSecret?: () => string | undefined;
	verifyWebhook?: (input: VerifyResendWebhookInput) => WebhookEventPayload;
	logger?: Pick<Console, "warn" | "error">;
}

function defaultVerifyWebhook(
	input: VerifyResendWebhookInput,
): WebhookEventPayload {
	const apiKey =
		(typeof process !== "undefined"
			? process.env.RESEND_API_KEY?.trim()
			: undefined) || env.RESEND_API_KEY?.trim();
	const client = new Resend(apiKey || "re_verify_only");
	return client.webhooks.verify(input);
}

export function createEmailWebhooksRoute({
	service = suppressionService,
	getWebhookSecret = () =>
		(typeof process !== "undefined"
			? process.env.RESEND_WEBHOOK_SECRET
			: undefined) || env.RESEND_WEBHOOK_SECRET,
	verifyWebhook = defaultVerifyWebhook,
	logger = console,
}: EmailWebhooksRouteOptions = {}) {
	return new Hono().post("/", async (c) => {
		const webhookSecret = getWebhookSecret()?.trim();
		if (!webhookSecret) {
			logger.error(
				"[Resend Webhook] RESEND_WEBHOOK_SECRET belum dikonfigurasi.",
			);
			return c.json(
				{
					error: "RESEND_WEBHOOK_SECRET_MISSING",
					message: "Webhook signing secret Resend belum dikonfigurasi.",
				},
				500,
			);
		}

		const svixId = c.req.header("svix-id")?.trim();
		const svixTimestamp = c.req.header("svix-timestamp")?.trim();
		const svixSignature = c.req.header("svix-signature")?.trim();

		if (!svixId || !svixTimestamp || !svixSignature) {
			return c.json(
				{
					error: "MISSING_SVIX_HEADERS",
					message:
						"Header svix-id, svix-timestamp, dan svix-signature wajib disertakan.",
				},
				400,
			);
		}

		const rawPayload = await c.req.text();
		let verifiedEvent: WebhookEventPayload;
		try {
			verifiedEvent = verifyWebhook({
				payload: rawPayload,
				headers: {
					id: svixId,
					timestamp: svixTimestamp,
					signature: svixSignature,
				},
				webhookSecret,
			});
		} catch (error) {
			logger.warn("[Resend Webhook] Verifikasi signature gagal:", {
				svixId,
				error: error instanceof Error ? error.message : String(error),
			});
			return c.json(
				{
					error: "INVALID_WEBHOOK_SIGNATURE",
					message: "Tanda tangan webhook Resend tidak valid.",
				},
				400,
			);
		}

		const result = await service.handleResendWebhookEvent({
			svixId,
			event: verifiedEvent,
		});

		return c.json(
			{
				received: true,
				idempotentReplay: result.idempotentReplay,
				eventType: result.eventType,
				suppressedEmails: result.suppressedEmails,
				consentRevokedUserIds: result.consentRevokedUserIds,
			},
			200,
		);
	});
}

export const emailWebhooksRoute = createEmailWebhooksRoute();
