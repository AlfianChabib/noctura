import type {
	MediaAggregationRow,
	ProductColorSummary,
	VariantAggregationRow,
} from "@/shared/types/catalog";
import { computeAvailableStock } from "./stock";

export interface ProductMediaLookupRow {
	productId: string;
	colorName: string | null;
	url: string;
}

/**
 * Builds a lookup map keyed by `${productId}:${colorName.toLowerCase()}`
 * and `${productId}` (first seen fallback) for O(1) variant image resolution.
 */
export function buildProductMediaLookup(
	mediaRows: readonly ProductMediaLookupRow[],
): Map<string, string> {
	const mediaMap = new Map<string, string>();
	for (const media of mediaRows) {
		const colorKey = `${media.productId}:${media.colorName?.toLowerCase() ?? ""}`;
		if (!mediaMap.has(colorKey)) {
			mediaMap.set(colorKey, media.url);
		}
		if (!mediaMap.has(media.productId)) {
			mediaMap.set(media.productId, media.url);
		}
	}
	return mediaMap;
}

/**
 * Resolves the best matching image URL for a product variant color,
 * falling back to the product's primary/first media URL.
 */
export function resolveVariantMediaUrl(
	mediaMap: ReadonlyMap<string, string>,
	productId: string,
	colorName: string,
): string | null {
	const colorKey = `${productId}:${colorName.toLowerCase()}`;
	return mediaMap.get(colorKey) ?? mediaMap.get(productId) ?? null;
}

/**
 * Aggregates variant price ranges, color swatches, ordered sizes,
 * and available stock in O(N) for both PLP listings and PDP details.
 */
export function aggregateVariantsAndMedia(
	basePriceIdr: number,
	variants: readonly VariantAggregationRow[],
	media: readonly MediaAggregationRow[],
) {
	let minPriceIdr = variants[0]?.priceIdr ?? basePriceIdr;
	let maxPriceIdr = variants[0]?.priceIdr ?? basePriceIdr;
	let compareAtMinPriceIdr: number | null = null;
	let totalAvailableStock = 0;

	const colorMap = new Map<
		string,
		{ colorName: string; colorHex: string; inStock: boolean }
	>();
	const sizeMap = new Map<string, number>();

	for (const variant of variants) {
		if (variant.priceIdr < minPriceIdr) minPriceIdr = variant.priceIdr;
		if (variant.priceIdr > maxPriceIdr) maxPriceIdr = variant.priceIdr;

		if (
			variant.compareAtPriceIdr != null &&
			variant.compareAtPriceIdr > variant.priceIdr &&
			(compareAtMinPriceIdr === null ||
				variant.compareAtPriceIdr < compareAtMinPriceIdr)
		) {
			compareAtMinPriceIdr = variant.compareAtPriceIdr;
		}

		const available = computeAvailableStock(
			variant.stockQuantity,
			variant.reservedQuantity,
		);
		totalAvailableStock += available;

		const colorKey = variant.colorName.toLowerCase();
		const existingColor = colorMap.get(colorKey);
		if (!existingColor) {
			colorMap.set(colorKey, {
				colorName: variant.colorName,
				colorHex: variant.colorHex,
				inStock: available > 0,
			});
		} else if (available > 0) {
			existingColor.inStock = true;
		}

		if (!sizeMap.has(variant.sizeLabel)) {
			sizeMap.set(variant.sizeLabel, variant.sizeSortOrder);
		}
	}

	const imageMedia = media.filter((m) => m.mediaType === "image");
	const mediaPool = imageMedia.length > 0 ? imageMedia : media;

	const primaryImage = mediaPool[0] ?? null;
	const hoverImage =
		mediaPool.find(
			(m) =>
				m.id !== primaryImage?.id &&
				m.colorName &&
				primaryImage?.colorName &&
				m.colorName.toLowerCase() === primaryImage.colorName.toLowerCase(),
		) ??
		mediaPool.find((m) => m.id !== primaryImage?.id) ??
		null;

	const colors: ProductColorSummary[] = Array.from(colorMap.values()).map(
		(color) => {
			const colorMedia = mediaPool.filter(
				(m) => m.colorName?.toLowerCase() === color.colorName.toLowerCase(),
			);
			const colorPrimary = colorMedia[0] ?? primaryImage;
			const colorHover =
				colorMedia[1] ??
				(hoverImage && hoverImage.id !== colorPrimary?.id ? hoverImage : null);

			return {
				colorName: color.colorName,
				colorHex: color.colorHex,
				inStock: color.inStock,
				primaryImageUrl: colorPrimary?.url ?? null,
				hoverImageUrl: colorHover?.url ?? null,
			};
		},
	);

	const sizes = Array.from(sizeMap.entries())
		.sort((a, b) => a[1] - b[1])
		.map(([label]) => label);

	return {
		priceRange: {
			minPriceIdr,
			maxPriceIdr,
			compareAtMinPriceIdr,
		},
		colors,
		sizes,
		totalAvailableStock,
		inStock: totalAvailableStock > 0,
		primaryImage,
		hoverImage,
	};
}
