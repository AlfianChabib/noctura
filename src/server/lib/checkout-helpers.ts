import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type { Database } from "@/db";
import { productMedia, products, productVariants } from "@/db/schema/catalog";
import { payments, shipments } from "@/db/schema/logistics";
import { orderItems, type orders } from "@/db/schema/orders";
import { ApiDomainError } from "@/server/middleware/error-handler";
import type {
	CheckoutActor,
	SnapPaymentRequest,
	SnapPaymentResult,
} from "@/server/types/checkout";
import type {
	CheckoutOrderItemResponse,
	CheckoutOrderResponse,
	CheckoutPaymentResponse,
	CheckoutShipmentResponse,
} from "@/shared/schemas/checkout";
import {
	MAX_QUOTE_ITEM_QUANTITY,
	MAX_QUOTE_ITEMS,
} from "@/shared/schemas/shipping";
import {
	buildProductMediaLookup,
	resolveVariantMediaUrl,
} from "@/shared/utils/catalog-aggregation";

export function defaultGenerateOrderNumber(referenceTime: Date): string {
	const yy = String(referenceTime.getUTCFullYear()).slice(-2);
	const mm = String(referenceTime.getUTCMonth() + 1).padStart(2, "0");
	const dd = String(referenceTime.getUTCDate()).padStart(2, "0");
	const randomSuffix = crypto
		.randomUUID()
		.replace(/-/g, "")
		.slice(0, 8)
		.toUpperCase();
	return `INV-${yy}${mm}${dd}-${randomSuffix}`;
}

export function aggregateCheckoutItems(
	rawItems: ReadonlyArray<{ variantId: string; quantity: number }>,
): {
	items: Array<{ variantId: string; quantity: number }>;
	quantityByVariantId: Map<string, number>;
	sortedVariantIds: string[];
} {
	const quantityByVariantId = new Map<string, number>();
	for (const item of rawItems) {
		const nextQty =
			(quantityByVariantId.get(item.variantId) ?? 0) + item.quantity;
		if (nextQty > MAX_QUOTE_ITEM_QUANTITY) {
			throw new ApiDomainError(400, {
				code: "MAX_ITEM_QUANTITY_EXCEEDED",
				message: `Kuantitas varian melebihi batas maksimal ${MAX_QUOTE_ITEM_QUANTITY} pcs per pesanan.`,
			});
		}
		quantityByVariantId.set(item.variantId, nextQty);
	}

	if (quantityByVariantId.size === 0) {
		throw new ApiDomainError(400, {
			code: "EMPTY_CART",
			message: "Keranjang belanja Anda kosong.",
		});
	}

	if (quantityByVariantId.size > MAX_QUOTE_ITEMS) {
		throw new ApiDomainError(400, {
			code: "MAX_ITEMS_EXCEEDED",
			message: `Maksimal ${MAX_QUOTE_ITEMS} varian berbeda dalam satu checkout.`,
		});
	}

	const sortedVariantIds = Array.from(quantityByVariantId.keys()).sort();
	const items = sortedVariantIds.map((variantId) => ({
		variantId,
		quantity: quantityByVariantId.get(variantId) ?? 1,
	}));

	return {
		items,
		quantityByVariantId,
		sortedVariantIds,
	};
}

export function mapOrderItemRow(
	row: typeof orderItems.$inferSelect,
): CheckoutOrderItemResponse {
	return {
		id: row.id,
		variantId: row.variantId,
		skuSnapshot: row.skuSnapshot,
		productNameSnapshot: row.productNameSnapshot,
		colorSnapshot: row.colorSnapshot,
		sizeSnapshot: row.sizeSnapshot,
		unitPriceIdr: row.unitPriceIdr,
		quantity: row.quantity,
		subtotalIdr: row.subtotalIdr,
		weightGramsSnapshot: row.weightGramsSnapshot,
		dimensionsCmSnapshot: row.dimensionsCmSnapshot,
		imageUrl: null,
		productSlug: null,
	};
}

export function mapEnrichedOrderItemRow(
	row: typeof orderItems.$inferSelect,
	meta: {
		imageUrl: string | null;
		productSlug: string | null;
		colorHex?: string | null;
	},
): CheckoutOrderItemResponse {
	return {
		...mapOrderItemRow(row),
		imageUrl: meta.imageUrl,
		productSlug: meta.productSlug,
		colorHex: meta.colorHex ?? null,
	};
}

export function mapShipmentRow(
	row: typeof shipments.$inferSelect,
): CheckoutShipmentResponse {
	return {
		id: row.id,
		direction: row.direction,
		shipmentStatus: row.shipmentStatus,
		originSubdistrictId: row.originSubdistrictId,
		destinationSubdistrictId: row.destinationSubdistrictId,
		courierCode: row.courierCode,
		courierService: row.courierService,
		etd: row.etd,
		actualWeightGrams: row.actualWeightGrams,
		volumetricWeightGrams: row.volumetricWeightGrams,
		chargeableWeightGrams: row.chargeableWeightGrams,
		shippingCostIdr: row.shippingCostIdr,
		awbNumber: row.awbNumber,
		shippedAt: row.shippedAt ? row.shippedAt.toISOString() : null,
		deliveredAt: row.deliveredAt ? row.deliveredAt.toISOString() : null,
	};
}

export function mapPaymentRow(
	row: typeof payments.$inferSelect,
): CheckoutPaymentResponse {
	return {
		id: row.id,
		midtransOrderId: row.midtransOrderId,
		snapToken: row.snapToken,
		snapRedirectUrl: row.snapRedirectUrl,
		grossAmountIdr: row.grossAmountIdr,
		midtransStatus: row.midtransStatus,
		expiresAt: row.expiresAt.toISOString(),
		paymentType: row.paymentType,
		acquiringBank: row.acquiringBank,
		vaNumber: row.vaNumber,
		settledAt: row.settledAt ? row.settledAt.toISOString() : null,
	};
}

export function buildSnapPaymentRequest(params: {
	order: Pick<
		typeof orders.$inferSelect,
		| "id"
		| "orderNumber"
		| "grandTotalIdr"
		| "subtotalIdr"
		| "discountIdr"
		| "shippingCostIdr"
		| "customerEmailSnapshot"
		| "shippingAddressSnapshot"
	>;
	items: ReadonlyArray<{
		variantId: string;
		skuSnapshot: string;
		productNameSnapshot: string;
		unitPriceIdr: number;
		quantity: number;
	}>;
	actor: Pick<CheckoutActor, "name" | "phone">;
	attempt: number;
	reservedUntil: Date;
}): SnapPaymentRequest {
	const { order, items, actor, attempt, reservedUntil } = params;
	const address = order.shippingAddressSnapshot;

	return {
		orderId: order.id,
		orderNumber: order.orderNumber,
		attempt,
		grandTotalIdr: order.grandTotalIdr,
		subtotalIdr: order.subtotalIdr,
		discountIdr: order.discountIdr,
		shippingCostIdr: order.shippingCostIdr,
		items: items.map((item) => ({
			variantId: item.variantId,
			sku: item.skuSnapshot,
			name: item.productNameSnapshot,
			unitPriceIdr: item.unitPriceIdr,
			quantity: item.quantity,
		})),
		customer: {
			name: actor.name?.trim() || address.recipientName,
			email: order.customerEmailSnapshot,
			phone: actor.phone?.trim() || address.recipientPhone,
			shippingAddress: address,
		},
		reservedUntil,
	};
}

export async function persistSnapPayment(
	database: Database,
	params: {
		orderId: string;
		grossAmountIdr: number;
		snapResult: SnapPaymentResult;
	},
): Promise<{ payment: CheckoutPaymentResponse | null; inserted: boolean }> {
	const { orderId, grossAmountIdr, snapResult } = params;

	const [insertedPayment] = await database
		.insert(payments)
		.values({
			orderId,
			midtransOrderId: snapResult.midtransOrderId,
			snapToken: snapResult.snapToken,
			snapRedirectUrl: snapResult.snapRedirectUrl,
			grossAmountIdr,
			midtransStatus: "initiated",
			expiresAt: snapResult.expiresAt,
			rawResponse: snapResult.rawResponse ?? null,
		})
		.onConflictDoNothing({ target: payments.midtransOrderId })
		.returning();

	if (insertedPayment) {
		return {
			payment: mapPaymentRow(insertedPayment),
			inserted: true,
		};
	}

	const [existingPayment] = await database
		.select()
		.from(payments)
		.where(eq(payments.midtransOrderId, snapResult.midtransOrderId))
		.limit(1);

	return {
		payment: existingPayment ? mapPaymentRow(existingPayment) : null,
		inserted: false,
	};
}

async function enrichOrderItemsWithMedia(
	database: Database,
	itemRows: ReadonlyArray<typeof orderItems.$inferSelect>,
): Promise<CheckoutOrderItemResponse[]> {
	if (itemRows.length === 0) {
		return [];
	}

	const variantIds = Array.from(new Set(itemRows.map((row) => row.variantId)));
	const variantProductRows = await database
		.select({
			variantId: productVariants.id,
			productId: productVariants.productId,
			colorName: productVariants.colorName,
			colorHex: productVariants.colorHex,
			productSlug: products.slug,
		})
		.from(productVariants)
		.innerJoin(products, eq(products.id, productVariants.productId))
		.where(inArray(productVariants.id, variantIds));

	const variantMetaById = new Map(
		variantProductRows.map((row) => [row.variantId, row]),
	);
	const productIds = Array.from(
		new Set(variantProductRows.map((row) => row.productId)),
	);

	const mediaRows =
		productIds.length > 0
			? await database
					.select({
						productId: productMedia.productId,
						colorName: productMedia.colorName,
						url: productMedia.url,
					})
					.from(productMedia)
					.where(
						and(
							inArray(productMedia.productId, productIds),
							eq(productMedia.mediaType, "image"),
						),
					)
					.orderBy(desc(productMedia.isPrimary), asc(productMedia.sortOrder))
			: [];

	const mediaLookup = buildProductMediaLookup(mediaRows);

	return itemRows.map((row) => {
		const variantMeta = variantMetaById.get(row.variantId);
		const imageUrl = variantMeta
			? resolveVariantMediaUrl(
					mediaLookup,
					variantMeta.productId,
					row.colorSnapshot || variantMeta.colorName,
				)
			: null;

		return mapEnrichedOrderItemRow(row, {
			imageUrl,
			productSlug: variantMeta?.productSlug ?? null,
			colorHex: variantMeta?.colorHex ?? null,
		});
	});
}

function buildOrderResponseDto(
	orderRow: typeof orders.$inferSelect,
	items: CheckoutOrderItemResponse[],
	outboundShipment: typeof shipments.$inferSelect | undefined,
	latestPayment: typeof payments.$inferSelect | undefined,
): CheckoutOrderResponse {
	if (!outboundShipment) {
		throw new HTTPException(500, {
			message: "Data pengiriman pesanan tidak ditemukan.",
		});
	}

	return {
		id: orderRow.id,
		orderNumber: orderRow.orderNumber,
		idempotencyKey: orderRow.idempotencyKey ?? "",
		userId: orderRow.userId,
		orderStatus: orderRow.orderStatus,
		paymentStatus: orderRow.paymentStatus,
		subtotalIdr: orderRow.subtotalIdr,
		discountIdr: orderRow.discountIdr,
		shippingCostIdr: orderRow.shippingCostIdr,
		grandTotalIdr: orderRow.grandTotalIdr,
		voucherId: orderRow.voucherId,
		voucherCodeSnapshot: orderRow.voucherCodeSnapshot,
		customerEmailSnapshot: orderRow.customerEmailSnapshot,
		shippingAddressSnapshot: orderRow.shippingAddressSnapshot,
		customerNotes: orderRow.customerNotes,
		reservedUntil: orderRow.reservedUntil.toISOString(),
		paidAt: orderRow.paidAt ? orderRow.paidAt.toISOString() : null,
		completedAt: orderRow.completedAt
			? orderRow.completedAt.toISOString()
			: null,
		cancelledAt: orderRow.cancelledAt
			? orderRow.cancelledAt.toISOString()
			: null,
		cancelReason: orderRow.cancelReason ?? null,
		createdAt: orderRow.createdAt.toISOString(),
		items,
		shipment: mapShipmentRow(outboundShipment),
		payment: latestPayment ? mapPaymentRow(latestPayment) : null,
	};
}

export async function hydrateCheckoutOrderResponse(
	database: Database,
	orderRow: typeof orders.$inferSelect,
): Promise<CheckoutOrderResponse> {
	const [itemRows, shipmentRows, paymentRows] = await Promise.all([
		database
			.select()
			.from(orderItems)
			.where(eq(orderItems.orderId, orderRow.id)),
		database
			.select()
			.from(shipments)
			.where(
				and(
					eq(shipments.orderId, orderRow.id),
					eq(shipments.direction, "outbound"),
				),
			)
			.orderBy(asc(shipments.createdAt))
			.limit(1),
		database
			.select()
			.from(payments)
			.where(eq(payments.orderId, orderRow.id))
			.orderBy(desc(payments.createdAt))
			.limit(1),
	]);

	const enrichedItems = await enrichOrderItemsWithMedia(database, itemRows);
	return buildOrderResponseDto(
		orderRow,
		enrichedItems,
		shipmentRows[0],
		paymentRows[0],
	);
}

export async function hydrateOrderCollection(
	database: Database,
	orderRows: ReadonlyArray<typeof orders.$inferSelect>,
): Promise<CheckoutOrderResponse[]> {
	if (orderRows.length === 0) {
		return [];
	}

	const orderIds = orderRows.map((row) => row.id);
	const [itemRows, shipmentRows, paymentRows] = await Promise.all([
		database
			.select()
			.from(orderItems)
			.where(inArray(orderItems.orderId, orderIds)),
		database
			.select()
			.from(shipments)
			.where(
				and(
					inArray(shipments.orderId, orderIds),
					eq(shipments.direction, "outbound"),
				),
			)
			.orderBy(asc(shipments.createdAt)),
		database
			.select()
			.from(payments)
			.where(inArray(payments.orderId, orderIds))
			.orderBy(desc(payments.createdAt)),
	]);

	const enrichedItems = await enrichOrderItemsWithMedia(database, itemRows);

	const itemsByOrderId = new Map<string, CheckoutOrderItemResponse[]>();
	for (let i = 0; i < itemRows.length; i += 1) {
		const raw = itemRows[i];
		const enriched = enrichedItems[i];
		if (!raw || !enriched) continue;
		const bucket = itemsByOrderId.get(raw.orderId) ?? [];
		bucket.push(enriched);
		itemsByOrderId.set(raw.orderId, bucket);
	}

	const shipmentByOrderId = new Map<string, typeof shipments.$inferSelect>();
	for (const shipment of shipmentRows) {
		if (!shipmentByOrderId.has(shipment.orderId)) {
			shipmentByOrderId.set(shipment.orderId, shipment);
		}
	}

	const paymentByOrderId = new Map<string, typeof payments.$inferSelect>();
	for (const payment of paymentRows) {
		if (!paymentByOrderId.has(payment.orderId)) {
			paymentByOrderId.set(payment.orderId, payment);
		}
	}

	return orderRows.map((orderRow) =>
		buildOrderResponseDto(
			orderRow,
			itemsByOrderId.get(orderRow.id) ?? [],
			shipmentByOrderId.get(orderRow.id),
			paymentByOrderId.get(orderRow.id),
		),
	);
}
