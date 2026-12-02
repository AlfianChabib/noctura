import type {
	AdminRefundsListResponse,
	AdminRefundsQuery,
	ConfirmManualRefundInput,
	ExecuteAdminRefundInput,
	ManualBankAccountInput,
	ManualBankInfoSnapshot,
	PaymentRefundDto,
	RefundActionResponse,
	RefundChannel,
	RefundStatus,
} from "@/shared/schemas/refunds";
import type { ServiceActor } from "./common";
import type { MidtransRefundRequest, MidtransRefundResult } from "./midtrans";

export interface PaymentRefundRecord {
	id: string;
	paymentId: string;
	returnRequestId: string | null;
	refundKey: string;
	refundChannel: RefundChannel;
	amountIdr: number;
	reason: string;
	status: RefundStatus;
	midtransRefundId: string | null;
	bankConfirmedAt: Date | null;
	manualBankInfo: ManualBankInfoSnapshot | null;
	initiatedBy: string | null;
	createdAt: Date;
	updatedAt: Date;
}

export interface RefundPaymentRecord {
	id: string;
	orderId: string;
	midtransOrderId: string;
	midtransTransactionId: string | null;
	paymentType: string | null;
	acquiringBank: string | null;
	grossAmountIdr: number;
	midtransStatus: string;
	settledAt: Date | null;
	createdAt: Date;
}

export interface RefundReturnRecord {
	id: string;
	rmaNumber: string;
	orderId: string;
	orderItemId: string;
	userId: string | null;
	requestType: "size_exchange" | "refund";
	reasonCode: string;
	reasonDetail: string | null;
	status: string;
	refundAmountIdr: number | null;
}

export interface RefundOrderRecord {
	id: string;
	orderNumber: string;
	paymentStatus: string;
	grandTotalIdr: number;
}

export interface RefundOrderItemRecord {
	id: string;
	subtotalIdr: number;
	productNameSnapshot: string;
}

export interface RefundHydrationMaps {
	returnsById: Map<string, { id: string; rmaNumber: string; orderId: string }>;
	ordersById: Map<
		string,
		{ id: string; orderNumber: string; paymentStatus: string }
	>;
	paymentsById: Map<
		string,
		{
			id: string;
			orderId: string;
			paymentType: string | null;
			acquiringBank: string | null;
		}
	>;
}

export interface MidtransRefundGateway {
	refundPaymentTransaction(
		input: MidtransRefundRequest,
	): Promise<MidtransRefundResult>;
}

export interface RefundRepository {
	findReturnById(returnId: string): Promise<RefundReturnRecord | null>;
	findOrderById(orderId: string): Promise<RefundOrderRecord | null>;
	findOrderItemById(orderItemId: string): Promise<RefundOrderItemRecord | null>;
	findSettledPaymentByOrderId(
		orderId: string,
	): Promise<RefundPaymentRecord | null>;
	findRefundById(refundId: string): Promise<PaymentRefundRecord | null>;
	findRefundByReturnId(returnId: string): Promise<PaymentRefundRecord | null>;
	findRefundsByReturnIds(
		returnIds: readonly string[],
	): Promise<PaymentRefundRecord[]>;
	sumConfirmedRefundsForPayment(paymentId: string): Promise<number>;
	listAdminRefunds(
		query: AdminRefundsQuery,
	): Promise<{ rows: PaymentRefundRecord[]; total: number }>;
	loadHydrationMaps(
		records: readonly PaymentRefundRecord[],
	): Promise<RefundHydrationMaps>;
	upsertCustomerManualBankInfo(params: {
		returnId: string;
		paymentId: string;
		refundKey: string;
		amountIdr: number;
		reason: string;
		bankInfo: ManualBankInfoSnapshot;
		now: Date;
	}): Promise<PaymentRefundRecord>;
	claimOnlineRefundExecution(params: {
		returnId: string;
		paymentId: string;
		refundKey: string;
		amountIdr: number;
		reason: string;
		initiatedBy: string;
		now: Date;
	}): Promise<PaymentRefundRecord>;
	finalizeOnlineRefundAttempt(params: {
		refundId: string;
		returnId: string;
		paymentId: string;
		orderId: string;
		paymentGrossAmountIdr: number;
		gatewayResult: MidtransRefundResult;
		now: Date;
	}): Promise<PaymentRefundRecord>;
	executeManualRefund(params: {
		returnId: string;
		paymentId: string;
		orderId: string;
		paymentGrossAmountIdr: number;
		refundKey: string;
		amountIdr: number;
		reason: string;
		bankInfo: ManualBankInfoSnapshot;
		initiatedBy: string;
		confirmNow: boolean;
		now: Date;
	}): Promise<PaymentRefundRecord>;
	confirmManualRefund(params: {
		refundId: string;
		proofImageUrl: string;
		transferReference?: string;
		notes?: string;
		confirmedBy: string;
		now: Date;
	}): Promise<PaymentRefundRecord>;
}

export interface RefundServiceDeps {
	repository?: RefundRepository;
	midtransGateway?: MidtransRefundGateway;
	now?: () => Date;
}

export interface RefundService {
	submitCustomerRefundBankInfo(
		returnId: string,
		input: ManualBankAccountInput,
		actor: ServiceActor,
	): Promise<PaymentRefundDto>;
	executeReturnRefund(
		returnId: string,
		input: ExecuteAdminRefundInput,
		actor: ServiceActor,
	): Promise<RefundActionResponse>;
	confirmManualRefund(
		refundId: string,
		input: ConfirmManualRefundInput,
		actor: ServiceActor,
	): Promise<RefundActionResponse>;
	listAdminRefunds(query: AdminRefundsQuery): Promise<AdminRefundsListResponse>;
	getAdminRefundById(refundId: string): Promise<PaymentRefundDto>;
}
