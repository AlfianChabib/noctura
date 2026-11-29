import type { GenderAudience, ProductStatus } from "@/shared/schemas/catalog";
import type { PaginationMeta } from "./pagination";

export interface ProductColorSummary {
	colorName: string;
	colorHex: string;
	inStock: boolean;
	primaryImageUrl: string | null;
	hoverImageUrl: string | null;
}

export interface ProductPriceRange {
	minPriceIdr: number;
	maxPriceIdr: number;
	compareAtMinPriceIdr: number | null;
}

export interface ProductImageSummary {
	id: string;
	url: string;
	altText: string;
	colorName: string | null;
	mediaType: "image" | "video";
	isPrimary: boolean;
	sortOrder: number;
}

export interface ProductListItem {
	id: string;
	slug: string;
	parentSku: string;
	name: string;
	brand: string;
	genderAudience: GenderAudience;
	fitType: string | null;
	basePriceIdr: number;
	publishedAt: string | null;
	category: {
		id: string;
		name: string;
		slug: string;
	};
	priceRange: ProductPriceRange;
	colors: ProductColorSummary[];
	sizes: string[];
	totalAvailableStock: number;
	inStock: boolean;
	primaryImage: ProductImageSummary | null;
	hoverImage: ProductImageSummary | null;
}

export interface ProductListResponse {
	items: ProductListItem[];
	pagination: PaginationMeta;
}

export interface CartResolvedVariant {
	id: string;
	productId: string;
	productSlug: string;
	productName: string;
	brand: string;
	sku: string;
	colorName: string;
	colorHex: string;
	sizeLabel: string;
	priceIdr: number;
	compareAtPriceIdr: number | null;
	availableQuantity: number;
	weightGrams: number;
	imageUrl: string | null;
	imageAlt: string;
}

export interface CatalogColorFacet {
	colorName: string;
	colorHex: string;
	productCount: number;
}

export interface CatalogSizeFacet {
	sizeLabel: string;
	sizeSortOrder: number;
	productCount: number;
}

export interface CatalogCategoryFacet {
	id: string;
	parentId: string | null;
	name: string;
	slug: string;
	sortOrder: number;
	productCount: number;
}

export interface CatalogCollectionFacet {
	id: string;
	name: string;
	slug: string;
	subtitle: string | null;
	productCount: number;
}

export interface CatalogGenderFacet {
	genderAudience: GenderAudience;
	productCount: number;
}

export interface CatalogFacetsResponse {
	sizes: CatalogSizeFacet[];
	colors: CatalogColorFacet[];
	priceRange: {
		minPriceIdr: number;
		maxPriceIdr: number;
	};
	categories: CatalogCategoryFacet[];
	collections: CatalogCollectionFacet[];
	genderAudiences: CatalogGenderFacet[];
	totalPublishedProducts: number;
}

export interface AdminProductListItem {
	id: string;
	slug: string;
	parentSku: string;
	name: string;
	brand: string;
	genderAudience: GenderAudience;
	fitType: string | null;
	basePriceIdr: number;
	status: ProductStatus;
	publishedAt: string | null;
	createdAt: string;
	updatedAt: string;
	category: {
		id: string;
		name: string;
		slug: string;
	};
	priceRange: ProductPriceRange;
	variantCount: number;
	totalAvailableStock: number;
	inStock: boolean;
	primaryImage: ProductImageSummary | null;
}

export interface AdminProductListResponse {
	items: AdminProductListItem[];
	pagination: PaginationMeta;
}

export interface VariantAggregationRow {
	colorName: string;
	colorHex: string;
	sizeLabel: string;
	sizeSortOrder: number;
	priceIdr: number;
	compareAtPriceIdr: number | null;
	stockQuantity: number;
	reservedQuantity: number;
}

export type EnrichedVariantRow = VariantAggregationRow & {
	id: string;
	sku: string;
};

export interface MediaAggregationRow {
	id: string;
	colorName: string | null;
	url: string;
	altText: string;
	mediaType: "image" | "video";
	isPrimary: boolean;
	sortOrder: number;
}
