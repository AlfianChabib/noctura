import { Hono, type MiddlewareHandler } from "hono";
import type { Role } from "@/lib/auth-access";
import {
	adminRefundsQuerySchema,
	confirmManualRefundSchema,
	executeAdminRefundSchema,
	manualBankAccountSchema,
	refundIdParamsSchema,
} from "@/shared/schemas/refunds";
import { returnIdParamsSchema } from "@/shared/schemas/returns";
import { type AuthEnv, requireRole } from "../middleware/auth";
import { zodValidator } from "../middleware/validate";
import { refundService } from "../services/refund.service";
import type { RefundService } from "../types/refunds";

export interface RefundsRouteOptions {
	service?: RefundService;
	customerAuthMiddleware?: MiddlewareHandler<AuthEnv>;
	adminAuthMiddleware?: MiddlewareHandler<AuthEnv>;
}

export function createRefundsRoute({
	service = refundService,
	customerAuthMiddleware = requireRole(["customer"]),
	adminAuthMiddleware = requireRole(["admin"]),
}: RefundsRouteOptions = {}) {
	return new Hono<AuthEnv>()
		.patch(
			"/returns/:id/refund-bank-info",
			customerAuthMiddleware,
			zodValidator("param", returnIdParamsSchema),
			zodValidator("json", manualBankAccountSchema),
			async (c) => {
				const user = c.get("user");
				const { id } = c.req.valid("param");
				const payload = c.req.valid("json");
				const refund = await service.submitCustomerRefundBankInfo(id, payload, {
					id: user.id,
					role: (user.role as Role) || "customer",
				});
				return c.json({ refund }, 200);
			},
		)
		.post(
			"/admin/returns/:id/refund",
			adminAuthMiddleware,
			zodValidator("param", returnIdParamsSchema),
			zodValidator("json", executeAdminRefundSchema),
			async (c) => {
				const user = c.get("user");
				const { id } = c.req.valid("param");
				const payload = c.req.valid("json");
				const result = await service.executeReturnRefund(id, payload, {
					id: user.id,
					role: (user.role as Role) || "admin",
				});
				return c.json(result, 200);
			},
		)
		.patch(
			"/admin/refunds/:id/confirm",
			adminAuthMiddleware,
			zodValidator("param", refundIdParamsSchema),
			zodValidator("json", confirmManualRefundSchema),
			async (c) => {
				const user = c.get("user");
				const { id } = c.req.valid("param");
				const payload = c.req.valid("json");
				const result = await service.confirmManualRefund(id, payload, {
					id: user.id,
					role: (user.role as Role) || "admin",
				});
				return c.json(result, 200);
			},
		)
		.get(
			"/admin/refunds",
			adminAuthMiddleware,
			zodValidator("query", adminRefundsQuerySchema),
			async (c) => {
				const query = c.req.valid("query");
				const result = await service.listAdminRefunds(query);
				return c.json(result, 200);
			},
		)
		.get(
			"/admin/refunds/:id",
			adminAuthMiddleware,
			zodValidator("param", refundIdParamsSchema),
			async (c) => {
				const { id } = c.req.valid("param");
				const refund = await service.getAdminRefundById(id);
				return c.json({ refund }, 200);
			},
		);
}

export const refundsRoute = createRefundsRoute();
