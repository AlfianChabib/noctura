import { and, asc, count, desc, eq, ilike, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { db } from "@/db";
import { users } from "@/db/schema/auth";
import { products, productVariants, stockMovements } from "@/db/schema/catalog";
import type {
	InventoryActor,
	InventoryServiceDeps,
} from "@/server/types/inventory";
import type {
	InventoryFilter,
	InventorySortOption,
	StockAdjustmentInput,
	StockMovementFilter,
} from "@/shared/schemas/inventory";
import {
	computeAvailableStock,
	LOW_STOCK_THRESHOLD,
} from "@/shared/utils/stock";
import { buildPaginationMeta, escapeLikePattern } from "../lib/query-utils";

function resolveInventoryOrderBy(
	sort: InventorySortOption,
	availableExpr: ReturnType<typeof sql<number>>,
) {
	switch (sort) {
		case "available_desc":
			return [desc(availableExpr), asc(productVariants.sku)];
		case "sku_asc":
			return [asc(productVariants.sku)];
		case "sku_desc":
			return [desc(productVariants.sku)];
		case "stock_asc":
			return [asc(productVariants.stockQuantity), asc(productVariants.sku)];
		case "stock_desc":
			return [desc(productVariants.stockQuantity), asc(productVariants.sku)];
		case "reserved_desc":
			return [desc(productVariants.reservedQuantity), asc(productVariants.sku)];
		case "weight_desc":
			return [desc(productVariants.weightGrams), asc(productVariants.sku)];
		case "updated_desc":
			return [desc(productVariants.updatedAt), asc(productVariants.sku)];
		default:
			return [asc(availableExpr), asc(productVariants.sku)];
	}
}

export function createInventoryService(deps: InventoryServiceDeps = {}) {
	const database = deps.db ?? db;

	return {
		async adjustStock(input: StockAdjustmentInput, actor: InventoryActor) {
			return database.transaction(async (tx) => {
				const [variant] = await tx
					.select()
					.from(productVariants)
					.where(eq(productVariants.id, input.variantId))
					.for("update");

				if (!variant) {
					throw new HTTPException(404, {
						message: "Varian SKU tidak ditemukan.",
					});
				}

				const nextStockQuantity = variant.stockQuantity + input.quantityDelta;

				if (nextStockQuantity < 0) {
					throw new HTTPException(409, {
						message: `Penyesuaian stok ditolak: stok fisik (${variant.stockQuantity}) tidak mencukupi untuk pengurangan ${Math.abs(input.quantityDelta)}.`,
					});
				}

				if (nextStockQuantity < variant.reservedQuantity) {
					throw new HTTPException(409, {
						message: `Penyesuaian stok ditolak: stok fisik baru (${nextStockQuantity}) lebih kecil dari stok tereservasi (${variant.reservedQuantity}).`,
					});
				}

				const [updatedVariant] = await tx
					.update(productVariants)
					.set({
						stockQuantity: nextStockQuantity,
						updatedAt: new Date(),
					})
					.where(eq(productVariants.id, variant.id))
					.returning();

				const [createdMovement] = await tx
					.insert(stockMovements)
					.values({
						variantId: variant.id,
						movementType: input.movementType,
						quantityDelta: input.quantityDelta,
						referenceType: input.referenceType,
						referenceId: input.referenceId ?? null,
						actorId: actor.id,
						notes: input.notes,
					})
					.returning();

				return {
					variant: {
						...updatedVariant,
						availableQuantity:
							updatedVariant.stockQuantity - updatedVariant.reservedQuantity,
						createdAt: updatedVariant.createdAt.toISOString(),
						updatedAt: updatedVariant.updatedAt.toISOString(),
					},
					movement: {
						...createdMovement,
						createdAt: createdMovement.createdAt.toISOString(),
					},
				};
			});
		},

		async listInventory(filter: InventoryFilter) {
			const availableExpr = sql<number>`(${productVariants.stockQuantity} - ${productVariants.reservedQuantity})`;
			const conditions = [];

			if (filter.search) {
				const pattern = `%${escapeLikePattern(filter.search)}%`;
				const searchPredicate = or(
					ilike(productVariants.sku, pattern),
					ilike(productVariants.colorName, pattern),
					ilike(products.name, pattern),
					ilike(products.parentSku, pattern),
				);
				if (searchPredicate) {
					conditions.push(searchPredicate);
				}
			}

			if (filter.stockStatus === "out_of_stock") {
				conditions.push(sql`${availableExpr} <= 0`);
			} else if (filter.stockStatus === "low_stock") {
				conditions.push(
					sql`${availableExpr} > 0 AND ${availableExpr} < ${LOW_STOCK_THRESHOLD}`,
				);
			} else if (filter.stockStatus === "in_stock") {
				conditions.push(sql`${availableExpr} >= ${LOW_STOCK_THRESHOLD}`);
			}

			const whereClause =
				conditions.length > 0 ? and(...conditions) : undefined;
			const offset = (filter.page - 1) * filter.limit;

			const [countRows, summaryRows, rows] = await Promise.all([
				database
					.select({ total: count() })
					.from(productVariants)
					.innerJoin(products, eq(products.id, productVariants.productId))
					.where(whereClause),
				database
					.select({
						totalVariants: count(),
						outOfStockCount: sql<number>`COALESCE(SUM(CASE WHEN ${availableExpr} <= 0 THEN 1 ELSE 0 END), 0)`,
						lowStockCount: sql<number>`COALESCE(SUM(CASE WHEN ${availableExpr} > 0 AND ${availableExpr} < ${LOW_STOCK_THRESHOLD} THEN 1 ELSE 0 END), 0)`,
						inStockCount: sql<number>`COALESCE(SUM(CASE WHEN ${availableExpr} >= ${LOW_STOCK_THRESHOLD} THEN 1 ELSE 0 END), 0)`,
						totalPhysicalUnits: sql<number>`COALESCE(SUM(${productVariants.stockQuantity}), 0)`,
						totalReservedUnits: sql<number>`COALESCE(SUM(${productVariants.reservedQuantity}), 0)`,
						totalAvailableUnits: sql<number>`COALESCE(SUM(GREATEST(0, ${availableExpr})), 0)`,
					})
					.from(productVariants),
				database
					.select({
						id: productVariants.id,
						productId: productVariants.productId,
						productName: products.name,
						productSlug: products.slug,
						productStatus: products.status,
						sku: productVariants.sku,
						colorName: productVariants.colorName,
						colorHex: productVariants.colorHex,
						sizeLabel: productVariants.sizeLabel,
						priceIdr: productVariants.priceIdr,
						stockQuantity: productVariants.stockQuantity,
						reservedQuantity: productVariants.reservedQuantity,
						weightGrams: productVariants.weightGrams,
						isActive: productVariants.isActive,
						updatedAt: productVariants.updatedAt,
					})
					.from(productVariants)
					.innerJoin(products, eq(products.id, productVariants.productId))
					.where(whereClause)
					.orderBy(...resolveInventoryOrderBy(filter.sort, availableExpr))
					.limit(filter.limit)
					.offset(offset),
			]);

			const total = Number(countRows[0]?.total ?? 0);
			const summaryRow = summaryRows[0];

			return {
				items: rows.map((row) => ({
					...row,
					availableQuantity: computeAvailableStock(
						row.stockQuantity,
						row.reservedQuantity,
					),
					updatedAt: row.updatedAt.toISOString(),
				})),
				pagination: buildPaginationMeta(filter.page, filter.limit, total),
				summary: {
					totalVariants: Number(summaryRow?.totalVariants ?? 0),
					outOfStockCount: Number(summaryRow?.outOfStockCount ?? 0),
					lowStockCount: Number(summaryRow?.lowStockCount ?? 0),
					inStockCount: Number(summaryRow?.inStockCount ?? 0),
					totalPhysicalUnits: Number(summaryRow?.totalPhysicalUnits ?? 0),
					totalReservedUnits: Number(summaryRow?.totalReservedUnits ?? 0),
					totalAvailableUnits: Number(summaryRow?.totalAvailableUnits ?? 0),
				},
			};
		},

		async listStockMovements(filter: StockMovementFilter) {
			const conditions = [];

			if (filter.variantId) {
				conditions.push(eq(stockMovements.variantId, filter.variantId));
			}

			if (filter.movementType) {
				conditions.push(eq(stockMovements.movementType, filter.movementType));
			}

			const whereClause =
				conditions.length > 0 ? and(...conditions) : undefined;
			const offset = (filter.page - 1) * filter.limit;

			const [countRows, rows] = await Promise.all([
				database
					.select({ total: count() })
					.from(stockMovements)
					.where(whereClause),
				database
					.select({
						id: stockMovements.id,
						variantId: stockMovements.variantId,
						productName: products.name,
						sku: productVariants.sku,
						colorName: productVariants.colorName,
						sizeLabel: productVariants.sizeLabel,
						movementType: stockMovements.movementType,
						quantityDelta: stockMovements.quantityDelta,
						referenceType: stockMovements.referenceType,
						referenceId: stockMovements.referenceId,
						actorId: stockMovements.actorId,
						actorName: users.name,
						actorEmail: users.email,
						notes: stockMovements.notes,
						createdAt: stockMovements.createdAt,
					})
					.from(stockMovements)
					.innerJoin(
						productVariants,
						eq(productVariants.id, stockMovements.variantId),
					)
					.innerJoin(products, eq(products.id, productVariants.productId))
					.leftJoin(users, eq(users.id, stockMovements.actorId))
					.where(whereClause)
					.orderBy(desc(stockMovements.createdAt), desc(stockMovements.id))
					.limit(filter.limit)
					.offset(offset),
			]);

			const total = Number(countRows[0]?.total ?? 0);

			return {
				items: rows.map((row) => ({
					...row,
					createdAt: row.createdAt.toISOString(),
				})),
				pagination: buildPaginationMeta(filter.page, filter.limit, total),
			};
		},
	};
}

export const inventoryService = createInventoryService();
export type InventoryService = ReturnType<typeof createInventoryService>;
