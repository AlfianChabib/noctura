import { eq } from "drizzle-orm";
import type { Database } from "@/db";
import { payments, type shipments } from "@/db/schema/logistics";
import type { orderItems, orders } from "@/db/schema/orders";
import { ApiDomainError } from "@/server/middleware/error-handler";
import type {
	CheckoutActor,
	SnapPaymentRequest,
	SnapPaymentResult,
} from "@/server/types/checkout";
import type {
	CheckoutOrderItemResponse,
	CheckoutPaymentResponse,
	CheckoutShipmentResponse,
} from "@/shared/schemas/checkout";
import {
	MAX_QUOTE_ITEM_QUANTITY,
	MAX_QUOTE_ITEMS,
} from "@/shared/schemas/shipping";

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
