import { Hono, type MiddlewareHandler } from "hono";
import type { Role } from "@/lib/auth-access";
import { resolveCartVariantsQuerySchema } from "@/shared/schemas/cart";
import {
	adminCatalogFilterSchema,
	adminProductStatusUpdateSchema,
	catalogFilterSchema,
	productAdminUpdateSchema,
	productIdParamSchema,
	productInputSchema,
	productSlugParamSchema,
	skuAvailabilityQuerySchema,
} from "@/shared/schemas/catalog";
import { type AuthEnv, requireRole } from "../middleware/auth";
import { createCatalogSearchRateLimitMiddleware } from "../middleware/rate-limit";
import { zodValidator } from "../middleware/validate";
import { catalogService } from "../services/catalog.service";
import type { CatalogService } from "../types/catalog";

export interface CatalogRouteOptions {
	service?: CatalogService;
	merchandiserMiddleware?: MiddlewareHandler<AuthEnv>;
	productsRateLimitMiddleware?: MiddlewareHandler;
}

export function createCatalogRoute({
	service = catalogService,
	merchandiserMiddleware = requireRole(["merchandiser"]),
	productsRateLimitMiddleware = createCatalogSearchRateLimitMiddleware(),
}: CatalogRouteOptions = {}) {
	return new Hono<AuthEnv>()
		.get(
			"/products",
			productsRateLimitMiddleware,
			zodValidator("query", catalogFilterSchema),
			async (c) => {
				const filter = c.req.valid("query");
				const result = await service.listProducts(filter);
				return c.json(result, 200);
			},
		)
		.get("/products/facets", async (c) => {
			const facets = await service.getCatalogFacets();
			return c.json(facets, 200);
		})
		.get(
			"/products/variants",
			zodValidator("query", resolveCartVariantsQuerySchema),
			async (c) => {
				const { ids } = c.req.valid("query");
				const items = await service.resolveVariantsByIds(ids);
				return c.json({ items }, 200);
			},
		)
		.get(
			"/products/:slug",
			zodValidator("param", productSlugParamSchema),
			async (c) => {
				const { slug } = c.req.valid("param");
				const product = await service.getProductBySlug(slug);
				return c.json(product, 200);
			},
		)
		.get("/categories", async (c) => {
			const result = await service.listCategories();
			return c.json(result, 200);
		})
		.get("/collections", async (c) => {
			const result = await service.listCollections();
			return c.json(result, 200);
		})
		.get("/size-guides", async (c) => {
			const result = await service.listSizeGuides();
			return c.json(result, 200);
		})
		.get(
			"/admin/products",
			merchandiserMiddleware,
			zodValidator("query", adminCatalogFilterSchema),
			async (c) => {
				const filter = c.req.valid("query");
				const result = await service.listAdminProducts(filter);
				return c.json(result, 200);
			},
		)
		.get(
			"/admin/products/sku-availability",
			merchandiserMiddleware,
			zodValidator("query", skuAvailabilityQuerySchema),
			async (c) => {
				const { sku, excludeProductId } = c.req.valid("query");
				const result = await service.checkSkuAvailability(
					sku,
					excludeProductId,
				);
				return c.json(result, 200);
			},
		)
		.get(
			"/admin/products/:id",
			merchandiserMiddleware,
			zodValidator("param", productIdParamSchema),
			async (c) => {
				const { id } = c.req.valid("param");
				const product = await service.getAdminProductById(id);
				return c.json(product, 200);
			},
		)
		.post(
			"/admin/products",
			merchandiserMiddleware,
			zodValidator("json", productInputSchema),
			async (c) => {
				const user = c.get("user");
				const payload = c.req.valid("json");
				const created = await service.createAdminProduct(payload, {
					id: user.id,
					role: (user.role as Role) || "customer",
				});
				return c.json(created, 201);
			},
		)
		.patch(
			"/admin/products/:id",
			merchandiserMiddleware,
			zodValidator("param", productIdParamSchema),
			zodValidator("json", productAdminUpdateSchema),
			async (c) => {
				const user = c.get("user");
				const { id } = c.req.valid("param");
				const payload = c.req.valid("json");
				const updated = await service.updateAdminProduct(id, payload, {
					id: user.id,
					role: (user.role as Role) || "customer",
				});
				return c.json(updated, 200);
			},
		)
		.patch(
			"/admin/products/:id/status",
			merchandiserMiddleware,
			zodValidator("param", productIdParamSchema),
			zodValidator("json", adminProductStatusUpdateSchema),
			async (c) => {
				const { id } = c.req.valid("param");
				const { status } = c.req.valid("json");
				const updated = await service.updateAdminProductStatus(id, status);
				return c.json(updated, 200);
			},
		);
}

export const catalogRoute = createCatalogRoute();
