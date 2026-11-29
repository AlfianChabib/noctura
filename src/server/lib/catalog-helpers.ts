import {
	and,
	asc,
	desc,
	eq,
	exists,
	gte,
	ilike,
	inArray,
	lte,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type { Database } from "@/db";
import {
	categories,
	collections,
	productCollections,
	productMedia,
	products,
	productVariants,
	sizeGuides,
} from "@/db/schema/catalog";
import { orderItems, orders } from "@/db/schema/orders";
import type { DatabaseTransaction } from "@/server/types/common";
import type {
	AdminProductSortOption,
	CatalogFilter,
	CatalogSortOption,
} from "@/shared/schemas/catalog";
import type {
	EnrichedVariantRow,
	MediaAggregationRow,
} from "@/shared/types/catalog";
import { computeAvailableStock } from "@/shared/utils/stock";
import { getPgErrorDetails } from "./pg-errors";
import { escapeLikePattern } from "./query-utils";

const UUID_REGEX =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const minVariantPriceSql = sql<number>`COALESCE(
	(
		SELECT MIN(${productVariants.priceIdr})
		FROM ${productVariants}
		WHERE ${productVariants.productId} = ${products.id}
		AND ${productVariants.isActive} = true
	),
	${products.basePriceIdr}
)`;

export function mapProductWriteError(err: unknown): never {
	if (err instanceof HTTPException) {
		throw err;
	}
	const { code, constraint } = getPgErrorDetails(err);
	if (code === "23505") {
		const uniqueMessages: Record<string, string> = {
			products_slug_uq: "Slug produk sudah digunakan oleh produk lain.",
			products_parent_sku_uq: "Parent SKU sudah terdaftar di katalog.",
			product_variants_sku_uq:
				"Salah satu SKU varian sudah terdaftar di katalog.",
		};
		throw new HTTPException(409, {
			message:
				(constraint && uniqueMessages[constraint]) ||
				"Data produk atau varian duplikat terdeteksi.",
		});
	}
	throw err;
}

export async function resolveCategoryIds(
	database: Database,
	categorySlugOrId: string,
	activeOnly = true,
): Promise<string[] | null> {
	const matchFilter = UUID_REGEX.test(categorySlugOrId)
		? eq(categories.id, categorySlugOrId)
		: eq(categories.slug, categorySlugOrId);

	const [matched] = await database
		.select({ id: categories.id })
		.from(categories)
		.where(
			activeOnly
				? and(matchFilter, eq(categories.isActive, true))
				: matchFilter,
		)
		.limit(1);

	if (!matched) {
		return null;
	}

	const childRows = await database
		.select({ id: categories.id })
		.from(categories)
		.where(
			activeOnly
				? and(
						eq(categories.parentId, matched.id),
						eq(categories.isActive, true),
					)
				: eq(categories.parentId, matched.id),
		);

	return [matched.id, ...childRows.map((c) => c.id)];
}

export function buildProductSearchPredicate(
	database: Database,
	search: string,
	activeVariantsOnly = true,
): SQL | undefined {
	const pattern = `%${escapeLikePattern(search)}%`;
	const variantConditions: SQL[] = [
		eq(productVariants.productId, products.id),
		ilike(productVariants.sku, pattern),
	];
	if (activeVariantsOnly) {
		variantConditions.push(eq(productVariants.isActive, true));
	}

	return or(
		ilike(products.name, pattern),
		ilike(products.brand, pattern),
		ilike(products.parentSku, pattern),
		ilike(products.description, pattern),
		exists(
			database
				.select({ one: sql`1` })
				.from(productVariants)
				.where(and(...variantConditions)),
		),
	);
}

export function buildProductWhereClause(
	database: Database,
	filter: CatalogFilter,
	categoryIds?: string[],
): SQL | undefined {
	const conditions: SQL[] = [eq(products.status, "published")];

	if (categoryIds) {
		conditions.push(inArray(products.categoryId, categoryIds));
	}

	if (filter.collection) {
		conditions.push(
			exists(
				database
					.select({ one: sql`1` })
					.from(productCollections)
					.innerJoin(
						collections,
						eq(collections.id, productCollections.collectionId),
					)
					.where(
						and(
							eq(productCollections.productId, products.id),
							eq(collections.slug, filter.collection),
							eq(collections.isActive, true),
						),
					),
			),
		);
	}

	if (filter.genderAudience) {
		conditions.push(eq(products.genderAudience, filter.genderAudience));
	}

	if (filter.search) {
		const searchPredicate = buildProductSearchPredicate(
			database,
			filter.search,
			true,
		);
		if (searchPredicate) {
			conditions.push(searchPredicate);
		}
	}

	const variantConditions: SQL[] = [
		eq(productVariants.productId, products.id),
		eq(productVariants.isActive, true),
	];

	if (filter.size && filter.size.length > 0) {
		variantConditions.push(
			inArray(
				sql`lower(${productVariants.sizeLabel})`,
				filter.size.map((s) => s.toLowerCase()),
			),
		);
	}

	if (filter.color && filter.color.length > 0) {
		variantConditions.push(
			inArray(
				sql`lower(${productVariants.colorName})`,
				filter.color.map((c) => c.toLowerCase()),
			),
		);
	}

	if (filter.minPrice !== undefined) {
		variantConditions.push(gte(productVariants.priceIdr, filter.minPrice));
	}

	if (filter.maxPrice !== undefined) {
		variantConditions.push(lte(productVariants.priceIdr, filter.maxPrice));
	}

	if (filter.inStock === true) {
		variantConditions.push(
			sql`(${productVariants.stockQuantity} - ${productVariants.reservedQuantity}) > 0`,
		);
	}

	// Enforce unified variant predicate so combined variant filters match the same SKU
	if (variantConditions.length > 2) {
		conditions.push(
			exists(
				database
					.select({ one: sql`1` })
					.from(productVariants)
					.where(and(...variantConditions)),
			),
		);
	}

	return and(...conditions);
}

export function resolveProductOrderBy(sort: CatalogSortOption): SQL[] {
	const popularityScoreSql = sql<number>`COALESCE(
		(
			SELECT SUM(${orderItems.quantity})
			FROM ${orderItems}
			INNER JOIN ${orders} ON ${orders.id} = ${orderItems.orderId}
			INNER JOIN ${productVariants} ON ${productVariants.id} = ${orderItems.variantId}
			WHERE ${productVariants.productId} = ${products.id}
			AND ${orders.orderStatus} NOT IN ('cancelled', 'returned')
		),
		0
	)`;

	const publishedRecencySql = sql`COALESCE(${products.publishedAt}, ${products.createdAt})`;

	const sortMap: Record<CatalogSortOption, SQL[]> = {
		newest: [desc(publishedRecencySql), desc(products.id)],
		price_asc: [asc(minVariantPriceSql), asc(products.id)],
		price_desc: [desc(minVariantPriceSql), desc(products.id)],
		popularity: [
			desc(popularityScoreSql),
			desc(publishedRecencySql),
			desc(products.id),
		],
	};

	return sortMap[sort];
}

export function resolveAdminProductOrderBy(
	sort: AdminProductSortOption,
): SQL[] {
	const totalStockSql = sql<number>`COALESCE(
		(
			SELECT SUM(GREATEST(0, ${productVariants.stockQuantity} - ${productVariants.reservedQuantity}))
			FROM ${productVariants}
			WHERE ${productVariants.productId} = ${products.id}
			AND ${productVariants.isActive} = true
		),
		0
	)`;

	const sortMap: Record<AdminProductSortOption, SQL[]> = {
		updated_desc: [desc(products.updatedAt), desc(products.id)],
		newest: [desc(products.createdAt), desc(products.id)],
		price_asc: [asc(minVariantPriceSql), asc(products.id)],
		price_desc: [desc(minVariantPriceSql), desc(products.id)],
		stock_asc: [asc(totalStockSql), asc(products.id)],
		stock_desc: [desc(totalStockSql), desc(products.id)],
	};

	return sortMap[sort];
}

export async function fetchProductEnrichment(
	database: Database,
	productIds: string[],
) {
	const [variantRows, mediaRows] = await Promise.all([
		database
			.select({
				id: productVariants.id,
				sku: productVariants.sku,
				productId: productVariants.productId,
				colorName: productVariants.colorName,
				colorHex: productVariants.colorHex,
				sizeLabel: productVariants.sizeLabel,
				sizeSortOrder: productVariants.sizeSortOrder,
				priceIdr: productVariants.priceIdr,
				compareAtPriceIdr: productVariants.compareAtPriceIdr,
				stockQuantity: productVariants.stockQuantity,
				reservedQuantity: productVariants.reservedQuantity,
			})
			.from(productVariants)
			.where(
				and(
					inArray(productVariants.productId, productIds),
					eq(productVariants.isActive, true),
				),
			)
			.orderBy(
				asc(productVariants.sizeSortOrder),
				asc(productVariants.colorName),
			),
		database
			.select({
				id: productMedia.id,
				productId: productMedia.productId,
				colorName: productMedia.colorName,
				url: productMedia.url,
				altText: productMedia.altText,
				mediaType: productMedia.mediaType,
				isPrimary: productMedia.isPrimary,
				sortOrder: productMedia.sortOrder,
			})
			.from(productMedia)
			.where(inArray(productMedia.productId, productIds))
			.orderBy(desc(productMedia.isPrimary), asc(productMedia.sortOrder)),
	]);

	const variantsByProduct = new Map<string, EnrichedVariantRow[]>();
	for (const variant of variantRows) {
		const bucket = variantsByProduct.get(variant.productId);
		if (bucket) {
			bucket.push(variant);
		} else {
			variantsByProduct.set(variant.productId, [variant]);
		}
	}

	const mediaByProduct = new Map<string, MediaAggregationRow[]>();
	for (const media of mediaRows) {
		const bucket = mediaByProduct.get(media.productId);
		if (bucket) {
			bucket.push(media);
		} else {
			mediaByProduct.set(media.productId, [media]);
		}
	}

	return { variantsByProduct, mediaByProduct };
}

export async function validateProductRelations(
	tx: DatabaseTransaction,
	categoryId: string,
	sizeGuideId: string | null | undefined,
	collectionIds: readonly string[],
) {
	const [category] = await tx
		.select({ id: categories.id })
		.from(categories)
		.where(eq(categories.id, categoryId))
		.limit(1);

	if (!category) {
		throw new HTTPException(400, {
			message: "Kategori produk tidak ditemukan.",
		});
	}

	if (sizeGuideId) {
		const [sizeGuide] = await tx
			.select({ id: sizeGuides.id })
			.from(sizeGuides)
			.where(eq(sizeGuides.id, sizeGuideId))
			.limit(1);

		if (!sizeGuide) {
			throw new HTTPException(400, {
				message: "Panduan ukuran tidak ditemukan.",
			});
		}
	}

	if (collectionIds.length > 0) {
		const foundCollections = await tx
			.select({ id: collections.id })
			.from(collections)
			.where(inArray(collections.id, [...collectionIds]));

		if (foundCollections.length !== collectionIds.length) {
			throw new HTTPException(400, {
				message: "Satu atau lebih koleksi tidak ditemukan.",
			});
		}
	}
}

export function serializeProductVariant<
	T extends {
		stockQuantity: number;
		reservedQuantity: number;
		createdAt: Date;
		updatedAt: Date;
	},
>(variant: T) {
	return {
		...variant,
		availableQuantity: computeAvailableStock(
			variant.stockQuantity,
			variant.reservedQuantity,
		),
		createdAt: variant.createdAt.toISOString(),
		updatedAt: variant.updatedAt.toISOString(),
	};
}

export function serializeProductMedia<T extends { createdAt: Date }>(media: T) {
	return {
		...media,
		createdAt: media.createdAt.toISOString(),
	};
}
