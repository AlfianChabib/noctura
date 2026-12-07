import { useMemo } from "react";
import { WishlistButton } from "@/components/catalog/wishlist-button";
import { ProductCard } from "@/components/ProductCard";
import { mapProductListItemToCardProduct } from "@/lib/catalog/pdp";
import { buildFashionImageUrl, buildFashionSrcSet } from "@/lib/imagekit";
import type { ProductListItem } from "@/shared/types/catalog";

export interface CatalogProductCardProps {
	item: ProductListItem;
	minimalMode?: boolean;
	priority?: boolean;
}

export function CatalogProductCard({
	item,
	minimalMode = false,
	priority = false,
}: CatalogProductCardProps) {
	const mapped = useMemo(() => mapProductListItemToCardProduct(item), [item]);

	return (
		<ProductCard
			product={mapped.product}
			productHref={`/products/${item.slug}`}
			minimalMode={minimalMode}
			formattedPrice={mapped.formattedPrice}
			compareAtFormattedPrice={mapped.compareAtFormattedPrice}
			inStock={item.inStock}
			hoverPreviewOnHover={true}
			lqipUrl={mapped.lqipUrl}
			resolveImageUrl={(src) => buildFashionImageUrl(src, { width: 800 })}
			resolveSrcSet={(src) => buildFashionSrcSet(src, [400, 800, 1200])}
			imageLoading={priority ? "eager" : "lazy"}
			imageFetchPriority={priority ? "high" : "auto"}
			wishlistSlot={
				<WishlistButton
					productId={item.id}
					productName={item.name}
					optimisticProduct={item}
					appearance="card"
				/>
			}
		/>
	);
}
