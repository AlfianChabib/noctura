import { and, desc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { type Database, db } from "@/db";
import { categories, products, productVariants } from "@/db/schema/catalog";
import { wishlists } from "@/db/schema/orders";
import type { WishlistToggleInput } from "@/shared/schemas/wishlist";
import {
	aggregateVariantsAndMedia,
	fetchProductEnrichment,
	type ProductListItem,
} from "./catalog.service";

export interface WishlistServiceDeps {
	db?: Database;
}

export interface WishlistVariantOption {
	id: string;
	sku: string;
	colorName: string;
	colorHex: string;
	sizeLabel: string;
	priceIdr: number;
	compareAtPriceIdr: number | null;
	availableQuantity: number;
}

export interface WishlistItem {
	id: string;
	productId: string;
	variantId: string | null;
	createdAt: string;
	product: ProductListItem;
	variants: WishlistVariantOption[];
	selectedVariant: WishlistVariantOption | null;
}

export interface WishlistListResponse {
	items: WishlistItem[];
}

export interface WishlistToggleResponse {
	action: "added" | "removed";
	wishlisted: boolean;
	productId: string;
	variantId: string | null;
	id: string | null;
	createdAt: string | null;
}

export function createWishlistService(deps: WishlistServiceDeps = {}) {
	const database = deps.db ?? db;

	return {
		async listUserWishlist(userId: string): Promise<WishlistListResponse> {
			const rows = await database
				.select({
					id: wishlists.id,
					productId: wishlists.productId,
					variantId: wishlists.variantId,
					createdAt: wishlists.createdAt,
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
				.from(wishlists)
				.innerJoin(products, eq(products.id, wishlists.productId))
				.innerJoin(categories, eq(categories.id, products.categoryId))
				.where(
					and(eq(wishlists.userId, userId), eq(products.status, "published")),
				)
				.orderBy(desc(wishlists.createdAt));

			if (rows.length === 0) {
				return { items: [] };
			}

			const { variantsByProduct, mediaByProduct } =
				await fetchProductEnrichment(
					database,
					rows.map((row) => row.productId),
				);

			const items: WishlistItem[] = rows.map((row) => {
				const rawVariants = variantsByProduct.get(row.productId) ?? [];
				const summary = aggregateVariantsAndMedia(
					row.basePriceIdr,
					rawVariants,
					mediaByProduct.get(row.productId) ?? [],
				);

				const variants: WishlistVariantOption[] = rawVariants.map(
					(variant) => ({
						id: variant.id,
						sku: variant.sku,
						colorName: variant.colorName,
						colorHex: variant.colorHex,
						sizeLabel: variant.sizeLabel,
						priceIdr: variant.priceIdr,
						compareAtPriceIdr: variant.compareAtPriceIdr,
						availableQuantity: Math.max(
							0,
							variant.stockQuantity - variant.reservedQuantity,
						),
					}),
				);

				const selectedVariant = row.variantId
					? (variants.find((variant) => variant.id === row.variantId) ?? null)
					: null;

				const product: ProductListItem = {
					id: row.productId,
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

				return {
					id: row.id,
					productId: row.productId,
					variantId: row.variantId,
					createdAt: row.createdAt.toISOString(),
					product,
					variants,
					selectedVariant,
				};
			});

			return { items };
		},

		async toggleWishlistItem(
			userId: string,
			input: WishlistToggleInput,
		): Promise<WishlistToggleResponse> {
			const [product] = await database
				.select({
					id: products.id,
					status: products.status,
				})
				.from(products)
				.where(eq(products.id, input.productId))
				.limit(1);

			if (product?.status !== "published") {
				throw new HTTPException(404, {
					message: "Produk tidak ditemukan atau belum dipublikasikan.",
				});
			}

			const normalizedVariantId = input.variantId ?? null;
			if (normalizedVariantId) {
				const [variant] = await database
					.select({ id: productVariants.id })
					.from(productVariants)
					.where(
						and(
							eq(productVariants.id, normalizedVariantId),
							eq(productVariants.productId, input.productId),
							eq(productVariants.isActive, true),
						),
					)
					.limit(1);

				if (!variant) {
					throw new HTTPException(400, {
						message: "Varian produk tidak valid atau sudah tidak aktif.",
					});
				}
			}

			return database.transaction(async (tx) => {
				const [existing] = await tx
					.select({ id: wishlists.id })
					.from(wishlists)
					.where(
						and(
							eq(wishlists.userId, userId),
							eq(wishlists.productId, input.productId),
						),
					)
					.limit(1);

				if (existing) {
					await tx.delete(wishlists).where(eq(wishlists.id, existing.id));
					return {
						action: "removed" as const,
						wishlisted: false,
						productId: input.productId,
						variantId: null,
						id: null,
						createdAt: null,
					};
				}

				const [inserted] = await tx
					.insert(wishlists)
					.values({
						userId,
						productId: input.productId,
						variantId: normalizedVariantId,
					})
					.onConflictDoNothing({
						target: [wishlists.userId, wishlists.productId],
					})
					.returning({
						id: wishlists.id,
						variantId: wishlists.variantId,
						createdAt: wishlists.createdAt,
					});

				if (inserted) {
					return {
						action: "added" as const,
						wishlisted: true,
						productId: input.productId,
						variantId: inserted.variantId,
						id: inserted.id,
						createdAt: inserted.createdAt.toISOString(),
					};
				}

				const [concurrentRow] = await tx
					.select({
						id: wishlists.id,
						variantId: wishlists.variantId,
						createdAt: wishlists.createdAt,
					})
					.from(wishlists)
					.where(
						and(
							eq(wishlists.userId, userId),
							eq(wishlists.productId, input.productId),
						),
					)
					.limit(1);

				return {
					action: "added" as const,
					wishlisted: true,
					productId: input.productId,
					variantId: concurrentRow?.variantId ?? normalizedVariantId,
					id: concurrentRow?.id ?? null,
					createdAt: concurrentRow?.createdAt.toISOString() ?? null,
				};
			});
		},
	};
}

export const wishlistService = createWishlistService();
export type WishlistService = ReturnType<typeof createWishlistService>;
