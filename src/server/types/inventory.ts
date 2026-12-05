import type { Database } from "@/db";
import type {
	products,
	productVariants,
	stockMovements,
} from "@/db/schema/catalog";
import type {
	InventoryFilter,
	StockAdjustmentInput,
	StockMovementFilter,
} from "@/shared/schemas/inventory";
import type { PaginationMeta } from "@/shared/types/pagination";
import type { ServiceActor } from "./common";

export type InventoryActor = ServiceActor;

export interface InventoryServiceDeps {
	db?: Database;
}

export type AdjustedVariantDto = Omit<
	typeof productVariants.$inferSelect,
	"createdAt" | "updatedAt"
> & {
	availableQuantity: number;
	createdAt: string;
	updatedAt: string;
};

export type CreatedStockMovementDto = Omit<
	typeof stockMovements.$inferSelect,
	"createdAt"
> & {
	createdAt: string;
};

export interface StockAdjustmentResult {
	variant: AdjustedVariantDto;
	movement: CreatedStockMovementDto;
}

export interface InventoryVariantListItem {
	id: string;
	productId: string;
	productName: string;
	productSlug: string;
	productStatus: typeof products.$inferSelect.status;
	sku: string;
	colorName: string;
	colorHex: string;
	sizeLabel: string;
	priceIdr: number;
	stockQuantity: number;
	reservedQuantity: number;
	weightGrams: number;
	isActive: boolean;
	availableQuantity: number;
	updatedAt: string;
}

export interface InventorySummary {
	totalVariants: number;
	outOfStockCount: number;
	lowStockCount: number;
	inStockCount: number;
	totalPhysicalUnits: number;
	totalReservedUnits: number;
	totalAvailableUnits: number;
}

export interface InventoryListResponse {
	items: InventoryVariantListItem[];
	pagination: PaginationMeta;
	summary: InventorySummary;
}

export interface StockMovementListItem {
	id: string;
	variantId: string;
	productName: string;
	sku: string;
	colorName: string;
	sizeLabel: string;
	movementType: typeof stockMovements.$inferSelect.movementType;
	quantityDelta: number;
	referenceType: string;
	referenceId: string | null;
	actorId: string | null;
	actorName: string | null;
	actorEmail: string | null;
	notes: string | null;
	createdAt: string;
}

export interface StockMovementListResponse {
	items: StockMovementListItem[];
	pagination: PaginationMeta;
}

export interface InventoryService {
	adjustStock(
		input: StockAdjustmentInput,
		actor: InventoryActor,
	): Promise<StockAdjustmentResult>;
	listInventory(filter: InventoryFilter): Promise<InventoryListResponse>;
	listStockMovements(
		filter: StockMovementFilter,
	): Promise<StockMovementListResponse>;
}
