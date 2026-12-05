import { Hono, type MiddlewareHandler } from "hono";
import {
	adminOrderListQuerySchema,
	orderIdParamsSchema,
	shipOrderInputSchema,
} from "@/shared/schemas/orders";
import { type AuthEnv, requireRole } from "../middleware/auth";
import { zodValidator } from "../middleware/validate";
import { orderService } from "../services/order.service";
import type { ExecutionContextLike } from "../types/common";
import type { AdminOrderService } from "../types/order";

export interface AdminOrdersRouteOptions {
	service?: AdminOrderService;
	readMiddleware?: MiddlewareHandler<AuthEnv>;
	fulfillMiddleware?: MiddlewareHandler<AuthEnv>;
}

function getOptionalExecutionCtx(c: {
	executionCtx: ExecutionContextLike;
}): ExecutionContextLike | undefined {
	try {
		return c.executionCtx;
	} catch {
		return undefined;
	}
}

export function createAdminOrdersRoute({
	service = orderService,
	readMiddleware = requireRole(["warehouse_staff", "cs_staff", "merchandiser"]),
	fulfillMiddleware = requireRole(["warehouse_staff"]),
}: AdminOrdersRouteOptions = {}) {
	return new Hono<AuthEnv>()
		.get(
			"/",
			readMiddleware,
			zodValidator("query", adminOrderListQuerySchema),
			async (c) => {
				const query = c.req.valid("query");
				const result = await service.listAdminOrders(query);
				c.header("Cache-Control", "private, no-store");
				return c.json(result, 200);
			},
		)
		.get(
			"/:id",
			readMiddleware,
			zodValidator("param", orderIdParamsSchema),
			async (c) => {
				const { id } = c.req.valid("param");
				const result = await service.getAdminOrderById(id);
				c.header("Cache-Control", "private, no-store");
				return c.json(result, 200);
			},
		)
		.patch(
			"/:id/pack",
			fulfillMiddleware,
			zodValidator("param", orderIdParamsSchema),
			async (c) => {
				const { id } = c.req.valid("param");
				const result = await service.startOrderPacking(id);
				c.header("Cache-Control", "private, no-store");
				return c.json(result, 200);
			},
		)
		.patch(
			"/:id/ship",
			fulfillMiddleware,
			zodValidator("param", orderIdParamsSchema),
			zodValidator("json", shipOrderInputSchema),
			async (c) => {
				const { id } = c.req.valid("param");
				const payload = c.req.valid("json");
				const result = await service.shipOrder(
					id,
					payload,
					getOptionalExecutionCtx(c),
				);
				c.header("Cache-Control", "private, no-store");
				return c.json(result, 200);
			},
		);
}

export const adminOrdersRoute = createAdminOrdersRoute();
