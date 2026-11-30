import { and, desc, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { db } from "@/db";
import { productMedia, products, productVariants } from "@/db/schema/catalog";
import { cartItems, carts } from "@/db/schema/orders";
import type { CartService, CartServiceDeps } from "@/server/types/cart";
import type {
	CartMergeAdjustment,
	CartMergeInput,
	CartMergeResponse,
	UserCartItemDetail,
	UserCartResponse,
} from "@/shared/schemas/cart";
import {
	buildProductMediaLookup,
	resolveVariantMediaUrl,
} from "@/shared/utils/catalog-aggregation";
import { computeAvailableStock } from "@/shared/utils/stock";

export function createCartService(deps: CartServiceDeps = {}): CartService {
	const database = deps.db ?? db;

	async function getOrCreateCartId(userId: string): Promise<string> {
		const [existingCart] = await database
			.select({ id: carts.id })
			.from(carts)
			.where(eq(carts.userId, userId))
			.limit(1);

		if (existingCart) {
			return existingCart.id;
		}

		try {
			const [inserted] = await database
				.insert(carts)
				.values({ userId })
				.returning({ id: carts.id });

			if (inserted) {
				return inserted.id;
			}
		} catch {}

		const [fetched] = await database
			.select({ id: carts.id })
			.from(carts)
			.where(eq(carts.userId, userId))
			.limit(1);

		if (!fetched) {
			throw new HTTPException(500, {
				message: "Gagal membuat atau mengambil keranjang belanja pengguna.",
			});
		}

		return fetched.id;
	}

	async function fetchUserCart(
		userId: string,
		cartId?: string,
	): Promise<UserCartResponse> {
		const resolvedCartId = cartId ?? (await getOrCreateCartId(userId));

		const rows = await database
			.select({
				id: cartItems.id,
				variantId: cartItems.variantId,
				quantity: cartItems.quantity,
				createdAt: cartItems.createdAt,
				updatedAt: cartItems.updatedAt,
				productId: productVariants.productId,
				productName: products.name,
				productSlug: products.slug,
				parentSku: products.parentSku,
				sku: productVariants.sku,
				colorName: productVariants.colorName,
				colorHex: productVariants.colorHex,
				sizeLabel: productVariants.sizeLabel,
				priceIdr: productVariants.priceIdr,
				compareAtPriceIdr: productVariants.compareAtPriceIdr,
				stockQuantity: productVariants.stockQuantity,
				reservedQuantity: productVariants.reservedQuantity,
				isActive: productVariants.isActive,
			})
			.from(cartItems)
			.innerJoin(productVariants, eq(productVariants.id, cartItems.variantId))
			.innerJoin(products, eq(products.id, productVariants.productId))
			.where(eq(cartItems.cartId, resolvedCartId))
			.orderBy(desc(cartItems.createdAt));

		if (rows.length === 0) {
			return {
				cartId: resolvedCartId,
				userId,
				items: [],
				totalItems: 0,
				subtotalIdr: 0,
			};
		}

		const productIds = Array.from(new Set(rows.map((row) => row.productId)));
		const mediaRows = await database
			.select({
				productId: productMedia.productId,
				colorName: productMedia.colorName,
				url: productMedia.url,
				sortOrder: productMedia.sortOrder,
			})
			.from(productMedia)
			.where(inArray(productMedia.productId, productIds))
			.orderBy(productMedia.sortOrder);

		const mediaMap = buildProductMediaLookup(mediaRows);

		let totalItems = 0;
		let subtotalIdr = 0;

		const items: UserCartItemDetail[] = rows.map((row) => {
			const availableStock = computeAvailableStock(
				row.stockQuantity,
				row.reservedQuantity,
			);
			const imageUrl = resolveVariantMediaUrl(
				mediaMap,
				row.productId,
				row.colorName,
			);

			totalItems += row.quantity;
			subtotalIdr += row.quantity * row.priceIdr;

			return {
				id: row.id,
				variantId: row.variantId,
				quantity: row.quantity,
				productId: row.productId,
				productName: row.productName,
				productSlug: row.productSlug,
				parentSku: row.parentSku,
				sku: row.sku,
				colorName: row.colorName,
				colorHex: row.colorHex,
				sizeLabel: row.sizeLabel,
				priceIdr: row.priceIdr,
				compareAtPriceIdr: row.compareAtPriceIdr,
				stockQuantity: row.stockQuantity,
				reservedQuantity: row.reservedQuantity,
				availableStock,
				imageUrl,
				createdAt: row.createdAt.toISOString(),
				updatedAt: row.updatedAt.toISOString(),
			};
		});

		return {
			cartId: resolvedCartId,
			userId,
			items,
			totalItems,
			subtotalIdr,
		};
	}

	async function upsertCartItemQuantity(
		cartId: string,
		variantId: string,
		quantity: number,
		existingItemId?: string,
	): Promise<void> {
		if (existingItemId) {
			await database
				.update(cartItems)
				.set({
					quantity,
					updatedAt: new Date(),
				})
				.where(eq(cartItems.id, existingItemId));
			return;
		}

		await database
			.insert(cartItems)
			.values({
				cartId,
				variantId,
				quantity,
			})
			.onConflictDoUpdate({
				target: [cartItems.cartId, cartItems.variantId],
				set: {
					quantity,
					updatedAt: new Date(),
				},
			});
	}

	return {
		async getOrCreateUserCart(userId: string): Promise<string> {
			return getOrCreateCartId(userId);
		},

		async getUserCart(userId: string): Promise<UserCartResponse> {
			return fetchUserCart(userId);
		},

		async addCartItem(
			userId: string,
			variantId: string,
			quantity: number,
		): Promise<UserCartResponse> {
			const cartId = await getOrCreateCartId(userId);

			const [variant] = await database
				.select({
					stockQuantity: productVariants.stockQuantity,
					reservedQuantity: productVariants.reservedQuantity,
					isActive: productVariants.isActive,
				})
				.from(productVariants)
				.where(eq(productVariants.id, variantId))
				.limit(1);

			if (!variant?.isActive) {
				throw new HTTPException(404, {
					message: "Varian produk ini tidak aktif atau tidak ditemukan.",
				});
			}

			const availableStock = computeAvailableStock(
				variant.stockQuantity,
				variant.reservedQuantity,
			);
			if (availableStock <= 0) {
				throw new HTTPException(409, {
					message: "Stok produk ini telah habis.",
				});
			}

			const [existingItem] = await database
				.select({
					id: cartItems.id,
					quantity: cartItems.quantity,
				})
				.from(cartItems)
				.where(
					and(eq(cartItems.cartId, cartId), eq(cartItems.variantId, variantId)),
				)
				.limit(1);

			const existingQty = existingItem?.quantity ?? 0;
			if (existingQty >= availableStock) {
				throw new HTTPException(409, {
					message: `Stok maksimal yang tersedia (${availableStock} pcs) sudah ada di keranjang Anda.`,
				});
			}

			const targetQty = Math.min(existingQty + quantity, availableStock);
			await upsertCartItemQuantity(
				cartId,
				variantId,
				targetQty,
				existingItem?.id,
			);

			return fetchUserCart(userId, cartId);
		},

		async mergeGuestCart(
			userId: string,
			input: CartMergeInput,
		): Promise<CartMergeResponse> {
			const cartId = await getOrCreateCartId(userId);

			if (input.items.length === 0) {
				const currentCart = await fetchUserCart(userId, cartId);
				return {
					cartId,
					mergedCount: 0,
					adjustments: [],
					cart: currentCart,
				};
			}

			const guestMap = new Map<string, number>();
			for (const item of input.items) {
				const prev = guestMap.get(item.variantId) ?? 0;
				guestMap.set(item.variantId, prev + item.quantity);
			}

			const requestedVariantIds = Array.from(guestMap.keys());

			const variantRows = await database
				.select({
					id: productVariants.id,
					stockQuantity: productVariants.stockQuantity,
					reservedQuantity: productVariants.reservedQuantity,
					isActive: productVariants.isActive,
				})
				.from(productVariants)
				.where(inArray(productVariants.id, requestedVariantIds));

			const variantMap = new Map(variantRows.map((v) => [v.id, v]));

			const existingItems = await database
				.select({
					id: cartItems.id,
					variantId: cartItems.variantId,
					quantity: cartItems.quantity,
				})
				.from(cartItems)
				.where(eq(cartItems.cartId, cartId));

			const existingMap = new Map(
				existingItems.map((ci) => [ci.variantId, ci]),
			);

			const adjustments: CartMergeAdjustment[] = [];

			for (const [variantId, guestQty] of guestMap.entries()) {
				const variant = variantMap.get(variantId);
				const existingItem = existingMap.get(variantId);
				const existingQty = existingItem?.quantity ?? 0;
				const requestedTotal = existingQty + guestQty;

				if (!variant?.isActive) {
					adjustments.push({
						variantId,
						requestedQuantity: requestedTotal,
						assignedQuantity: 0,
						availableStock: 0,
						message: "Varian produk tidak ditemukan atau sudah tidak aktif.",
					});
					if (existingItem) {
						await database
							.delete(cartItems)
							.where(eq(cartItems.id, existingItem.id));
					}
					continue;
				}

				const availableStock = computeAvailableStock(
					variant.stockQuantity,
					variant.reservedQuantity,
				);

				if (availableStock <= 0) {
					adjustments.push({
						variantId,
						requestedQuantity: requestedTotal,
						assignedQuantity: 0,
						availableStock: 0,
						message: "Stok produk ini telah habis.",
					});
					if (existingItem) {
						await database
							.delete(cartItems)
							.where(eq(cartItems.id, existingItem.id));
					}
					continue;
				}

				if (requestedTotal > availableStock) {
					adjustments.push({
						variantId,
						requestedQuantity: requestedTotal,
						assignedQuantity: availableStock,
						availableStock,
						message: `Kuantitas disesuaikan dengan sisa stok riil (${availableStock} pcs).`,
					});
					await upsertCartItemQuantity(
						cartId,
						variantId,
						availableStock,
						existingItem?.id,
					);
				} else {
					await upsertCartItemQuantity(
						cartId,
						variantId,
						requestedTotal,
						existingItem?.id,
					);
				}
			}

			const updatedCart = await fetchUserCart(userId, cartId);
			return {
				cartId,
				mergedCount: guestMap.size,
				adjustments,
				cart: updatedCart,
			};
		},

		async updateCartItemQuantity(
			userId: string,
			variantId: string,
			quantity: number,
		): Promise<UserCartResponse> {
			const cartId = await getOrCreateCartId(userId);

			if (quantity <= 0) {
				await database
					.delete(cartItems)
					.where(
						and(
							eq(cartItems.cartId, cartId),
							eq(cartItems.variantId, variantId),
						),
					);
				return fetchUserCart(userId, cartId);
			}

			const [variant] = await database
				.select({
					stockQuantity: productVariants.stockQuantity,
					reservedQuantity: productVariants.reservedQuantity,
					isActive: productVariants.isActive,
				})
				.from(productVariants)
				.where(eq(productVariants.id, variantId))
				.limit(1);

			if (!variant?.isActive) {
				await database
					.delete(cartItems)
					.where(
						and(
							eq(cartItems.cartId, cartId),
							eq(cartItems.variantId, variantId),
						),
					);
				throw new HTTPException(400, {
					message: "Varian produk ini tidak aktif atau tidak ditemukan.",
				});
			}

			const availableStock = computeAvailableStock(
				variant.stockQuantity,
				variant.reservedQuantity,
			);
			if (availableStock <= 0) {
				await database
					.delete(cartItems)
					.where(
						and(
							eq(cartItems.cartId, cartId),
							eq(cartItems.variantId, variantId),
						),
					);
				throw new HTTPException(400, {
					message: "Stok produk ini telah habis.",
				});
			}

			const targetQty = Math.min(quantity, availableStock);
			await upsertCartItemQuantity(cartId, variantId, targetQty);

			return fetchUserCart(userId, cartId);
		},

		async removeCartItem(
			userId: string,
			variantId: string,
		): Promise<UserCartResponse> {
			const cartId = await getOrCreateCartId(userId);
			await database
				.delete(cartItems)
				.where(
					and(eq(cartItems.cartId, cartId), eq(cartItems.variantId, variantId)),
				);
			return fetchUserCart(userId, cartId);
		},

		async clearUserCart(userId: string): Promise<UserCartResponse> {
			const cartId = await getOrCreateCartId(userId);
			await database.delete(cartItems).where(eq(cartItems.cartId, cartId));
			return fetchUserCart(userId, cartId);
		},
	};
}

export const cartService = createCartService();
