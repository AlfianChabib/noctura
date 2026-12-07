import { Hono, type MiddlewareHandler } from "hono";
import type { Role } from "@/lib/auth-access";
import { type AuthEnv, requireRole } from "@/server/middleware/auth";
import { zodValidator } from "@/server/middleware/validate";
import { anonymizationService } from "@/server/services/anonymization.service";
import type { AnonymizationService } from "@/server/types/anonymization";
import {
	dsrIdParamsSchema,
	executeAnonymizationInputSchema,
	maskExpiredOrdersInputSchema,
	updateAdminDsrStatusInputSchema,
	userIdParamsSchema,
} from "@/shared/schemas/privacy";

export interface AdminPrivacyRouteOptions {
	service?: AnonymizationService;
	dsrStaffAuthMiddleware?: MiddlewareHandler<AuthEnv>;
	adminAuthMiddleware?: MiddlewareHandler<AuthEnv>;
}

export function createAdminPrivacyRoute({
	service = anonymizationService,
	dsrStaffAuthMiddleware = requireRole(["cs_staff"]),
	adminAuthMiddleware = requireRole(["admin"]),
}: AdminPrivacyRouteOptions = {}) {
	return new Hono<AuthEnv>()
		.patch(
			"/admin/privacy/dsr/:id",
			dsrStaffAuthMiddleware,
			zodValidator("param", dsrIdParamsSchema),
			zodValidator("json", updateAdminDsrStatusInputSchema),
			async (c) => {
				const user = c.get("user");
				const { id } = c.req.valid("param");
				const payload = c.req.valid("json");
				const result = await service.updateDsrTicketStatus(id, payload, {
					id: user.id,
					role: (user.role as Role) || "cs_staff",
				});
				c.header("Cache-Control", "private, no-store");
				return c.json(result, 200);
			},
		)
		.post(
			"/admin/privacy/dsr/:id/anonymizations",
			adminAuthMiddleware,
			zodValidator("param", dsrIdParamsSchema),
			zodValidator("json", executeAnonymizationInputSchema),
			async (c) => {
				const user = c.get("user");
				const { id } = c.req.valid("param");
				const payload = c.req.valid("json");
				const result = await service.anonymizeByDsrRequest(id, {
					actorId: user.id,
					resolutionNotes: payload.resolutionNotes,
				});
				c.header("Cache-Control", "private, no-store");
				return c.json(result, 200);
			},
		)
		.post(
			"/admin/privacy/users/:userId/anonymize",
			adminAuthMiddleware,
			zodValidator("param", userIdParamsSchema),
			zodValidator("json", executeAnonymizationInputSchema),
			async (c) => {
				const user = c.get("user");
				const { userId } = c.req.valid("param");
				const payload = c.req.valid("json");
				const result = await service.anonymizeUserAccount(userId, {
					actorId: user.id,
					resolutionNotes: payload.resolutionNotes,
				});
				c.header("Cache-Control", "private, no-store");
				return c.json(result, 200);
			},
		)
		.post(
			"/admin/privacy/orders/mask-expired",
			adminAuthMiddleware,
			zodValidator("json", maskExpiredOrdersInputSchema),
			async (c) => {
				const payload = c.req.valid("json");
				const result = await service.sweepDeferredOrderMasking({
					dryRun: payload.dryRun,
				});
				c.header("Cache-Control", "private, no-store");
				return c.json(result, 200);
			},
		);
}

export const adminPrivacyRoute = createAdminPrivacyRoute();
