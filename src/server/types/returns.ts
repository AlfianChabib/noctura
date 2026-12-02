import type { ShippingAddressSnapshot } from "@/db/schema/orders";
import type { emailOrchestrator } from "@/server/services/email/email-orchestrator";
import type {
	AdminReturnsListResponse,
	AdminReturnsQuery,
	CreateRmaRequestInput,
	OrderReturnsContextResponse,
	QcRmaInspectionInput,
	ReviewRmaRequestInput,
	RmaActionResponse,
	RmaReasonCode,
	RmaRequestDto,
	RmaRequestType,
	RmaStatus,
	ShipBackRmaInput,
} from "@/shared/schemas/returns";
import type {
	ShipmentDirection,
	ShipmentStatus,
} from "@/shared/schemas/tracking";
import type { ServiceActor } from "./common";
import type { PaymentRefundRecord, RefundPaymentRecord } from "./refunds";

export interface ReturnsOrderRecord {
	id: string;
	orderNumber: string;
	userId: string | null;
	orderStatus: string;
	shippingAddressSnapshot: ShippingAddressSnapshot;
}

export interface ReturnsOutboundShipmentRecord {
	id: string;
	orderId: string;
	originSubdistrictId: number;
	destinationSubdistrictId: number;
	courierCode: string;
	courierService: string;
	etd: string | null;
	deliveredAt: Date | null;
}

export interface ReturnsOrderItemRecord {
	id: string;
	orderId: string;
	variantId: string;
	skuSnapshot: string;
	productNameSnapshot: string;
	colorSnapshot: string;
	sizeSnapshot: string;
	unitPriceIdr: number;
	quantity: number;
	subtotalIdr: number;
}

export interface ReturnsVariantRecord {
	id: string;
	productId: string;
	sku: string;
	colorName: string;
	colorHex: string;
	sizeLabel: string;
	sizeSortOrder: number;
	priceIdr: number;
	stockQuantity: number;
	reservedQuantity: number;
	weightGrams: number;
	lengthCm: number;
	widthCm: number;
	heightCm: number;
	isActive: boolean;
}

export interface ReturnsExchangeShipmentRecord {
	id: string;
	returnRequestId: string | null;
	direction: ShipmentDirection;
	shipmentStatus: ShipmentStatus;
	courierCode: string;
	courierService: string;
	awbNumber: string | null;
	shippedAt: Date | null;
	deliveredAt: Date | null;
}

export interface ReturnsRecord {
	id: string;
	rmaNumber: string;
	orderId: string;
	orderItemId: string;
	userId: string | null;
	requestType: RmaRequestType;
	reasonCode: RmaReasonCode;
	reasonDetail: string | null;
	replacementVariantId: string | null;
	evidenceUrls: string[];
	qcEvidenceUrls?: string[];
	status: RmaStatus;
	returnCourier: string | null;
	returnAwb: string | null;
	refundAmountIdr: number | null;
	qcNotes: string | null;
	reviewedBy: string | null;
	createdAt: Date;
	updatedAt: Date;
}

export interface CreateReturnRequestPersistenceInput {
	rmaNumber: string;
	orderId: string;
	orderItemId: string;
	userId: string;
	requestType: RmaRequestType;
	reasonCode: RmaReasonCode;
	reasonDetail: string | null;
	replacementVariantId: string | null;
	evidenceUrls: string[];
	refundAmountIdr: number | null;
	now: Date;
}

export interface ExchangeOutboundShipmentCreateInput {
	originSubdistrictId: number;
	destinationSubdistrictId: number;
	courierCode: string;
	courierService: string;
	etd: string | null;
	actualWeightGrams: number;
	volumetricWeightGrams: number;
	chargeableWeightGrams: number;
	awbNumber: string | null;
}

export interface ReturnsRepository {
	findOrderById(orderId: string): Promise<ReturnsOrderRecord | null>;
	findOrdersByIds(
		orderIds: readonly string[],
	): Promise<Array<{ id: string; orderNumber: string }>>;
	findOutboundShipmentByOrderId(
		orderId: string,
	): Promise<ReturnsOutboundShipmentRecord | null>;
	findOrderItemsByOrderId(orderId: string): Promise<ReturnsOrderItemRecord[]>;
	findOrderItemsByIds(
		orderItemIds: readonly string[],
	): Promise<ReturnsOrderItemRecord[]>;
	findOrderItemById(
		orderItemId: string,
	): Promise<ReturnsOrderItemRecord | null>;
	findVariantsByIds(
		variantIds: readonly string[],
	): Promise<ReturnsVariantRecord[]>;
	findSiblingVariantsByProductIds(
		productIds: readonly string[],
	): Promise<ReturnsVariantRecord[]>;
	findReturnById(returnId: string): Promise<ReturnsRecord | null>;
	findReturnsByOrderId(orderId: string): Promise<ReturnsRecord[]>;
	findExchangeShipmentsByReturnIds(
		returnIds: readonly string[],
	): Promise<ReturnsExchangeShipmentRecord[]>;
	findRefundsByReturnIds?(
		returnIds: readonly string[],
	): Promise<PaymentRefundRecord[]>;
	findSettledPaymentByOrderId?(
		orderId: string,
	): Promise<RefundPaymentRecord | null>;
	findOrderEmailContext?(orderId: string): Promise<{
		orderNumber: string;
		customerEmail: string;
		customerName: string;
	} | null>;
	listAdminReturns(query: AdminReturnsQuery): Promise<{
		rows: ReturnsRecord[];
		total: number;
		countsByStatus?: Array<{ status: RmaStatus; total: number }>;
	}>;
	createReturnRequest(
		input: CreateReturnRequestPersistenceInput,
	): Promise<ReturnsRecord>;
	updateShipBack(params: {
		returnId: string;
		returnCourier: string;
		returnAwb: string;
		now: Date;
	}): Promise<ReturnsRecord>;
	switchExchangeToRefund(params: {
		returnId: string;
		refundAmountIdr: number;
		now: Date;
	}): Promise<ReturnsRecord>;
	approveReturnWithSoftReserve(params: {
		returnId: string;
		reviewerId: string;
		notes: string | null;
		now: Date;
	}): Promise<ReturnsRecord>;
	rejectReturnRequest(params: {
		returnId: string;
		reviewerId: string;
		notes: string;
		now: Date;
	}): Promise<ReturnsRecord>;
	completeQcInspection(params: {
		returnId: string;
		reviewerId: string;
		qcResult: "qc_passed" | "qc_failed";
		qcNotes: string | null;
		qcEvidenceUrls?: string[];
		restockReturnedItem: boolean;
		exchangeShipmentInput?: ExchangeOutboundShipmentCreateInput;
		now: Date;
	}): Promise<{
		returnRecord: ReturnsRecord;
		exchangeShipment: ReturnsExchangeShipmentRecord | null;
	}>;
}

export interface ReturnsServiceDeps {
	repository?: ReturnsRepository;
	emailOrchestrator?: Pick<typeof emailOrchestrator, "onRmaStatusChanged">;
	now?: () => Date;
	generateRmaNumber?: (referenceTime: Date) => string;
}

export interface ReturnsService {
	getOrderReturnsContext(
		orderId: string,
		actor: ServiceActor,
	): Promise<OrderReturnsContextResponse>;
	submitReturnRequest(
		orderId: string,
		input: CreateRmaRequestInput,
		actor: ServiceActor,
	): Promise<RmaActionResponse>;
	submitShipBack(
		returnId: string,
		input: ShipBackRmaInput,
		actor: ServiceActor,
	): Promise<RmaActionResponse>;
	switchExchangeToRefund(
		returnId: string,
		actor: ServiceActor,
	): Promise<RmaActionResponse>;
	listAdminReturns(query: AdminReturnsQuery): Promise<AdminReturnsListResponse>;
	getAdminReturnById(returnId: string): Promise<RmaRequestDto>;
	reviewReturnRequest(
		returnId: string,
		input: ReviewRmaRequestInput,
		actor: ServiceActor,
	): Promise<RmaActionResponse>;
	completeQcInspection(
		returnId: string,
		input: QcRmaInspectionInput,
		actor: ServiceActor,
	): Promise<RmaActionResponse>;
}
