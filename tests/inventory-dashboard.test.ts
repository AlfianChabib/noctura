import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { inArray } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { db } from "@/db";
import { users } from "@/db/schema/auth";
import {
	categories,
	products,
	productVariants,
	stockMovements,
} from "@/db/schema/catalog";
import type { Role } from "@/lib/auth-access";
import {
	toAdminInventoryFilter,
	validateAdminInventorySearch,
} from "@/lib/params/admin-inventory";
import type { AuthEnv } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createCatalogRoute } from "@/server/routes/catalog";
import { createInventoryRoute } from "@/server/routes/inventory";
import {
	inventoryFilterSchema,
	stockAdjustmentSchema,
} from "@/shared/schemas/inventory";
import {
	computeAvailableStock,
	getStockAvailabilityStatus,
	LOW_STOCK_THRESHOLD,
} from "@/shared/utils/stock";

test("TASK-601: Shared stock availability helpers classify 0, <5, and >=5 accurately", () => {
	assert.equal(LOW_STOCK_THRESHOLD, 5);
	assert.equal(computeAvailableStock(10, 3), 7);
	assert.equal(computeAvailableStock(2, 5), 0);

	assert.equal(getStockAvailabilityStatus(0), "out_of_stock");
	assert.equal(getStockAvailabilityStatus(-2), "out_of_stock");
	assert.equal(getStockAvailabilityStatus(1), "low_stock");
	assert.equal(getStockAvailabilityStatus(4), "low_stock");
	assert.equal(getStockAvailabilityStatus(5), "in_stock");
	assert.equal(getStockAvailabilityStatus(24), "in_stock");
});

test("TASK-601: Admin inventory URL search params validate and normalize safely", async () => {
	const parsedResult = await validateAdminInventorySearch["~standard"].validate(
		{
			search: "  NOC-LINEN  ",
			stockStatus: "low_stock",
			sort: "sku_desc",
			page: "2",
			limit: "500",
		},
	);
	assert.equal("value" in parsedResult, true);
	if (!("value" in parsedResult)) {
		return;
	}
	const filter = toAdminInventoryFilter(parsedResult.value);

	assert.equal(filter.search, "NOC-LINEN");
	assert.equal(filter.stockStatus, "low_stock");
	assert.equal(filter.sort, "sku_desc");
	assert.equal(filter.page, 2);
	assert.equal(filter.limit, 100);

	const fallback = toAdminInventoryFilter({
		search: "   ",
		page: -3,
		limit: 0,
	});
	assert.equal(fallback.search, undefined);
	assert.equal(fallback.stockStatus, "all");
	assert.equal(fallback.sort, "available_asc");
	assert.equal(fallback.page, 1);
	assert.equal(fallback.limit, 25);
});

test("TASK-601: Inventory filter and stock adjustment Zod schemas enforce boundaries", () => {
	const validFilter = inventoryFilterSchema.safeParse({
		search: "trench",
		stockStatus: "out_of_stock",
		sort: "weight_desc",
		page: "1",
		limit: "25",
	});
	assert.equal(validFilter.success, true);

	const invalidSort = inventoryFilterSchema.safeParse({
		sort: "invalid_sort_key",
	});
	assert.equal(invalidSort.success, false);

	const variantId = "11111111-1111-4111-8111-111111111111";

	assert.equal(
		stockAdjustmentSchema.safeParse({
			variantId,
			movementType: "restock",
			quantityDelta: -2,
			notes: "Restock negatif ditolak",
		}).success,
		false,
	);

	assert.equal(
		stockAdjustmentSchema.safeParse({
			variantId,
			movementType: "return_restock",
			quantityDelta: 0,
			notes: "Delta nol ditolak",
		}).success,
		false,
	);

	assert.equal(
		stockAdjustmentSchema.safeParse({
			variantId,
			movementType: "manual_adjust",
			quantityDelta: -4,
			notes: "Koreksi opname fisik",
		}).success,
		true,
	);
});

test("TASK-601: Inventory API supports sorting, warehouse summary counts, and movement productName audit", async () => {
	const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

	const createdProductIds: string[] = [];
	const createdVariantIds: string[] = [];
	const createdCategoryIds: string[] = [];
	const createdUserIds: string[] = [];

	let currentActor: { id: string; role: Role } = {
		id: "",
		role: "warehouse_staff",
	};

	const injectActorMiddleware: MiddlewareHandler<AuthEnv> = async (c, next) => {
		c.set("user", {
			id: currentActor.id,
			role: currentActor.role,
			banned: false,
		} as AuthEnv["Variables"]["user"]);
		await next();
	};

	const testApp = new Hono()
		.basePath("/api")
		.onError(errorHandler)
		.use("*", injectActorMiddleware)
		.route("/", createCatalogRoute())
		.route("/admin/inventory", createInventoryRoute());

	try {
		const [staffUser] = await db
			.insert(users)
			.values({
				name: "Warehouse Auditor",
				email: `auditor-${suffix}@noctura.test`,
				role: "warehouse_staff",
			})
			.returning({ id: users.id });
		createdUserIds.push(staffUser.id);
		currentActor = { id: staffUser.id, role: "warehouse_staff" };

		const [cat] = await db
			.insert(categories)
			.values({
				name: `Knitwear ${suffix}`,
				slug: `knitwear-${suffix}`,
				sortOrder: 1,
				isActive: true,
			})
			.returning({ id: categories.id });
		createdCategoryIds.push(cat.id);

		const [product] = await db
			.insert(products)
			.values({
				categoryId: cat.id,
				parentSku: `NOC-KNIT-${suffix}`,
				name: `Merino Crewneck ${suffix}`,
				slug: `merino-crewneck-${suffix}`,
				brand: "Noctura",
				description: "Fine merino wool knit.",
				genderAudience: "unisex",
				basePriceIdr: 1_250_000,
				status: "published",
			})
			.returning({ id: products.id });
		createdProductIds.push(product.id);

		const insertedVariants = await db
			.insert(productVariants)
			.values([
				{
					productId: product.id,
					sku: `NOC-KNIT-BLK-S-${suffix}`,
					colorName: "Obsidian",
					colorHex: "#141414",
					sizeLabel: "S",
					sizeSortOrder: 1,
					priceIdr: 1_250_000,
					stockQuantity: 0,
					reservedQuantity: 0,
					weightGrams: 400,
					lengthCm: 30,
					widthCm: 24,
					heightCm: 5,
					isActive: true,
				},
				{
					productId: product.id,
					sku: `NOC-KNIT-OAT-M-${suffix}`,
					colorName: "Oatmeal",
					colorHex: "#D8CFC2",
					sizeLabel: "M",
					sizeSortOrder: 2,
					priceIdr: 1_250_000,
					stockQuantity: 3,
					reservedQuantity: 0,
					weightGrams: 420,
					lengthCm: 30,
					widthCm: 24,
					heightCm: 5,
					isActive: true,
				},
			])
			.returning({ id: productVariants.id, sku: productVariants.sku });
		for (const v of insertedVariants) {
			createdVariantIds.push(v.id);
		}

		const smallVariant = insertedVariants.find((v) => v.sku.includes("BLK-S"));
		assert.ok(smallVariant);

		// Sort by SKU desc
		const listRes = await testApp.request(
			`/api/admin/inventory?search=${encodeURIComponent(suffix)}&sort=sku_desc`,
		);
		assert.equal(listRes.status, 200);
		const listJson = (await listRes.json()) as {
			items: Array<{ sku: string; availableQuantity: number }>;
			summary: {
				totalVariants: number;
				outOfStockCount: number;
				lowStockCount: number;
				inStockCount: number;
			};
		};
		assert.equal(listJson.items.length, 2);
		assert.equal(listJson.items[0].sku, `NOC-KNIT-OAT-M-${suffix}`);
		assert.equal(listJson.items[1].sku, `NOC-KNIT-BLK-S-${suffix}`);
		assert.ok(listJson.summary.totalVariants >= 2);
		assert.ok(listJson.summary.outOfStockCount >= 1);
		assert.ok(listJson.summary.lowStockCount >= 1);

		// Restock BLK-S +6 via PATCH /api/admin/inventory/adjust
		const restockRes = await testApp.request("/api/admin/inventory/adjust", {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				variantId: smallVariant.id,
				movementType: "restock",
				quantityDelta: 6,
				notes: "Penerimaan batch garmen baru",
			}),
		});
		assert.equal(restockRes.status, 200);

		const movementsRes = await testApp.request(
			`/api/admin/inventory/movements?variantId=${smallVariant.id}`,
		);
		assert.equal(movementsRes.status, 200);
		const movementsJson = (await movementsRes.json()) as {
			items: Array<{
				productName: string;
				movementType: string;
				quantityDelta: number;
				actorName: string | null;
			}>;
		};
		assert.equal(movementsJson.items.length, 1);
		assert.equal(
			movementsJson.items[0].productName,
			`Merino Crewneck ${suffix}`,
		);
		assert.equal(movementsJson.items[0].movementType, "restock");
		assert.equal(movementsJson.items[0].quantityDelta, 6);
		assert.equal(movementsJson.items[0].actorName, "Warehouse Auditor");
	} finally {
		if (createdVariantIds.length > 0) {
			await db
				.delete(stockMovements)
				.where(inArray(stockMovements.variantId, createdVariantIds));
		}
		if (createdProductIds.length > 0) {
			await db.delete(products).where(inArray(products.id, createdProductIds));
		}
		if (createdCategoryIds.length > 0) {
			await db
				.delete(categories)
				.where(inArray(categories.id, createdCategoryIds));
		}
		if (createdUserIds.length > 0) {
			await db.delete(users).where(inArray(users.id, createdUserIds));
		}
	}
});
