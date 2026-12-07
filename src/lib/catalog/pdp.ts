import type { ColorVariant, Product } from "@/data/catalog";
import { formatIdr } from "@/lib/format";
import { buildFashionLqipUrl } from "@/lib/imagekit";
import type { StorefrontProductDetail } from "@/lib/queries/storefront-catalog";
import type { SizeGuideUnit } from "@/shared/schemas/catalog";
import type { ProductListItem } from "@/shared/types/catalog";
import type {
	WishlistItem,
	WishlistVariantOption,
} from "@/shared/types/wishlist";

type GalleryItem = StorefrontProductDetail["media"][number];

/**
 * Resolves the media items for the selected color without triggering any
 * network request: color-specific media first, then general untagged media,
 * then full product media as a last resort.
 */
export function filterMediaByColor(
	media: readonly GalleryItem[],
	selectedColorName: string,
): GalleryItem[] {
	const normalizedColor = selectedColorName.trim().toLowerCase();
	if (normalizedColor) {
		const colorMatches = media.filter(
			(item) => item.colorName?.trim().toLowerCase() === normalizedColor,
		);
		if (colorMatches.length > 0) {
			return colorMatches;
		}
	}

	const neutralMedia = media.filter((item) => !item.colorName);
	if (neutralMedia.length > 0) {
		return neutralMedia;
	}

	return [...media];
}

const KNOWN_DIMENSION_LABELS: Record<string, string> = {
	chestWidthCm: "Chest Width",
	bodyLengthCm: "Body Length",
	waistWidthCm: "Waist Width",
	hipWidthCm: "Hip Width",
	sleeveLengthCm: "Sleeve Length",
	shoulderWidthCm: "Shoulder Width",
	inseamCm: "Inseam",
};

export function formatDimensionHeader(key: string): string {
	if (KNOWN_DIMENSION_LABELS[key]) {
		return KNOWN_DIMENSION_LABELS[key];
	}
	return key
		.replace(/Cm$/i, "")
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.replace(/[_-]+/g, " ")
		.replace(/\b\w/g, (char) => char.toUpperCase());
}

export function convertMeasurementValue(
	value: string | number | undefined,
	sourceUnit: SizeGuideUnit,
	targetUnit: SizeGuideUnit,
): string {
	if (value === undefined || value === null || value === "") {
		return "—";
	}
	if (typeof value === "string") {
		return value;
	}
	if (sourceUnit === targetUnit) {
		return Number.isInteger(value) ? String(value) : value.toFixed(1);
	}
	const converted =
		sourceUnit === "cm" && targetUnit === "inch" ? value / 2.54 : value * 2.54;
	return converted.toFixed(1);
}

export function mapProductListItemToCardProduct(item: ProductListItem): {
	product: Product;
	formattedPrice: string;
	compareAtFormattedPrice?: string;
	lqipUrl?: string;
} {
	const fallbackPrimary = item.primaryImage?.url ?? "";
	const fallbackHover = item.hoverImage?.url ?? null;

	const colors: ColorVariant[] = item.colors.map((color) => {
		const rawImages = [
			color.primaryImageUrl ?? fallbackPrimary,
			color.hoverImageUrl ??
				(fallbackHover && fallbackHover !== color.primaryImageUrl
					? fallbackHover
					: null),
		].filter((url): url is string => Boolean(url));

		return {
			id: color.colorName.toLowerCase(),
			name: color.colorName,
			hex: color.colorHex,
			image: rawImages[0],
			images: rawImages,
		};
	});

	const allRawImages = [item.primaryImage?.url, item.hoverImage?.url].filter(
		(url): url is string => Boolean(url),
	);

	const formattedPrice =
		item.priceRange.minPriceIdr === item.priceRange.maxPriceIdr
			? formatIdr(item.priceRange.minPriceIdr)
			: `From ${formatIdr(item.priceRange.minPriceIdr)}`;

	const compareAtFormattedPrice =
		item.priceRange.compareAtMinPriceIdr !== null &&
		item.priceRange.compareAtMinPriceIdr > item.priceRange.minPriceIdr
			? formatIdr(item.priceRange.compareAtMinPriceIdr)
			: undefined;

	const subtitleParts = [item.category.name];
	if (item.fitType) {
		subtitleParts.push(item.fitType);
	}

	const editorialLabel =
		compareAtFormattedPrice !== undefined
			? "Offer"
			: item.sizes.length > 0
				? item.sizes.slice(0, 4).join(" · ")
				: undefined;

	const product: Product = {
		id: item.id,
		sku: item.parentSku,
		title: item.name,
		subtitle: subtitleParts.join(" · "),
		price: item.priceRange.minPriceIdr,
		category: "Outerwear",
		tags: [],
		editorialLabel,
		image: fallbackPrimary,
		imageAlt: item.primaryImage?.altText || item.name,
		images: allRawImages,
		colors,
		sizes: item.sizes,
		composition: "",
		fitNotes: "",
		care: "",
		featuredRank: 0,
	};

	const leadDisplayImage = item.colors[0]?.primaryImageUrl ?? fallbackPrimary;
	const lqipUrl = leadDisplayImage
		? buildFashionLqipUrl(leadDisplayImage)
		: undefined;

	return {
		product,
		formattedPrice,
		compareAtFormattedPrice,
		lqipUrl: lqipUrl || undefined,
	};
}

export function resolveDefaultWishlistVariant(
	item: WishlistItem,
	overrideVariantId?: string,
): WishlistVariantOption | null {
	if (overrideVariantId) {
		const matched = item.variants.find((v) => v.id === overrideVariantId);
		if (matched) return matched;
	}
	if (item.selectedVariant && item.selectedVariant.availableQuantity > 0) {
		return item.selectedVariant;
	}
	const firstInStock = item.variants.find((v) => v.availableQuantity > 0);
	return firstInStock ?? item.selectedVariant ?? item.variants[0] ?? null;
}
