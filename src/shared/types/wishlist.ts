import type { ProductListItem } from "./catalog";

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
