import type { Database } from "@/db";
import type {
	MidtransWebhookPayload,
	MidtransWebhookResponse,
} from "@/shared/schemas/payment";

export interface MidtransSignatureKeysConfig {
	currentKey?: string;
	previousKey?: string;
	legacySecretKey?: string;
}

export interface PaymentSettledEvent {
	orderId: string;
	orderNumber: string;
	paymentId: string;
	midtransOrderId: string;
	customerEmail: string;
	grandTotalIdr: number;
	paidAt: Date;
}

export interface WebhookHandlerServiceDeps {
	db?: Database;
	getSignatureKeys?: () => MidtransSignatureKeysConfig;
	now?: () => Date;
	onPaymentSettled?: (event: PaymentSettledEvent) => Promise<void> | void;
}

export interface WebhookHandlerService {
	handleMidtransNotification(
		payload: MidtransWebhookPayload,
	): Promise<MidtransWebhookResponse>;
}
