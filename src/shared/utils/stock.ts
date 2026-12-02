export const LOW_STOCK_THRESHOLD = 5;

export type StockAvailabilityStatus = "out_of_stock" | "low_stock" | "in_stock";

/**
 * Computes sellable stock clamped to a non-negative integer.
 */
export function computeAvailableStock(
	stockQuantity: number,
	reservedQuantity: number,
): number {
	return Math.max(0, stockQuantity - reservedQuantity);
}

/**
 * Classifies sellable stock into out-of-stock (<= 0), low-stock (< 5), or in-stock (>= 5).
 */
export function getStockAvailabilityStatus(
	availableQuantity: number,
): StockAvailabilityStatus {
	if (availableQuantity <= 0) {
		return "out_of_stock";
	}
	if (availableQuantity < LOW_STOCK_THRESHOLD) {
		return "low_stock";
	}
	return "in_stock";
}
