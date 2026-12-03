import { Hono, type MiddlewareHandler } from "hono";
import { retryPaymentParamsSchema } from "@/shared/schemas/payment";
import { type AuthEnv, requireRole } from "../middleware/auth";
import { createAccountActionRateLimitMiddleware } from "../middleware/rate-limit";
import { zodValidator } from "../middleware/validate";
import { midtransService } from "../services/midtrans.service";
import type { MidtransService } from "../types/midtrans";

export interface PaymentsRouteOptions {
	service?: Pick<MidtransService, "retryOrderPayment">;
	authMiddleware?: MiddlewareHandler<AuthEnv>;
	rateLimitMiddleware?: MiddlewareHandler<AuthEnv>;
}

export function createPaymentsRoute({
	service = midtransService,
	authMiddleware = requireRole(["customer"]),
	rateLimitMiddleware = createAccountActionRateLimitMiddleware(
		"retry-payment-account",
		10,
	),
}: PaymentsRouteOptions = {}) {
	return new Hono<AuthEnv>().post(
		"/orders/:id/retry-payment",
		authMiddleware,
		rateLimitMiddleware,
		zodValidator("param", retryPaymentParamsSchema),
		async (c) => {
			const user = c.get("user");
			const { id } = c.req.valid("param");

			const result = await service.retryOrderPayment(id, {
				id: user.id,
				email: user.email,
				name: user.name,
				phone: (user as { phone?: string | null }).phone ?? null,
			});

			return c.json(result, 201);
		},
	);
}

export const paymentsRoute = createPaymentsRoute();
