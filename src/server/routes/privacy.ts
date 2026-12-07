import { Hono, type MiddlewareHandler } from "hono";
import { extractRequestAuditMetadata } from "@/server/lib/privacy-helpers";
import {
	type AuthEnv,
	requireAuth,
	requireRole,
} from "@/server/middleware/auth";
import { zodValidator } from "@/server/middleware/validate";
import { privacyService } from "@/server/services/privacy.service";
import type { PrivacyService } from "@/server/types/privacy";
import {
	adminDsrQueueQuerySchema,
	createDsrRequestSchema,
	dsrIdParamsSchema,
	portabilityExportInputSchema,
	recordConsentsInputSchema,
} from "@/shared/schemas/privacy";

export interface PrivacyRouteOptions {
	service?: PrivacyService;
	authMiddleware?: MiddlewareHandler<AuthEnv>;
	dsrReadAuthMiddleware?: MiddlewareHandler<AuthEnv>;
	adminAuthMiddleware?: MiddlewareHandler<AuthEnv>;
}

export function createPrivacyRoute({
	service = privacyService,
	authMiddleware = requireAuth,
	dsrReadAuthMiddleware = requireRole(["cs_staff"]),
	adminAuthMiddleware = requireRole(["admin"]),
}: PrivacyRouteOptions = {}) {
	return new Hono<AuthEnv>()
		.get("/privacy", authMiddleware, async (c) => {
			const user = c.get("user");
			const overview = await service.getCustomerPrivacyOverview(user.id);
			c.header("Cache-Control", "private, no-store");
			return c.json(overview, 200);
		})
		.post(
			"/privacy/consents",
			authMiddleware,
			zodValidator("json", recordConsentsInputSchema),
			async (c) => {
				const user = c.get("user");
				const payload = c.req.valid("json");
				const auditMeta = extractRequestAuditMetadata(c.req.raw.headers);
				const result = await service.recordConsents(
					user.id,
					payload,
					auditMeta,
				);
				return c.json(result, 201);
			},
		)
		.post(
			"/privacy/requests",
			authMiddleware,
			zodValidator("json", createDsrRequestSchema),
			async (c) => {
				const user = c.get("user");
				const payload = c.req.valid("json");
				const auditMeta = extractRequestAuditMetadata(c.req.raw.headers);
				const result = await service.submitDsrRequest(
					user.id,
					payload,
					auditMeta,
				);
				return c.json(result, 201);
			},
		)
		.post(
			"/privacy/exports",
			authMiddleware,
			zodValidator("json", portabilityExportInputSchema),
			async (c) => {
				const user = c.get("user");
				const payload = c.req.valid("json");
				const result = await service.exportCustomerDataPortability(
					user.id,
					payload,
				);
				c.header("Cache-Control", "private, no-store");
				return c.json(result, 200);
			},
		)
		.get(
			"/admin/privacy/dsr",
			dsrReadAuthMiddleware,
			zodValidator("query", adminDsrQueueQuerySchema),
			async (c) => {
				const query = c.req.valid("query");
				const result = await service.listAdminDsrQueue(query);
				c.header("Cache-Control", "private, no-store");
				return c.json(result, 200);
			},
		)
		.post(
			"/admin/privacy/dsr/:id/export",
			dsrReadAuthMiddleware,
			zodValidator("param", dsrIdParamsSchema),
			zodValidator("json", portabilityExportInputSchema),
			async (c) => {
				const { id } = c.req.valid("param");
				const payload = c.req.valid("json");
				const result = await service.exportAdminDsrData(id, payload);
				c.header("Cache-Control", "private, no-store");
				return c.json(result, 200);
			},
		)
		.post(
			"/admin/privacy/dsr/check-escalations",
			adminAuthMiddleware,
			async (c) => {
				const dryRunParam = c.req.query("dryRun");
				const dryRun = dryRunParam === "true" || dryRunParam === "1";
				const result = await service.runSlaEscalationCheck({ dryRun });
				return c.json(result, 200);
			},
		);
}

export const privacyRoute = createPrivacyRoute();
