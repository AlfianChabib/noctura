import { Hono, type MiddlewareHandler } from "hono";
import {
	orderIdParamsSchema,
	orderListQuerySchema,
} from "@/shared/schemas/orders";
import { type AuthEnv, requireRole } from "../middleware/auth";
import { zodValidator } from "../middleware/validate";
import { orderService } from "../services/order.service";
import type { OrderService } from "../types/order";

export interface OrdersRouteOptions {
	service?: OrderService;
	authMiddleware?: MiddlewareHandler<AuthEnv>;
}

export function createOrdersRoute({
	service = orderService,
	authMiddleware = requireRole(["customer"]),
}: OrdersRouteOptions = {}) {
	return new Hono<AuthEnv>()
		.use("*", authMiddleware)
		.get("/", zodValidator("query", orderListQuerySchema), async (c) => {
			const user = c.get("user");
			const query = c.req.valid("query");
			const result = await service.listCustomerOrders(user.id, query);
			return c.json(result, 200);
		})
		.get("/:id", zodValidator("param", orderIdParamsSchema), async (c) => {
			const user = c.get("user");
			const { id } = c.req.valid("param");
			const result = await service.getCustomerOrderById(user.id, id);
			return c.json(result, 200);
		});
}

export const ordersRoute = createOrdersRoute();
