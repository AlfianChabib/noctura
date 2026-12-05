import { Hono, type MiddlewareHandler } from "hono";
import type { Role } from "@/lib/auth-access";
import {
	inventoryFilterSchema,
	releaseExpiredStockSchema,
	stockAdjustmentSchema,
	stockMovementFilterSchema,
} from "@/shared/schemas/inventory";
import { type AuthEnv, requireRole } from "../middleware/auth";
import { zodValidator } from "../middleware/validate";
import { inventoryService } from "../services/inventory.service";
import type { InventoryService } from "../types/inventory";
import type { StockCleanerWorker } from "../types/stock-cleaner";
import { stockCleanerWorker } from "../workers/stock-cleaner.worker";

export interface InventoryRouteOptions {
	service?: InventoryService;
	cleanerWorker?: StockCleanerWorker;
	readMiddleware?: MiddlewareHandler<AuthEnv>;
	adjustMiddleware?: MiddlewareHandler<AuthEnv>;
}

export function createInventoryRoute({
	service = inventoryService,
	cleanerWorker = stockCleanerWorker,
	readMiddleware = requireRole(["warehouse_staff", "merchandiser", "cs_staff"]),
	adjustMiddleware = requireRole(["warehouse_staff"]),
}: InventoryRouteOptions = {}) {
	return new Hono<AuthEnv>()
		.get(
			"/",
			readMiddleware,
			zodValidator("query", inventoryFilterSchema),
			async (c) => {
				const filter = c.req.valid("query");
				const result = await service.listInventory(filter);
				return c.json(result, 200);
			},
		)
		.get(
			"/movements",
			readMiddleware,
			zodValidator("query", stockMovementFilterSchema),
			async (c) => {
				const filter = c.req.valid("query");
				const result = await service.listStockMovements(filter);
				return c.json(result, 200);
			},
		)
		.patch(
			"/adjust",
			adjustMiddleware,
			zodValidator("json", stockAdjustmentSchema),
			async (c) => {
				const user = c.get("user");
				const payload = c.req.valid("json");
				const result = await service.adjustStock(payload, {
					id: user.id,
					role: (user.role as Role) || "customer",
				});
				return c.json(result, 200);
			},
		)
		.post(
			"/release-expired",
			adjustMiddleware,
			zodValidator("json", releaseExpiredStockSchema),
			async (c) => {
				const payload = c.req.valid("json");
				const result = await cleanerWorker.run(payload);
				return c.json(result, 200);
			},
		);
}

export const inventoryRoute = createInventoryRoute();
