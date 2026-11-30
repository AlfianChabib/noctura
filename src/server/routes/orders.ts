import { Hono, type MiddlewareHandler } from "hono";
import { retryPaymentParamsSchema } from "@/shared/schemas/payment";
import { type AuthEnv, requireRole } from "../middleware/auth";
import { zodValidator } from "../middleware/validate";
import { type OrderService, orderService } from "../services/order.service";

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
		.get("/:id", zodValidator("param", retryPaymentParamsSchema), async (c) => {
			const user = c.get("user");
			const { id } = c.req.valid("param");
			const result = await service.getCustomerOrderById(user.id, id);
			return c.json(result, 200);
		});
}

export const ordersRoute = createOrdersRoute();
