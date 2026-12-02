import { mapRefundRecordToSummaryDto } from "@/server/lib/refund-helpers";
import { ApiDomainError } from "@/server/middleware/error-handler";
import type { PaymentRefundRecord } from "@/server/types/refunds";
import type {
	ExchangeOutboundShipmentCreateInput,
	ReturnsExchangeShipmentRecord,
	ReturnsOrderItemRecord,
	ReturnsOrderRecord,
	ReturnsOutboundShipmentRecord,
	ReturnsRecord,
	ReturnsVariantRecord,
} from "@/server/types/returns";
import {
	evaluateReturnWindow,
	RETURN_WINDOW_DAYS,
	type ReturnWindowEvaluation,
} from "@/shared/schemas/orders";
import {
	NON_REAPPLYABLE_RMA_STATUSES,
	type ReplacementVariantOption,
	type RmaExchangeShipmentDto,
	type RmaOrderItemSnapshotDto,
	type RmaRequestDto,
	type RmaStatus,
} from "@/shared/schemas/returns";
import { computeAvailableStock } from "@/shared/utils/stock";
import { calculatePackageWeight } from "@/shared/utils/volumetric-calculator";

const BLOCKING_STATUS_SET = new Set<string>(NON_REAPPLYABLE_RMA_STATUSES);

export function defaultGenerateRmaNumber(referenceTime: Date): string {
	const yy = String(referenceTime.getUTCFullYear()).slice(-2);
	const mm = String(referenceTime.getUTCMonth() + 1).padStart(2, "0");
	const dd = String(referenceTime.getUTCDate()).padStart(2, "0");
	const suffix = crypto
		.randomUUID()
		.replace(/-/g, "")
		.slice(0, 8)
		.toUpperCase();
	return `RMA-${yy}${mm}${dd}-${suffix}`;
}

export function isBlockingRmaStatus(status: RmaStatus | string): boolean {
	return BLOCKING_STATUS_SET.has(status);
}

export function assertRmaWindowEligibility(
	order: Pick<ReturnsOrderRecord, "orderNumber" | "orderStatus">,
	outboundShipment: Pick<ReturnsOutboundShipmentRecord, "deliveredAt"> | null,
	referenceTime: Date,
): ReturnWindowEvaluation {
	if (order.orderStatus !== "delivered") {
		throw new ApiDomainError(400, {
			code: "ORDER_NOT_ELIGIBLE_FOR_RETURN",
			message: `Kebijakan retur hanya berlaku untuk pesanan berstatus Paket Tiba (delivered). Status pesanan ${order.orderNumber} saat ini: ${order.orderStatus}.`,
		});
	}

	if (!outboundShipment?.deliveredAt) {
		throw new ApiDomainError(400, {
			code: "MISSING_DELIVERY_TIMESTAMP",
			message:
				"Tanggal penerimaan paket belum tercatat sehingga kelayakan garansi H+7 tidak dapat diverifikasi.",
		});
	}

	const evaluation = evaluateReturnWindow(
		order.orderStatus,
		outboundShipment.deliveredAt,
		referenceTime,
	);

	if (!evaluation.eligible) {
		const deadlineLabel = evaluation.deadlineAt
			? evaluation.deadlineAt.toLocaleDateString("id-ID", {
					dateStyle: "long",
				})
			: `${RETURN_WINDOW_DAYS} hari`;
		throw new ApiDomainError(400, {
			code: "RETURN_WINDOW_EXPIRED",
			message: `Batas waktu pengajuan retur & tukar ukuran H+${RETURN_WINDOW_DAYS} telah berakhir pada ${deadlineLabel}. Sesuai kebijakan retur Noctura, pengajuan hanya dapat dilakukan maksimal ${RETURN_WINDOW_DAYS} hari sejak barang diterima.`,
			details: {
				deadlineAt: evaluation.deadlineAt?.toISOString() ?? null,
				returnWindowDays: RETURN_WINDOW_DAYS,
			},
		});
	}

	return evaluation;
}

export function mapVariantToReplacementOption(
	variant: ReturnsVariantRecord,
): ReplacementVariantOption {
	const availableQuantity = computeAvailableStock(
		variant.stockQuantity,
		variant.reservedQuantity,
	);
	return {
		variantId: variant.id,
		productId: variant.productId,
		sku: variant.sku,
		colorName: variant.colorName,
		colorHex: variant.colorHex,
		sizeLabel: variant.sizeLabel,
		sizeSortOrder: variant.sizeSortOrder,
		priceIdr: variant.priceIdr,
		availableQuantity,
		inStock: availableQuantity > 0,
	};
}

export function mapOrderItemToRmaSnapshot(
	item: ReturnsOrderItemRecord,
): RmaOrderItemSnapshotDto {
	return {
		id: item.id,
		variantId: item.variantId,
		skuSnapshot: item.skuSnapshot,
		productNameSnapshot: item.productNameSnapshot,
		colorSnapshot: item.colorSnapshot,
		sizeSnapshot: item.sizeSnapshot,
		unitPriceIdr: item.unitPriceIdr,
		quantity: item.quantity,
		subtotalIdr: item.subtotalIdr,
	};
}

export function mapExchangeShipmentToDto(
	shipment: ReturnsExchangeShipmentRecord,
): RmaExchangeShipmentDto {
	return {
		id: shipment.id,
		direction: shipment.direction,
		shipmentStatus: shipment.shipmentStatus,
		courierCode: shipment.courierCode,
		courierService: shipment.courierService,
		awbNumber: shipment.awbNumber,
		shippedAt: shipment.shippedAt ? shipment.shippedAt.toISOString() : null,
		deliveredAt: shipment.deliveredAt
			? shipment.deliveredAt.toISOString()
			: null,
	};
}

export function mapReturnRecordToDto(
	record: ReturnsRecord,
	relations: {
		orderNumber?: string | null;
		orderItem?: ReturnsOrderItemRecord | null;
		replacementVariant?: ReturnsVariantRecord | null;
		exchangeShipment?: ReturnsExchangeShipmentRecord | null;
		refund?: PaymentRefundRecord | null;
	} = {},
): RmaRequestDto {
	return {
		id: record.id,
		rmaNumber: record.rmaNumber,
		orderId: record.orderId,
		orderNumber: relations.orderNumber ?? null,
		orderItemId: record.orderItemId,
		userId: record.userId,
		requestType: record.requestType,
		reasonCode: record.reasonCode,
		reasonDetail: record.reasonDetail,
		replacementVariantId: record.replacementVariantId,
		replacementVariant: relations.replacementVariant
			? mapVariantToReplacementOption(relations.replacementVariant)
			: null,
		evidenceUrls: record.evidenceUrls,
		qcEvidenceUrls: record.qcEvidenceUrls ?? [],
		status: record.status,
		returnCourier: record.returnCourier,
		returnAwb: record.returnAwb,
		refundAmountIdr: record.refundAmountIdr,
		qcNotes: record.qcNotes,
		reviewedBy: record.reviewedBy,
		orderItem: relations.orderItem
			? mapOrderItemToRmaSnapshot(relations.orderItem)
			: null,
		exchangeShipment: relations.exchangeShipment
			? mapExchangeShipmentToDto(relations.exchangeShipment)
			: null,
		refund: relations.refund
			? mapRefundRecordToSummaryDto(relations.refund)
			: null,
		createdAt: record.createdAt.toISOString(),
		updatedAt: record.updatedAt.toISOString(),
	};
}

export function buildExchangeOutboundShipmentInput(params: {
	outboundShipment: ReturnsOutboundShipmentRecord;
	replacementVariant: ReturnsVariantRecord;
	courierCode?: string;
	courierService?: string;
	awbNumber?: string;
}): ExchangeOutboundShipmentCreateInput {
	const courierCode = (
		params.courierCode ?? params.outboundShipment.courierCode
	)
		.trim()
		.toLowerCase();
	const courierService = (
		params.courierService ?? params.outboundShipment.courierService
	).trim();

	const weightResult = calculatePackageWeight(
		[
			{
				weightGrams: params.replacementVariant.weightGrams,
				lengthCm: params.replacementVariant.lengthCm,
				widthCm: params.replacementVariant.widthCm,
				heightCm: params.replacementVariant.heightCm,
				quantity: 1,
			},
		],
		{
			courierCode,
			serviceCode: courierService,
		},
	);

	return {
		originSubdistrictId: params.outboundShipment.originSubdistrictId,
		destinationSubdistrictId: params.outboundShipment.destinationSubdistrictId,
		courierCode,
		courierService,
		etd: params.outboundShipment.etd,
		actualWeightGrams: weightResult.actualWeightGrams,
		volumetricWeightGrams: weightResult.volumetricWeightGrams,
		chargeableWeightGrams: weightResult.chargeableWeightGrams,
		awbNumber: params.awbNumber?.trim() || null,
	};
}
