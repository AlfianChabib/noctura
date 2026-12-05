import type { Database } from "@/db";
import type { RetryPaymentResponse } from "@/shared/schemas/payment";
import type { CheckoutActor, SnapPaymentGateway } from "./checkout";

export interface MidtransConfig {
	isProduction: boolean;
	serverKey: string;
	snapApiUrl?: string;
	coreApiBaseUrl?: string;
}

export type MidtransCancelOutcome =
	| "cancelled"
	| "not_found_on_gateway"
	| "already_finalized"
	| "failed";

export interface MidtransCancelResult {
	midtransOrderId: string;
	outcome: MidtransCancelOutcome;
	httpStatus: number | null;
	statusCode: string | null;
	message: string;
	rawResponse?: unknown;
}

export interface MidtransRefundRequest {
	midtransOrderId: string;
	refundKey: string;
	amountIdr: number;
	reason: string;
}

export type MidtransRefundOutcome =
	| "requested"
	| "confirmed"
	| "rejected"
	| "failed";

export interface MidtransRefundResult {
	midtransOrderId: string;
	refundKey: string;
	outcome: MidtransRefundOutcome;
	midtransRefundId: string | null;
	bankConfirmedAt: Date | null;
	httpStatus: number | null;
	statusCode: string | null;
	message: string;
	rawResponse?: unknown;
}

export interface MidtransServiceDeps {
	db?: Database;
	fetchFn?: typeof fetch;
	getConfig?: () => Partial<MidtransConfig>;
	now?: () => Date;
}

export interface MidtransSnapItemDetail {
	id: string;
	price: number;
	quantity: number;
	name: string;
}

export interface MidtransSnapAddress {
	first_name: string;
	last_name?: string;
	email: string;
	phone: string;
	address: string;
	city: string;
	postal_code: string;
	country_code: "IDN";
}

export interface MidtransSnapTransactionPayload {
	transaction_details: {
		order_id: string;
		gross_amount: number;
	};
	item_details: MidtransSnapItemDetail[];
	customer_details: {
		first_name: string;
		last_name?: string;
		email: string;
		phone: string;
		billing_address: MidtransSnapAddress;
		shipping_address: MidtransSnapAddress;
	};
	expiry: {
		start_time: string;
		unit: "minute";
		duration: number;
	};
}

export type MidtransCoreApiPostResult =
	| {
			ok: true;
			httpStatus: number;
			rawBody: unknown;
	  }
	| {
			ok: false;
			message: string;
	  };

export interface MidtransService extends SnapPaymentGateway {
	retryOrderPayment(
		orderId: string,
		actor: CheckoutActor,
	): Promise<RetryPaymentResponse>;
	cancelPaymentTransaction(
		midtransOrderId: string,
	): Promise<MidtransCancelResult>;
	refundPaymentTransaction(
		input: MidtransRefundRequest,
	): Promise<MidtransRefundResult>;
}
