import { Hono, type MiddlewareHandler } from "hono";
import { type AuthEnv, requireRole } from "@/server/middleware/auth";
import { zodValidator } from "@/server/middleware/validate";
import { userAdminService } from "@/server/services/user-admin.service";
import type { UserAdminService } from "@/server/types/user-admin";
import { adminUsersListQuerySchema } from "@/shared/schemas/admin-users";

export interface AdminUsersRouteOptions {
	service?: UserAdminService;
	adminAuthMiddleware?: MiddlewareHandler<AuthEnv>;
}

export function createAdminUsersRoute({
	service = userAdminService,
	adminAuthMiddleware = requireRole(["admin"]),
}: AdminUsersRouteOptions = {}) {
	return new Hono<AuthEnv>()
		.get(
			"/",
			adminAuthMiddleware,
			zodValidator("query", adminUsersListQuerySchema),
			async (c) => {
				const query = c.req.valid("query");
				const result = await service.listAdminUsers(query);
				c.header("Cache-Control", "private, no-store");
				return c.json(result, 200);
			},
		)
		.get("/audit", adminAuthMiddleware, async (c) => {
			const result = await service.listSecurityAuditTrail(30);
			c.header("Cache-Control", "private, no-store");
			return c.json(result, 200);
		});
}

export const adminUsersRoute = createAdminUsersRoute();
