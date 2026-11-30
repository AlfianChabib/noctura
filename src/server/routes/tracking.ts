import { Hono, type MiddlewareHandler } from "hono";
import type { Role } from "@/lib/auth-access";
import { orderIdParamsSchema } from "@/shared/schemas/orders";
import { type AuthEnv, requireRole } from "../middleware/auth";
import { zodValidator } from "../middleware/validate";
import { trackingService } from "../services/tracking.service";
import type { TrackingService } from "../types/tracking";

export interface TrackingRouteOptions {
	service?: TrackingService;
	authMiddleware?: MiddlewareHandler<AuthEnv>;
}

export function createTrackingRoute({
	service = trackingService,
	authMiddleware = requireRole([
		"customer",
		"warehouse_staff",
		"cs_staff",
		"admin",
	]),
}: TrackingRouteOptions = {}) {
	return new Hono<AuthEnv>().get(
		"/orders/:id/tracking",
		authMiddleware,
		zodValidator("param", orderIdParamsSchema),
		async (c) => {
			const user = c.get("user");
			const { id } = c.req.valid("param");
			const result = await service.getOrderTracking(id, {
				id: user.id,
				role: (user.role as Role) || "customer",
			});
			return c.json(result, 200);
		},
	);
}

export const trackingRoute = createTrackingRoute();
