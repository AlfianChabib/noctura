import { Hono, type MiddlewareHandler } from "hono";
import {
	checkoutHeaderSchema,
	checkoutInputSchema,
} from "@/shared/schemas/checkout";
import { extractRequestAuditMetadata } from "../lib/privacy-helpers";
import { type AuthEnv, requireRole } from "../middleware/auth";
import { createCheckoutRateLimitMiddleware } from "../middleware/rate-limit";
import { zodValidator } from "../middleware/validate";
import { checkoutService } from "../services/checkout.service";
import type { CheckoutService } from "../types/checkout";

export interface CheckoutRouteOptions {
	service?: CheckoutService;
	authMiddleware?: MiddlewareHandler<AuthEnv>;
	rateLimitMiddleware?: MiddlewareHandler<AuthEnv>;
}

export function createCheckoutRoute({
	service = checkoutService,
	authMiddleware = requireRole(["customer"]),
	rateLimitMiddleware = createCheckoutRateLimitMiddleware(),
}: CheckoutRouteOptions = {}) {
	return new Hono<AuthEnv>().post(
		"/",
		authMiddleware,
		rateLimitMiddleware,
		zodValidator("header", checkoutHeaderSchema),
		zodValidator("json", checkoutInputSchema),
		async (c) => {
			const user = c.get("user");
			const headers = c.req.valid("header");
			const payload = c.req.valid("json");
			const auditMeta = extractRequestAuditMetadata(c.req.raw.headers);

			const result = await service.createCheckout(
				{
					id: user.id,
					email: user.email,
					name: user.name,
					phone: (user as { phone?: string | null }).phone ?? null,
				},
				payload,
				headers["idempotency-key"],
				auditMeta,
			);

			if (result.idempotentReplay) {
				return c.json(result, 200);
			}
			return c.json(result, 201);
		},
	);
}

export const checkoutRoute = createCheckoutRoute();
