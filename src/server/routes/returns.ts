import { Hono, type MiddlewareHandler } from "hono";
import type { Role } from "@/lib/auth-access";
import { orderIdParamsSchema } from "@/shared/schemas/orders";
import {
	adminReturnsQuerySchema,
	createRmaRequestSchema,
	qcRmaInspectionSchema,
	returnIdParamsSchema,
	reviewRmaRequestSchema,
	shipBackRmaSchema,
} from "@/shared/schemas/returns";
import { type AuthEnv, requireRole } from "../middleware/auth";
import { zodValidator } from "../middleware/validate";
import { returnsService } from "../services/returns.service";
import type { ReturnsService } from "../types/returns";

export interface ReturnsRouteOptions {
	service?: ReturnsService;
	customerAuthMiddleware?: MiddlewareHandler<AuthEnv>;
	orderReadAuthMiddleware?: MiddlewareHandler<AuthEnv>;
	staffReadAuthMiddleware?: MiddlewareHandler<AuthEnv>;
	csReviewAuthMiddleware?: MiddlewareHandler<AuthEnv>;
	qcAuthMiddleware?: MiddlewareHandler<AuthEnv>;
}

export function createReturnsRoute({
	service = returnsService,
	customerAuthMiddleware = requireRole(["customer"]),
	orderReadAuthMiddleware = requireRole([
		"customer",
		"cs_staff",
		"warehouse_staff",
	]),
	staffReadAuthMiddleware = requireRole(["cs_staff", "warehouse_staff"]),
	csReviewAuthMiddleware = requireRole(["cs_staff"]),
	qcAuthMiddleware = requireRole(["warehouse_staff"]),
}: ReturnsRouteOptions = {}) {
	return new Hono<AuthEnv>()
		.get(
			"/orders/:id/returns",
			orderReadAuthMiddleware,
			zodValidator("param", orderIdParamsSchema),
			async (c) => {
				const user = c.get("user");
				const { id } = c.req.valid("param");
				const result = await service.getOrderReturnsContext(id, {
					id: user.id,
					role: (user.role as Role) || "customer",
				});
				return c.json(result, 200);
			},
		)
		.post(
			"/orders/:id/returns",
			customerAuthMiddleware,
			zodValidator("param", orderIdParamsSchema),
			zodValidator("json", createRmaRequestSchema),
			async (c) => {
				const user = c.get("user");
				const { id } = c.req.valid("param");
				const payload = c.req.valid("json");
				const result = await service.submitReturnRequest(id, payload, {
					id: user.id,
					role: (user.role as Role) || "customer",
				});
				return c.json(result, 201);
			},
		)
		.patch(
			"/returns/:id/shipment",
			customerAuthMiddleware,
			zodValidator("param", returnIdParamsSchema),
			zodValidator("json", shipBackRmaSchema),
			async (c) => {
				const user = c.get("user");
				const { id } = c.req.valid("param");
				const payload = c.req.valid("json");
				const result = await service.submitShipBack(id, payload, {
					id: user.id,
					role: (user.role as Role) || "customer",
				});
				return c.json(result, 200);
			},
		)
		.patch(
			"/returns/:id/resolution",
			customerAuthMiddleware,
			zodValidator("param", returnIdParamsSchema),
			async (c) => {
				const user = c.get("user");
				const { id } = c.req.valid("param");
				const result = await service.switchExchangeToRefund(id, {
					id: user.id,
					role: (user.role as Role) || "customer",
				});
				return c.json(result, 200);
			},
		)
		.get(
			"/admin/returns",
			staffReadAuthMiddleware,
			zodValidator("query", adminReturnsQuerySchema),
			async (c) => {
				const query = c.req.valid("query");
				const result = await service.listAdminReturns(query);
				return c.json(result, 200);
			},
		)
		.get(
			"/admin/returns/:id",
			staffReadAuthMiddleware,
			zodValidator("param", returnIdParamsSchema),
			async (c) => {
				const { id } = c.req.valid("param");
				const result = await service.getAdminReturnById(id);
				return c.json({ returnRequest: result }, 200);
			},
		)
		.patch(
			"/admin/returns/:id/reviews",
			csReviewAuthMiddleware,
			zodValidator("param", returnIdParamsSchema),
			zodValidator("json", reviewRmaRequestSchema),
			async (c) => {
				const user = c.get("user");
				const { id } = c.req.valid("param");
				const payload = c.req.valid("json");
				const result = await service.reviewReturnRequest(id, payload, {
					id: user.id,
					role: (user.role as Role) || "cs_staff",
				});
				return c.json(result, 200);
			},
		)
		.patch(
			"/admin/returns/:id/qc-inspections",
			qcAuthMiddleware,
			zodValidator("param", returnIdParamsSchema),
			zodValidator("json", qcRmaInspectionSchema),
			async (c) => {
				const user = c.get("user");
				const { id } = c.req.valid("param");
				const payload = c.req.valid("json");
				const result = await service.completeQcInspection(id, payload, {
					id: user.id,
					role: (user.role as Role) || "warehouse_staff",
				});
				return c.json(result, 200);
			},
		);
}

export const returnsRoute = createReturnsRoute();
