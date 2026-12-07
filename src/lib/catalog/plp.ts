import type { ProductCategory } from "@/data/catalog";
import { getGenderAudienceLabel } from "@/lib/params/catalog-products";
import type { GridDensity } from "@/lib/storeLogic";
import type {
	CatalogFilter,
	CatalogSortOption,
	GenderAudience,
} from "@/shared/schemas/catalog";

export const PLP_SKELETON_KEYS = [
	"sk-1",
	"sk-2",
	"sk-3",
	"sk-4",
	"sk-5",
	"sk-6",
] as const;

export const DEFAULT_FALLBACK_SIZES = [
	"XS",
	"S",
	"M",
	"L",
	"XL",
	"XXL",
] as const;

export const PRICE_STEP_IDR = 50_000;

export const CATALOG_SORT_LABELS: Record<CatalogSortOption, string> = {
	newest: "New Arrivals",
	popularity: "Most Popular",
	price_asc: "Price: Low to High",
	price_desc: "Price: High to Low",
};

export const STOREFRONT_DEPARTMENT_LINKS: Array<{
	label: string;
	genderAudience?: GenderAudience;
}> = [
	{ label: "All Pieces" },
	{ label: "Women", genderAudience: "women" },
	{ label: "Men", genderAudience: "men" },
	{ label: "Unisex", genderAudience: "unisex" },
	{ label: "Kids", genderAudience: "kids" },
];

export const FILTER_DRAWER_AVAILABLE_MATERIALS = [
	"Virgin Wool",
	"Cashmere",
	"Organic Cotton",
	"Leather",
	"Cotton Gabardine",
] as const;

export const FILTER_DRAWER_AVAILABLE_SIZES = [
	"XS",
	"S",
	"M",
	"L",
	"XL",
	"One Size",
] as const;

export const FILTER_DRAWER_AVAILABLE_COLORS = [
	{ name: "Black", hex: "#121212" },
	{ name: "Charcoal", hex: "#383838" },
	{ name: "Stone", hex: "#C7C3BC" },
	{ name: "White", hex: "#FAFAFA" },
	{ name: "Slate", hex: "#393E41" },
] as const;

export const FILTER_DRAWER_AVAILABLE_CATEGORIES: ProductCategory[] = [
	"Outerwear",
	"Knitwear",
	"Women",
	"Men",
	"Accessories",
];

export const TRENDING_SEARCH_KEYWORDS = [
	"Cashmere Knit",
	"Double-Breasted Wool Overcoat",
	"Wide-Leg Pleated Wool Trousers",
	"Folded Leather Atelier Tote",
	"Concealed-Placket Trench Coat",
	"Sculpted Organic Poplin Shirt",
] as const;

export const QUICK_SEARCH_CATEGORIES: ProductCategory[] = [
	"All",
	"Women",
	"Men",
	"Outerwear",
	"Knitwear",
	"Accessories",
];

export function toggleStringValue(
	list: readonly string[],
	target: string,
): string[] {
	const targetLower = target.toLowerCase();
	const exists = list.some((item) => item.toLowerCase() === targetLower);
	if (exists) {
		return list.filter((item) => item.toLowerCase() !== targetLower);
	}
	return [...list, target];
}

export function resolvePlpHeading(
	filter: CatalogFilter,
	categoryNameBySlug: ReadonlyMap<string, string>,
	collectionNameBySlug: ReadonlyMap<string, string>,
): string {
	if (filter.collection) {
		return collectionNameBySlug.get(filter.collection) ?? filter.collection;
	}
	if (filter.category) {
		const categoryName =
			categoryNameBySlug.get(filter.category) ?? filter.category;
		return filter.genderAudience
			? `${getGenderAudienceLabel(filter.genderAudience)}'s ${categoryName}`
			: categoryName;
	}
	if (filter.genderAudience) {
		return `${getGenderAudienceLabel(filter.genderAudience)}'s Collection`;
	}
	if (filter.search) {
		return `Search: ${filter.search}`;
	}
	return "All Collections";
}

export function getCatalogGridClass(density: GridDensity): string {
	switch (density) {
		case "2":
			return "grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-14";
		case "3":
			return "grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-12 sm:gap-x-6 lg:gap-x-7 lg:gap-y-14";
		case "4":
			return "grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-x-3 gap-y-10 sm:gap-x-5 lg:gap-x-6 lg:gap-y-12";
		case "minimal":
			return "grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 sm:gap-3 lg:gap-4";
	}
}
