/**
 * Computes sellable stock clamped to a non-negative integer.
 */
export function computeAvailableStock(
	stockQuantity: number,
	reservedQuantity: number,
): number {
	return Math.max(0, stockQuantity - reservedQuantity);
}
