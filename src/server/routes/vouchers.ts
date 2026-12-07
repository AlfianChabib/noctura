import { Hono, type MiddlewareHandler } from "hono";
import { voucherValidateInputSchema } from "@/shared/schemas/voucher";
import { type AuthEnv, requireRole } from "../middleware/auth";
import { createAccountActionRateLimitMiddleware } from "../middleware/rate-limit";
import { zodValidator } from "../middleware/validate";
import { voucherService } from "../services/voucher.service";
import type { VoucherService } from "../types/voucher";

export interface VoucherRouteOptions {
	service?: VoucherService;
	authMiddleware?: MiddlewareHandler<AuthEnv>;
	rateLimitMiddleware?: MiddlewareHandler<AuthEnv>;
}

export function createVoucherRoute({
	service = voucherService,
	authMiddleware = requireRole(["customer"]),
	rateLimitMiddleware = createAccountActionRateLimitMiddleware(
		"voucher-validate-account",
		15,
	),
}: VoucherRouteOptions = {}) {
	return new Hono<AuthEnv>().post(
		"/validations",
		authMiddleware,
		rateLimitMiddleware,
		zodValidator("json", voucherValidateInputSchema),
		async (c) => {
			const user = c.get("user");
			const payload = c.req.valid("json");
			const result = await service.validateVoucher(payload, user.id);
			return c.json(result, 200);
		},
	);
}

export const voucherRoute = createVoucherRoute();
