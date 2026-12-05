import type { ReactElement } from "react";
import type {
	DsrEmailRequestType,
	DsrEmailStatus,
} from "@/emails/dsr-notification-email";
import type { OrderConfirmationItem } from "@/emails/order-confirmation-email";
import type {
	RmaEmailRequestType,
	RmaEmailStatus,
} from "@/emails/rma-status-email";
import type { ExecutionContextLike } from "@/server/types/common";
import type { PaymentSettledEvent } from "@/server/types/webhooks";
import type { SendEmailOptions, SendEmailResult } from "./email-sender";

export interface UserRegisteredEmailEvent {
	userId: string;
	email: string;
	name: string;
	verificationUrl: string;
	expiresInMinutes?: number;
	idempotencySuffix?: string;
}

export interface PasswordResetEmailEvent {
	userId: string;
	email: string;
	name: string;
	resetUrl: string;
	expiresInMinutes?: number;
}

export interface ShipmentDispatchedEmailEvent {
	orderId: string;
	orderNumber: string;
	customerEmail: string;
	customerName: string;
	courierName: string;
	courierService: string;
	awbNumber: string;
	etd?: string;
	shippedAt: Date | string;
	destinationCity: string;
	requiresLastPhoneDigits?: boolean;
}

export interface RmaStatusChangedEmailEvent {
	rmaNumber: string;
	orderId: string;
	orderNumber: string;
	customerEmail: string;
	customerName: string;
	requestType: RmaEmailRequestType;
	status: RmaEmailStatus;
	originalItemLabel: string;
	replacementItemLabel?: string;
	warehouseReturnAddress?: string;
	returnDeadlineDays?: number;
	exchangeAwbNumber?: string;
	exchangeCourierLabel?: string;
	refundAmountIdr?: number;
	refundChannelLabel?: string;
	refundReference?: string;
	decisionNotes?: string;
}

export interface DsrSubmittedEmailEvent {
	ticketId: string;
	customerEmail: string;
	customerName: string;
	requestType: DsrEmailRequestType;
	status?: DsrEmailStatus;
	submittedAt: Date | string;
	slaDeadlineAt: Date | string;
	slaHours?: number;
	resolutionNotes?: string;
}

export interface OrderConfirmationData {
	orderId: string;
	orderNumber: string;
	customerEmail: string;
	customerName: string;
	paidAt: string;
	paymentMethodLabel: string;
	items: OrderConfirmationItem[];
	subtotalIdr: number;
	discountIdr: number;
	voucherCode?: string;
	shippingCostIdr: number;
	courierLabel: string;
	grandTotalIdr: number;
	shippingAddress: {
		recipientName: string;
		recipientPhone: string;
		addressLine: string;
		subdistrictName: string;
		districtName: string;
		cityName: string;
		provinceName: string;
		postalCode: string;
	};
}

export interface EmailOrchestratorRepository {
	findOrderConfirmationData(
		orderId: string,
	): Promise<OrderConfirmationData | null>;
}

export interface EmailOrchestratorDeps {
	repository?: EmailOrchestratorRepository;
	sendEmail?: (options: SendEmailOptions) => Promise<SendEmailResult>;
	renderEmail?: (element: ReactElement) => Promise<{
		html: string;
		text: string;
	}>;
	getAppBaseUrl?: () => string;
	logger?: Pick<Console, "warn" | "error">;
}

export interface EmailOrchestrator {
	onUserRegistered(
		event: UserRegisteredEmailEvent,
		executionCtx?: ExecutionContextLike,
	): Promise<void>;
	onPasswordResetRequested(
		event: PasswordResetEmailEvent,
		executionCtx?: ExecutionContextLike,
	): Promise<void>;
	onPaymentSettled(
		event: PaymentSettledEvent,
		executionCtx?: ExecutionContextLike,
	): Promise<void>;
	onShipmentDispatched(
		event: ShipmentDispatchedEmailEvent,
		executionCtx?: ExecutionContextLike,
	): Promise<void>;
	onRmaStatusChanged(
		event: RmaStatusChangedEmailEvent,
		executionCtx?: ExecutionContextLike,
	): Promise<void>;
	onDsrSubmitted(
		event: DsrSubmittedEmailEvent,
		executionCtx?: ExecutionContextLike,
	): Promise<void>;
}
