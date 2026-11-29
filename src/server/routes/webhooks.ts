import { Hono } from "hono";
import { midtransWebhookPayloadSchema } from "@/shared/schemas/payment";
import { zodValidator } from "../middleware/validate";
import { webhookHandlerService } from "../services/webhook-handler.service";
import type { WebhookHandlerService } from "../types/webhooks";

export interface WebhooksRouteOptions {
	service?: WebhookHandlerService;
}

export function createWebhooksRoute({
	service = webhookHandlerService,
}: WebhooksRouteOptions = {}) {
	return new Hono().post(
		"/midtrans",
		zodValidator("json", midtransWebhookPayloadSchema),
		async (c) => {
			const payload = c.req.valid("json");
			const result = await service.handleMidtransNotification(payload);
			return c.json(result, 200);
		},
	);
}

export const webhooksRoute = createWebhooksRoute();
