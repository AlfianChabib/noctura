import type { Database } from "@/db";
import type { RetryPaymentResponse } from "@/shared/schemas/payment";
import type { CheckoutActor, SnapPaymentGateway } from "./checkout";

export interface MidtransConfig {
	isProduction: boolean;
	serverKey: string;
	snapApiUrl?: string;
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

export interface MidtransService extends SnapPaymentGateway {
	retryOrderPayment(
		orderId: string,
		actor: CheckoutActor,
	): Promise<RetryPaymentResponse>;
}
