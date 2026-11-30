import { asc, eq, inArray, sql } from "drizzle-orm";
import { productVariants, stockMovements } from "@/db/schema/catalog";
import { orderItems, type orders, vouchers } from "@/db/schema/orders";
import type { DatabaseTransaction } from "@/server/types/common";

type OrderMutationTarget = Pick<
	typeof orders.$inferSelect,
	"id" | "orderNumber" | "userId" | "voucherId"
>;
type OrderItemRow = typeof orderItems.$inferSelect;

export interface ReleaseOrderStockEntry {
	order: OrderMutationTarget;
	notes: string;
	items?: readonly OrderItemRow[];
	actorId?: string | null;
}

export interface ReleaseOrderStockResult {
	releasedUnits: number;
	releasedUnitsByOrderId: Map<string, number>;
}

export async function lockProductVariantsAscending(
	tx: DatabaseTransaction,
	variantIds: readonly string[],
): Promise<void> {
	const sortedIds = Array.from(new Set(variantIds)).sort();
	if (sortedIds.length === 0) {
		return;
	}

	await tx
		.select({ id: productVariants.id })
		.from(productVariants)
		.where(inArray(productVariants.id, sortedIds))
		.orderBy(asc(productVariants.id))
		.for("update");
}

export async function commitOrderStockReservation(
	tx: DatabaseTransaction,
	params: {
		order: Pick<OrderMutationTarget, "id" | "orderNumber" | "userId">;
		referenceTime: Date;
	},
): Promise<void> {
	const items = await tx
		.select()
		.from(orderItems)
		.where(eq(orderItems.orderId, params.order.id));

	if (items.length === 0) {
		return;
	}

	await lockProductVariantsAscending(
		tx,
		items.map((item) => item.variantId),
	);

	for (const item of items) {
		await tx
			.update(productVariants)
			.set({
				stockQuantity: sql`${productVariants.stockQuantity} - ${item.quantity}`,
				reservedQuantity: sql`${productVariants.reservedQuantity} - ${item.quantity}`,
				updatedAt: params.referenceTime,
			})
			.where(eq(productVariants.id, item.variantId));
	}

	await tx.insert(stockMovements).values(
		items.map((item) => ({
			variantId: item.variantId,
			movementType: "commit" as const,
			quantityDelta: -item.quantity,
			referenceType: "order",
			referenceId: params.order.id,
			actorId: params.order.userId,
			notes: `Committed on settlement (${params.order.orderNumber})`,
			createdAt: params.referenceTime,
		})),
	);
}

export async function releaseOrderStockBatch(
	tx: DatabaseTransaction,
	entries: readonly ReleaseOrderStockEntry[],
	options: {
		referenceTime: Date;
		defaultActorId?: string | null;
	},
): Promise<ReleaseOrderStockResult> {
	const releasedUnitsByOrderId = new Map<string, number>();
	if (entries.length === 0) {
		return { releasedUnits: 0, releasedUnitsByOrderId };
	}

	const entriesNeedingItems = entries.filter((entry) => !entry.items);
	const loadedItemsByOrderId = new Map<string, OrderItemRow[]>();

	if (entriesNeedingItems.length > 0) {
		const orderIds = entriesNeedingItems.map((entry) => entry.order.id);
		const fetchedItems = await tx
			.select()
			.from(orderItems)
			.where(inArray(orderItems.orderId, orderIds));

		for (const item of fetchedItems) {
			const bucket = loadedItemsByOrderId.get(item.orderId);
			if (bucket) {
				bucket.push(item);
			} else {
				loadedItemsByOrderId.set(item.orderId, [item]);
			}
		}
	}

	const releaseQtyByVariantId = new Map<string, number>();
	const movementValues: Array<typeof stockMovements.$inferInsert> = [];
	let totalReleasedUnits = 0;

	for (const entry of entries) {
		const items = entry.items ?? loadedItemsByOrderId.get(entry.order.id) ?? [];
		const actorId =
			entry.actorId !== undefined
				? entry.actorId
				: (options.defaultActorId ?? null);

		let orderUnits = 0;
		for (const item of items) {
			orderUnits += item.quantity;
			totalReleasedUnits += item.quantity;
			releaseQtyByVariantId.set(
				item.variantId,
				(releaseQtyByVariantId.get(item.variantId) ?? 0) + item.quantity,
			);
			movementValues.push({
				variantId: item.variantId,
				movementType: "release",
				quantityDelta: item.quantity,
				referenceType: "order",
				referenceId: entry.order.id,
				actorId,
				notes: entry.notes,
				createdAt: options.referenceTime,
			});
		}
		releasedUnitsByOrderId.set(entry.order.id, orderUnits);
	}

	const sortedVariantIds = Array.from(releaseQtyByVariantId.keys()).sort();
	if (sortedVariantIds.length > 0) {
		await lockProductVariantsAscending(tx, sortedVariantIds);

		for (const variantId of sortedVariantIds) {
			const qty = releaseQtyByVariantId.get(variantId) ?? 0;
			if (qty <= 0) continue;

			await tx
				.update(productVariants)
				.set({
					reservedQuantity: sql`${productVariants.reservedQuantity} - ${qty}`,
					updatedAt: options.referenceTime,
				})
				.where(eq(productVariants.id, variantId));
		}

		await tx.insert(stockMovements).values(movementValues);
	}

	const voucherReleaseCounts = new Map<string, number>();
	for (const entry of entries) {
		if (!entry.order.voucherId) continue;
		voucherReleaseCounts.set(
			entry.order.voucherId,
			(voucherReleaseCounts.get(entry.order.voucherId) ?? 0) + 1,
		);
	}

	const sortedVoucherIds = Array.from(voucherReleaseCounts.keys()).sort();
	for (const voucherId of sortedVoucherIds) {
		const count = voucherReleaseCounts.get(voucherId) ?? 0;
		if (count <= 0) continue;

		await tx
			.update(vouchers)
			.set({
				usedCount: sql`GREATEST(0, ${vouchers.usedCount} - ${count})`,
				updatedAt: options.referenceTime,
			})
			.where(eq(vouchers.id, voucherId));
	}

	return {
		releasedUnits: totalReleasedUnits,
		releasedUnitsByOrderId,
	};
}
