import type { Database } from "@/db";
import type {
	categories,
	collections,
	productMedia,
	products,
	productVariants,
	sizeGuides,
} from "@/db/schema/catalog";
import type {
	AdminCatalogFilter,
	CatalogFilter,
	GenderAudience,
	ProductAdminUpdateInput,
	ProductInput,
	ProductStatus,
} from "@/shared/schemas/catalog";
import type {
	AdminProductListResponse,
	CartResolvedVariant,
	CatalogFacetsResponse,
	ProductColorSummary,
	ProductListResponse,
	ProductPriceRange,
} from "@/shared/types/catalog";
import type { ServiceActor } from "./common";

export type CatalogActor = ServiceActor;

export interface CatalogServiceDeps {
	db?: Database;
}

export type CatalogCategoryRecord = typeof categories.$inferSelect;
export type CatalogSizeGuideRecord = typeof sizeGuides.$inferSelect;
export type CatalogCollectionRecord = typeof collections.$inferSelect;

export type SerializedProductVariant = Omit<
	typeof productVariants.$inferSelect,
	"createdAt" | "updatedAt"
> & {
	availableQuantity: number;
	createdAt: string;
	updatedAt: string;
};

export type SerializedProductMedia = Omit<
	typeof productMedia.$inferSelect,
	"createdAt"
> & {
	createdAt: string;
};

export interface ProductDetail {
	id: string;
	categoryId: string;
	sizeGuideId: string | null;
	parentSku: string;
	name: string;
	slug: string;
	brand: string;
	description: string;
	genderAudience: GenderAudience;
	materialComposition: string | null;
	careInstructions: string | null;
	fitType: string | null;
	basePriceIdr: number;
	status: ProductStatus;
	publishedAt: string | null;
	createdAt: string;
	updatedAt: string;
	category: CatalogCategoryRecord | null;
	sizeGuide: CatalogSizeGuideRecord | null;
	collections: CatalogCollectionRecord[];
	variants: SerializedProductVariant[];
	media: SerializedProductMedia[];
	priceRange: ProductPriceRange;
	colors: ProductColorSummary[];
	sizes: string[];
	totalAvailableStock: number;
	inStock: boolean;
}

export type AdminProductWriteDto = Omit<
	typeof products.$inferSelect,
	"publishedAt" | "createdAt" | "updatedAt"
> & {
	publishedAt: string | null;
	createdAt: string;
	updatedAt: string;
	variants: SerializedProductVariant[];
	media: SerializedProductMedia[];
	collectionIds: string[];
};

export interface AdminProductWriteResponse {
	product: AdminProductWriteDto;
}

export type AdminProductDetail = Omit<
	typeof products.$inferSelect,
	"publishedAt" | "createdAt" | "updatedAt"
> & {
	publishedAt: string | null;
	createdAt: string;
	updatedAt: string;
	category: CatalogCategoryRecord | null;
	sizeGuide: CatalogSizeGuideRecord | null;
	collectionIds: string[];
	variants: SerializedProductVariant[];
	media: SerializedProductMedia[];
};

export interface AdminProductStatusResponse {
	id: string;
	status: ProductStatus;
	publishedAt: string | null;
	updatedAt: string;
}

export interface SkuAvailabilityResponse {
	sku: string;
	available: boolean;
}

export interface SizeGuidesListResponse {
	sizeGuides: Array<
		Pick<
			CatalogSizeGuideRecord,
			"id" | "name" | "garmentType" | "measurementsJson" | "modelNote"
		>
	>;
}

export interface CategoriesListResponse {
	categories: Array<
		Pick<
			CatalogCategoryRecord,
			| "id"
			| "parentId"
			| "name"
			| "slug"
			| "description"
			| "imageUrl"
			| "sortOrder"
		>
	>;
}

export interface CollectionsListResponse {
	collections: Array<{
		id: string;
		name: string;
		slug: string;
		subtitle: string | null;
		bannerUrl: string | null;
		startsAt: string | null;
		endsAt: string | null;
	}>;
}

export interface CatalogService {
	listProducts(filter: CatalogFilter): Promise<ProductListResponse>;
	getProductBySlug(slug: string): Promise<ProductDetail>;
	createAdminProduct(
		input: ProductInput,
		actor: CatalogActor,
	): Promise<AdminProductWriteResponse>;
	listAdminProducts(
		filter: AdminCatalogFilter,
	): Promise<AdminProductListResponse>;
	getAdminProductById(id: string): Promise<AdminProductDetail>;
	updateAdminProduct(
		id: string,
		input: ProductAdminUpdateInput,
		actor: CatalogActor,
	): Promise<AdminProductWriteResponse>;
	updateAdminProductStatus(
		id: string,
		status: ProductStatus,
	): Promise<AdminProductStatusResponse>;
	checkSkuAvailability(
		sku: string,
		excludeProductId?: string,
	): Promise<SkuAvailabilityResponse>;
	listSizeGuides(): Promise<SizeGuidesListResponse>;
	listCategories(): Promise<CategoriesListResponse>;
	listCollections(): Promise<CollectionsListResponse>;
	getCatalogFacets(): Promise<CatalogFacetsResponse>;
	resolveVariantsByIds(
		variantIds: readonly string[],
	): Promise<CartResolvedVariant[]>;
}
