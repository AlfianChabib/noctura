import {
	and,
	asc,
	count,
	desc,
	eq,
	inArray,
	ne,
	type SQL,
	sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { db } from "@/db";
import {
	categories,
	collections,
	productCollections,
	productMedia,
	products,
	productVariants,
	sizeGuides,
	stockMovements,
} from "@/db/schema/catalog";
import type { CatalogActor, CatalogServiceDeps } from "@/server/types/catalog";
import type {
	AdminCatalogFilter,
	CatalogFilter,
	ProductAdminUpdateInput,
	ProductInput,
	ProductStatus,
} from "@/shared/schemas/catalog";
import type {
	AdminProductListItem,
	AdminProductListResponse,
	CartResolvedVariant,
	CatalogFacetsResponse,
	ProductListItem,
	ProductListResponse,
} from "@/shared/types/catalog";
import { aggregateVariantsAndMedia } from "@/shared/utils/catalog-aggregation";
import { computeAvailableStock } from "@/shared/utils/stock";
import {
	buildProductSearchPredicate,
	buildProductWhereClause,
	fetchProductEnrichment,
	mapProductWriteError,
	resolveAdminProductOrderBy,
	resolveCategoryIds,
	resolveProductOrderBy,
	serializeProductMedia,
	serializeProductVariant,
	validateProductRelations,
} from "../lib/catalog-helpers";
import { buildPaginationMeta } from "../lib/query-utils";

export function createCatalogService(deps: CatalogServiceDeps = {}) {
	const database = deps.db ?? db;

	return {
		async listProducts(filter: CatalogFilter): Promise<ProductListResponse> {
			let categoryIds: string[] | undefined;
			if (filter.category) {
				const resolved = await resolveCategoryIds(database, filter.category);
				if (!resolved) {
					return {
						items: [],
						pagination: buildPaginationMeta(filter.page, filter.limit, 0),
					};
				}
				categoryIds = resolved;
			}

			const whereClause = buildProductWhereClause(
				database,
				filter,
				categoryIds,
			);
			const orderByColumns = resolveProductOrderBy(filter.sort);
			const offset = (filter.page - 1) * filter.limit;

			const [countRows, productRows] = await Promise.all([
				database.select({ total: count() }).from(products).where(whereClause),
				database
					.select({
						id: products.id,
						slug: products.slug,
						parentSku: products.parentSku,
						name: products.name,
						brand: products.brand,
						genderAudience: products.genderAudience,
						fitType: products.fitType,
						basePriceIdr: products.basePriceIdr,
						publishedAt: products.publishedAt,
						categoryId: categories.id,
						categoryName: categories.name,
						categorySlug: categories.slug,
					})
					.from(products)
					.innerJoin(categories, eq(categories.id, products.categoryId))
					.where(whereClause)
					.orderBy(...orderByColumns)
					.limit(filter.limit)
					.offset(offset),
			]);

			const total = Number(countRows[0]?.total ?? 0);
			const pagination = buildPaginationMeta(filter.page, filter.limit, total);

			if (productRows.length === 0) {
				return { items: [], pagination };
			}

			const { variantsByProduct, mediaByProduct } =
				await fetchProductEnrichment(
					database,
					productRows.map((row) => row.id),
				);

			const items: ProductListItem[] = productRows.map((row) => {
				const summary = aggregateVariantsAndMedia(
					row.basePriceIdr,
					variantsByProduct.get(row.id) ?? [],
					mediaByProduct.get(row.id) ?? [],
				);

				return {
					id: row.id,
					slug: row.slug,
					parentSku: row.parentSku,
					name: row.name,
					brand: row.brand,
					genderAudience: row.genderAudience,
					fitType: row.fitType,
					basePriceIdr: row.basePriceIdr,
					publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
					category: {
						id: row.categoryId,
						name: row.categoryName,
						slug: row.categorySlug,
					},
					...summary,
				};
			});

			return { items, pagination };
		},

		async getProductBySlug(slug: string) {
			const product = await database.query.products.findFirst({
				where: {
					slug,
					status: "published",
				},
				with: {
					category: true,
					sizeGuide: true,
					variants: {
						where: { isActive: true },
						orderBy: { sizeSortOrder: "asc", colorName: "asc" },
					},
					media: {
						orderBy: { isPrimary: "desc", sortOrder: "asc" },
					},
					productCollections: {
						orderBy: { sortOrder: "asc" },
						with: {
							collection: true,
						},
					},
				},
			});

			if (!product) {
				throw new HTTPException(404, {
					message: `Produk dengan slug '${slug}' tidak ditemukan.`,
				});
			}

			const summary = aggregateVariantsAndMedia(
				product.basePriceIdr,
				product.variants,
				product.media,
			);

			return {
				id: product.id,
				categoryId: product.categoryId,
				sizeGuideId: product.sizeGuideId,
				parentSku: product.parentSku,
				name: product.name,
				slug: product.slug,
				brand: product.brand,
				description: product.description,
				genderAudience: product.genderAudience,
				materialComposition: product.materialComposition,
				careInstructions: product.careInstructions,
				fitType: product.fitType,
				basePriceIdr: product.basePriceIdr,
				status: product.status,
				publishedAt: product.publishedAt
					? product.publishedAt.toISOString()
					: null,
				createdAt: product.createdAt.toISOString(),
				updatedAt: product.updatedAt.toISOString(),
				category: product.category,
				sizeGuide: product.sizeGuide,
				collections: product.productCollections
					.map((pc) => pc.collection)
					.filter((c): c is NonNullable<typeof c> => Boolean(c?.isActive)),
				variants: product.variants.map(serializeProductVariant),
				media: product.media.map(serializeProductMedia),
				priceRange: summary.priceRange,
				colors: summary.colors,
				sizes: summary.sizes,
				totalAvailableStock: summary.totalAvailableStock,
				inStock: summary.inStock,
			};
		},

		async createAdminProduct(input: ProductInput, actor: CatalogActor) {
			const uniqueCollectionIds = Array.from(new Set(input.collectionIds));

			try {
				return await database.transaction(async (tx) => {
					await validateProductRelations(
						tx,
						input.categoryId,
						input.sizeGuideId,
						uniqueCollectionIds,
					);

					const now = new Date();
					const [createdProduct] = await tx
						.insert(products)
						.values({
							categoryId: input.categoryId,
							sizeGuideId: input.sizeGuideId ?? null,
							parentSku: input.parentSku,
							name: input.name,
							slug: input.slug,
							brand: input.brand,
							description: input.description,
							genderAudience: input.genderAudience,
							materialComposition: input.materialComposition ?? null,
							careInstructions: input.careInstructions ?? null,
							fitType: input.fitType ?? null,
							basePriceIdr: input.basePriceIdr,
							status: input.status,
							publishedAt: input.status === "published" ? now : null,
						})
						.returning();

					const insertedVariants = await tx
						.insert(productVariants)
						.values(
							input.variants.map((variant) => ({
								productId: createdProduct.id,
								sku: variant.sku,
								colorName: variant.colorName,
								colorHex: variant.colorHex,
								sizeLabel: variant.sizeLabel,
								sizeSortOrder: variant.sizeSortOrder,
								priceIdr: variant.priceIdr,
								compareAtPriceIdr: variant.compareAtPriceIdr ?? null,
								stockQuantity: variant.stockQuantity,
								reservedQuantity: 0,
								weightGrams: variant.weightGrams,
								lengthCm: variant.lengthCm,
								widthCm: variant.widthCm,
								heightCm: variant.heightCm,
								isActive: variant.isActive,
							})),
						)
						.returning();

					const initialStockMovements = insertedVariants
						.filter((variant) => variant.stockQuantity > 0)
						.map((variant) => ({
							variantId: variant.id,
							movementType: "restock" as const,
							quantityDelta: variant.stockQuantity,
							referenceType: "initial_import",
							referenceId: createdProduct.id,
							actorId: actor.id,
							notes: `Initial stock import on product creation (${variant.sku})`,
						}));

					if (initialStockMovements.length > 0) {
						await tx.insert(stockMovements).values(initialStockMovements);
					}

					const insertedMedia =
						input.media.length > 0
							? await tx
									.insert(productMedia)
									.values(
										input.media.map((media, index) => ({
											productId: createdProduct.id,
											colorName: media.colorName ?? null,
											url: media.url,
											altText: media.altText,
											mediaType: media.mediaType,
											isPrimary: media.isPrimary,
											sortOrder: media.sortOrder ?? index,
										})),
									)
									.returning()
							: [];

					if (uniqueCollectionIds.length > 0) {
						await tx.insert(productCollections).values(
							uniqueCollectionIds.map((collectionId, index) => ({
								productId: createdProduct.id,
								collectionId,
								sortOrder: index,
							})),
						);
					}

					return {
						product: {
							...createdProduct,
							publishedAt: createdProduct.publishedAt
								? createdProduct.publishedAt.toISOString()
								: null,
							createdAt: createdProduct.createdAt.toISOString(),
							updatedAt: createdProduct.updatedAt.toISOString(),
							variants: insertedVariants.map(serializeProductVariant),
							media: insertedMedia.map(serializeProductMedia),
							collectionIds: uniqueCollectionIds,
						},
					};
				});
			} catch (err) {
				mapProductWriteError(err);
			}
		},

		async listAdminProducts(
			filter: AdminCatalogFilter,
		): Promise<AdminProductListResponse> {
			let categoryIds: string[] | undefined;
			if (filter.category) {
				const resolved = await resolveCategoryIds(
					database,
					filter.category,
					false,
				);
				if (!resolved) {
					return {
						items: [],
						pagination: buildPaginationMeta(filter.page, filter.limit, 0),
					};
				}
				categoryIds = resolved;
			}

			const conditions: SQL[] = [];
			if (categoryIds) {
				conditions.push(inArray(products.categoryId, categoryIds));
			}
			if (filter.status) {
				conditions.push(eq(products.status, filter.status));
			}
			if (filter.search) {
				const searchPredicate = buildProductSearchPredicate(
					database,
					filter.search,
					false,
				);
				if (searchPredicate) {
					conditions.push(searchPredicate);
				}
			}

			const whereClause =
				conditions.length > 0 ? and(...conditions) : undefined;
			const orderByColumns = resolveAdminProductOrderBy(filter.sort);
			const offset = (filter.page - 1) * filter.limit;

			const [countRows, productRows] = await Promise.all([
				database.select({ total: count() }).from(products).where(whereClause),
				database
					.select({
						id: products.id,
						slug: products.slug,
						parentSku: products.parentSku,
						name: products.name,
						brand: products.brand,
						genderAudience: products.genderAudience,
						fitType: products.fitType,
						basePriceIdr: products.basePriceIdr,
						status: products.status,
						publishedAt: products.publishedAt,
						createdAt: products.createdAt,
						updatedAt: products.updatedAt,
						categoryId: categories.id,
						categoryName: categories.name,
						categorySlug: categories.slug,
					})
					.from(products)
					.innerJoin(categories, eq(categories.id, products.categoryId))
					.where(whereClause)
					.orderBy(...orderByColumns)
					.limit(filter.limit)
					.offset(offset),
			]);

			const total = Number(countRows[0]?.total ?? 0);
			const pagination = buildPaginationMeta(filter.page, filter.limit, total);

			if (productRows.length === 0) {
				return { items: [], pagination };
			}

			const { variantsByProduct, mediaByProduct } =
				await fetchProductEnrichment(
					database,
					productRows.map((row) => row.id),
				);

			const items: AdminProductListItem[] = productRows.map((row) => {
				const activeVariants = variantsByProduct.get(row.id) ?? [];
				const summary = aggregateVariantsAndMedia(
					row.basePriceIdr,
					activeVariants,
					mediaByProduct.get(row.id) ?? [],
				);

				return {
					id: row.id,
					slug: row.slug,
					parentSku: row.parentSku,
					name: row.name,
					brand: row.brand,
					genderAudience: row.genderAudience,
					fitType: row.fitType,
					basePriceIdr: row.basePriceIdr,
					status: row.status,
					publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
					createdAt: row.createdAt.toISOString(),
					updatedAt: row.updatedAt.toISOString(),
					category: {
						id: row.categoryId,
						name: row.categoryName,
						slug: row.categorySlug,
					},
					priceRange: summary.priceRange,
					variantCount: activeVariants.length,
					totalAvailableStock: summary.totalAvailableStock,
					inStock: summary.inStock,
					primaryImage: summary.primaryImage,
				};
			});

			return { items, pagination };
		},

		async getAdminProductById(id: string) {
			const product = await database.query.products.findFirst({
				where: { id },
				with: {
					category: true,
					sizeGuide: true,
					variants: {
						where: { isActive: true },
						orderBy: { sizeSortOrder: "asc", colorName: "asc" },
					},
					media: {
						orderBy: { isPrimary: "desc", sortOrder: "asc" },
					},
					productCollections: {
						orderBy: { sortOrder: "asc" },
						with: {
							collection: true,
						},
					},
				},
			});

			if (!product) {
				throw new HTTPException(404, {
					message: "Produk tidak ditemukan.",
				});
			}

			return {
				id: product.id,
				categoryId: product.categoryId,
				sizeGuideId: product.sizeGuideId,
				parentSku: product.parentSku,
				name: product.name,
				slug: product.slug,
				brand: product.brand,
				description: product.description,
				genderAudience: product.genderAudience,
				materialComposition: product.materialComposition,
				careInstructions: product.careInstructions,
				fitType: product.fitType,
				basePriceIdr: product.basePriceIdr,
				status: product.status,
				publishedAt: product.publishedAt
					? product.publishedAt.toISOString()
					: null,
				createdAt: product.createdAt.toISOString(),
				updatedAt: product.updatedAt.toISOString(),
				category: product.category,
				sizeGuide: product.sizeGuide,
				collectionIds: product.productCollections.map((pc) => pc.collectionId),
				variants: product.variants.map(serializeProductVariant),
				media: product.media.map(serializeProductMedia),
			};
		},

		async updateAdminProduct(
			id: string,
			input: ProductAdminUpdateInput,
			actor: CatalogActor,
		) {
			const uniqueCollectionIds = Array.from(new Set(input.collectionIds));

			try {
				return await database.transaction(async (tx) => {
					const [existingProduct] = await tx
						.select()
						.from(products)
						.where(eq(products.id, id))
						.limit(1);

					if (!existingProduct) {
						throw new HTTPException(404, {
							message: "Produk tidak ditemukan.",
						});
					}

					await validateProductRelations(
						tx,
						input.categoryId,
						input.sizeGuideId,
						uniqueCollectionIds,
					);

					const now = new Date();
					const publishedAt =
						input.status === "published"
							? (existingProduct.publishedAt ?? now)
							: existingProduct.publishedAt;

					const [updatedProduct] = await tx
						.update(products)
						.set({
							categoryId: input.categoryId,
							sizeGuideId: input.sizeGuideId ?? null,
							parentSku: input.parentSku,
							name: input.name,
							slug: input.slug,
							brand: input.brand,
							description: input.description,
							genderAudience: input.genderAudience,
							materialComposition: input.materialComposition ?? null,
							careInstructions: input.careInstructions ?? null,
							fitType: input.fitType ?? null,
							basePriceIdr: input.basePriceIdr,
							status: input.status,
							publishedAt,
							updatedAt: now,
						})
						.where(eq(products.id, id))
						.returning();

					const existingVariants = await tx
						.select()
						.from(productVariants)
						.where(eq(productVariants.productId, id))
						.orderBy(asc(productVariants.id))
						.for("update");

					const existingById = new Map(existingVariants.map((v) => [v.id, v]));
					const existingByColorSize = new Map(
						existingVariants.map((v) => [
							`${v.colorName.toLowerCase()}::${v.sizeLabel.toUpperCase()}`,
							v,
						]),
					);
					const existingBySku = new Map(
						existingVariants.map((v) => [v.sku.toUpperCase(), v]),
					);

					const matchedExistingIds = new Set<string>();
					const persistedVariants: (typeof productVariants.$inferSelect)[] = [];

					for (const variantInput of input.variants) {
						const colorSizeKey = `${variantInput.colorName.toLowerCase()}::${variantInput.sizeLabel.toUpperCase()}`;
						const candidate =
							(variantInput.id
								? existingById.get(variantInput.id)
								: undefined) ??
							existingByColorSize.get(colorSizeKey) ??
							existingBySku.get(variantInput.sku.toUpperCase());

						if (candidate && !matchedExistingIds.has(candidate.id)) {
							matchedExistingIds.add(candidate.id);
							if (variantInput.stockQuantity < candidate.reservedQuantity) {
								throw new HTTPException(409, {
									message: `Stok SKU '${variantInput.sku}' (${variantInput.stockQuantity}) lebih kecil dari stok tereservasi (${candidate.reservedQuantity}).`,
								});
							}

							const [updatedVariant] = await tx
								.update(productVariants)
								.set({
									sku: variantInput.sku,
									colorName: variantInput.colorName,
									colorHex: variantInput.colorHex,
									sizeLabel: variantInput.sizeLabel,
									sizeSortOrder: variantInput.sizeSortOrder,
									priceIdr: variantInput.priceIdr,
									compareAtPriceIdr: variantInput.compareAtPriceIdr ?? null,
									stockQuantity: variantInput.stockQuantity,
									weightGrams: variantInput.weightGrams,
									lengthCm: variantInput.lengthCm,
									widthCm: variantInput.widthCm,
									heightCm: variantInput.heightCm,
									isActive: variantInput.isActive,
									updatedAt: now,
								})
								.where(eq(productVariants.id, candidate.id))
								.returning();

							persistedVariants.push(updatedVariant);

							const delta =
								variantInput.stockQuantity - candidate.stockQuantity;
							if (delta !== 0) {
								await tx.insert(stockMovements).values({
									variantId: candidate.id,
									movementType: "manual_adjust",
									quantityDelta: delta,
									referenceType: "admin_product_edit",
									referenceId: id,
									actorId: actor.id,
									notes: `Stock updated via product edit (${variantInput.sku})`,
								});
							}
						} else {
							const [insertedVariant] = await tx
								.insert(productVariants)
								.values({
									productId: id,
									sku: variantInput.sku,
									colorName: variantInput.colorName,
									colorHex: variantInput.colorHex,
									sizeLabel: variantInput.sizeLabel,
									sizeSortOrder: variantInput.sizeSortOrder,
									priceIdr: variantInput.priceIdr,
									compareAtPriceIdr: variantInput.compareAtPriceIdr ?? null,
									stockQuantity: variantInput.stockQuantity,
									reservedQuantity: 0,
									weightGrams: variantInput.weightGrams,
									lengthCm: variantInput.lengthCm,
									widthCm: variantInput.widthCm,
									heightCm: variantInput.heightCm,
									isActive: variantInput.isActive,
								})
								.returning();

							persistedVariants.push(insertedVariant);

							if (insertedVariant.stockQuantity > 0) {
								await tx.insert(stockMovements).values({
									variantId: insertedVariant.id,
									movementType: "restock",
									quantityDelta: insertedVariant.stockQuantity,
									referenceType: "product_edit_add",
									referenceId: id,
									actorId: actor.id,
									notes: `Initial stock on variant add (${insertedVariant.sku})`,
								});
							}
						}
					}

					for (const existingVariant of existingVariants) {
						if (!matchedExistingIds.has(existingVariant.id)) {
							if (existingVariant.reservedQuantity > 0) {
								throw new HTTPException(409, {
									message: `Varian SKU '${existingVariant.sku}' memiliki stok tereservasi (${existingVariant.reservedQuantity}) dan tidak dapat dinonaktifkan.`,
								});
							}
							if (existingVariant.isActive) {
								await tx
									.update(productVariants)
									.set({ isActive: false, updatedAt: now })
									.where(eq(productVariants.id, existingVariant.id));
							}
						}
					}

					await tx.delete(productMedia).where(eq(productMedia.productId, id));

					const insertedMedia =
						input.media.length > 0
							? await tx
									.insert(productMedia)
									.values(
										input.media.map((media, index) => ({
											productId: id,
											colorName: media.colorName ?? null,
											url: media.url,
											altText: media.altText,
											mediaType: media.mediaType,
											isPrimary: media.isPrimary,
											sortOrder: media.sortOrder ?? index,
										})),
									)
									.returning()
							: [];

					await tx
						.delete(productCollections)
						.where(eq(productCollections.productId, id));

					if (uniqueCollectionIds.length > 0) {
						await tx.insert(productCollections).values(
							uniqueCollectionIds.map((collectionId, index) => ({
								productId: id,
								collectionId,
								sortOrder: index,
							})),
						);
					}

					return {
						product: {
							...updatedProduct,
							publishedAt: updatedProduct.publishedAt
								? updatedProduct.publishedAt.toISOString()
								: null,
							createdAt: updatedProduct.createdAt.toISOString(),
							updatedAt: updatedProduct.updatedAt.toISOString(),
							variants: persistedVariants.map(serializeProductVariant),
							media: insertedMedia.map(serializeProductMedia),
							collectionIds: uniqueCollectionIds,
						},
					};
				});
			} catch (err) {
				mapProductWriteError(err);
			}
		},

		async updateAdminProductStatus(id: string, status: ProductStatus) {
			const [existing] = await database
				.select({
					id: products.id,
					publishedAt: products.publishedAt,
				})
				.from(products)
				.where(eq(products.id, id))
				.limit(1);

			if (!existing) {
				throw new HTTPException(404, {
					message: "Produk tidak ditemukan.",
				});
			}

			const now = new Date();
			const [updated] = await database
				.update(products)
				.set({
					status,
					publishedAt:
						status === "published"
							? (existing.publishedAt ?? now)
							: existing.publishedAt,
					updatedAt: now,
				})
				.where(eq(products.id, id))
				.returning({
					id: products.id,
					status: products.status,
					publishedAt: products.publishedAt,
					updatedAt: products.updatedAt,
				});

			return {
				id: updated.id,
				status: updated.status,
				publishedAt: updated.publishedAt
					? updated.publishedAt.toISOString()
					: null,
				updatedAt: updated.updatedAt.toISOString(),
			};
		},

		async checkSkuAvailability(sku: string, excludeProductId?: string) {
			const normalized = sku.trim().toLowerCase();
			const conditions: SQL[] = [
				sql`lower(${productVariants.sku}) = ${normalized}`,
			];
			if (excludeProductId) {
				conditions.push(ne(productVariants.productId, excludeProductId));
			}

			const [existing] = await database
				.select({ id: productVariants.id })
				.from(productVariants)
				.where(and(...conditions))
				.limit(1);

			return {
				sku: sku.trim(),
				available: !existing,
			};
		},

		async listSizeGuides() {
			const rows = await database
				.select({
					id: sizeGuides.id,
					name: sizeGuides.name,
					garmentType: sizeGuides.garmentType,
					measurementsJson: sizeGuides.measurementsJson,
					modelNote: sizeGuides.modelNote,
				})
				.from(sizeGuides)
				.orderBy(asc(sizeGuides.name));

			return { sizeGuides: rows };
		},

		async listCategories() {
			const rows = await database
				.select({
					id: categories.id,
					parentId: categories.parentId,
					name: categories.name,
					slug: categories.slug,
					description: categories.description,
					imageUrl: categories.imageUrl,
					sortOrder: categories.sortOrder,
				})
				.from(categories)
				.where(eq(categories.isActive, true))
				.orderBy(asc(categories.sortOrder), asc(categories.name));

			return { categories: rows };
		},

		async listCollections() {
			const rows = await database
				.select({
					id: collections.id,
					name: collections.name,
					slug: collections.slug,
					subtitle: collections.subtitle,
					bannerUrl: collections.bannerUrl,
					startsAt: collections.startsAt,
					endsAt: collections.endsAt,
				})
				.from(collections)
				.where(eq(collections.isActive, true))
				.orderBy(desc(collections.startsAt), asc(collections.name));

			return {
				collections: rows.map((row) => ({
					...row,
					startsAt: row.startsAt ? row.startsAt.toISOString() : null,
					endsAt: row.endsAt ? row.endsAt.toISOString() : null,
				})),
			};
		},

		async getCatalogFacets(): Promise<CatalogFacetsResponse> {
			const [
				sizeRows,
				colorRows,
				priceBoundRows,
				categoryRows,
				categoryCountRows,
				collectionRows,
				genderRows,
			] = await Promise.all([
				database
					.select({
						sizeLabel: productVariants.sizeLabel,
						sizeSortOrder: sql<number>`MIN(${productVariants.sizeSortOrder})`,
						productCount: sql<number>`COUNT(DISTINCT ${products.id})`,
					})
					.from(productVariants)
					.innerJoin(products, eq(products.id, productVariants.productId))
					.where(
						and(
							eq(products.status, "published"),
							eq(productVariants.isActive, true),
						),
					)
					.groupBy(productVariants.sizeLabel)
					.orderBy(
						sql`MIN(${productVariants.sizeSortOrder}) ASC`,
						asc(productVariants.sizeLabel),
					),
				database
					.select({
						colorName: productVariants.colorName,
						colorHex: sql<string>`MIN(${productVariants.colorHex})`,
						productCount: sql<number>`COUNT(DISTINCT ${products.id})`,
					})
					.from(productVariants)
					.innerJoin(products, eq(products.id, productVariants.productId))
					.where(
						and(
							eq(products.status, "published"),
							eq(productVariants.isActive, true),
						),
					)
					.groupBy(productVariants.colorName)
					.orderBy(asc(productVariants.colorName)),
				database
					.select({
						minPriceIdr: sql<number | null>`MIN(${productVariants.priceIdr})`,
						maxPriceIdr: sql<number | null>`MAX(${productVariants.priceIdr})`,
					})
					.from(productVariants)
					.innerJoin(products, eq(products.id, productVariants.productId))
					.where(
						and(
							eq(products.status, "published"),
							eq(productVariants.isActive, true),
						),
					),
				database
					.select({
						id: categories.id,
						parentId: categories.parentId,
						name: categories.name,
						slug: categories.slug,
						sortOrder: categories.sortOrder,
					})
					.from(categories)
					.where(eq(categories.isActive, true))
					.orderBy(asc(categories.sortOrder), asc(categories.name)),
				database
					.select({
						categoryId: products.categoryId,
						productCount: count(),
					})
					.from(products)
					.where(eq(products.status, "published"))
					.groupBy(products.categoryId),
				database
					.select({
						id: collections.id,
						name: collections.name,
						slug: collections.slug,
						subtitle: collections.subtitle,
						productCount: sql<number>`COUNT(DISTINCT ${products.id})`,
					})
					.from(collections)
					.leftJoin(
						productCollections,
						eq(productCollections.collectionId, collections.id),
					)
					.leftJoin(
						products,
						and(
							eq(products.id, productCollections.productId),
							eq(products.status, "published"),
						),
					)
					.where(eq(collections.isActive, true))
					.groupBy(
						collections.id,
						collections.name,
						collections.slug,
						collections.subtitle,
					)
					.orderBy(desc(collections.startsAt), asc(collections.name)),
				database
					.select({
						genderAudience: products.genderAudience,
						productCount: count(),
					})
					.from(products)
					.where(eq(products.status, "published"))
					.groupBy(products.genderAudience),
			]);

			const directCategoryCounts = new Map<string, number>(
				categoryCountRows.map((row) => [
					row.categoryId,
					Number(row.productCount),
				]),
			);
			const childCategoryCounts = new Map<string, number>();
			for (const cat of categoryRows) {
				if (cat.parentId) {
					const direct = directCategoryCounts.get(cat.id) ?? 0;
					childCategoryCounts.set(
						cat.parentId,
						(childCategoryCounts.get(cat.parentId) ?? 0) + direct,
					);
				}
			}

			const totalPublishedProducts = categoryCountRows.reduce(
				(sum, row) => sum + Number(row.productCount),
				0,
			);

			const minPriceIdr = Number(priceBoundRows[0]?.minPriceIdr ?? 0);
			const maxPriceIdr = Number(priceBoundRows[0]?.maxPriceIdr ?? 0);

			return {
				sizes: sizeRows.map((row) => ({
					sizeLabel: row.sizeLabel,
					sizeSortOrder: Number(row.sizeSortOrder),
					productCount: Number(row.productCount),
				})),
				colors: colorRows.map((row) => ({
					colorName: row.colorName,
					colorHex: row.colorHex,
					productCount: Number(row.productCount),
				})),
				priceRange: {
					minPriceIdr,
					maxPriceIdr: Math.max(minPriceIdr, maxPriceIdr),
				},
				categories: categoryRows.map((cat) => ({
					...cat,
					productCount:
						(directCategoryCounts.get(cat.id) ?? 0) +
						(childCategoryCounts.get(cat.id) ?? 0),
				})),
				collections: collectionRows.map((col) => ({
					...col,
					productCount: Number(col.productCount),
				})),
				genderAudiences: genderRows.map((row) => ({
					genderAudience: row.genderAudience,
					productCount: Number(row.productCount),
				})),
				totalPublishedProducts,
			};
		},

		async resolveVariantsByIds(
			variantIds: readonly string[],
		): Promise<CartResolvedVariant[]> {
			const uniqueIds = Array.from(new Set(variantIds));
			if (uniqueIds.length === 0) {
				return [];
			}

			const rows = await database
				.select({
					id: productVariants.id,
					productId: products.id,
					productSlug: products.slug,
					productName: products.name,
					brand: products.brand,
					sku: productVariants.sku,
					colorName: productVariants.colorName,
					colorHex: productVariants.colorHex,
					sizeLabel: productVariants.sizeLabel,
					priceIdr: productVariants.priceIdr,
					compareAtPriceIdr: productVariants.compareAtPriceIdr,
					stockQuantity: productVariants.stockQuantity,
					reservedQuantity: productVariants.reservedQuantity,
					weightGrams: productVariants.weightGrams,
				})
				.from(productVariants)
				.innerJoin(products, eq(products.id, productVariants.productId))
				.where(
					and(
						inArray(productVariants.id, uniqueIds),
						eq(productVariants.isActive, true),
						eq(products.status, "published"),
					),
				);

			if (rows.length === 0) {
				return [];
			}

			const productIds = Array.from(new Set(rows.map((row) => row.productId)));
			const mediaRows = await database
				.select({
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
				.orderBy(desc(productMedia.isPrimary), asc(productMedia.sortOrder));

			const mediaByProduct = new Map<string, typeof mediaRows>();
			for (const item of mediaRows) {
				if (item.mediaType !== "image") continue;
				const bucket = mediaByProduct.get(item.productId);
				if (bucket) {
					bucket.push(item);
				} else {
					mediaByProduct.set(item.productId, [item]);
				}
			}

			return rows.map((row) => {
				const images = mediaByProduct.get(row.productId) ?? [];
				const colorMatch = images.find(
					(img) => img.colorName?.toLowerCase() === row.colorName.toLowerCase(),
				);
				const primaryImage = colorMatch ?? images[0] ?? null;

				return {
					id: row.id,
					productId: row.productId,
					productSlug: row.productSlug,
					productName: row.productName,
					brand: row.brand,
					sku: row.sku,
					colorName: row.colorName,
					colorHex: row.colorHex,
					sizeLabel: row.sizeLabel,
					priceIdr: row.priceIdr,
					compareAtPriceIdr: row.compareAtPriceIdr,
					availableQuantity: computeAvailableStock(
						row.stockQuantity,
						row.reservedQuantity,
					),
					weightGrams: row.weightGrams,
					imageUrl: primaryImage?.url ?? null,
					imageAlt: primaryImage?.altText ?? row.productName,
				};
			});
		},
	};
}

export const catalogService = createCatalogService();
export type CatalogService = ReturnType<typeof createCatalogService>;
export type ProductDetail = Awaited<
	ReturnType<CatalogService["getProductBySlug"]>
>;
