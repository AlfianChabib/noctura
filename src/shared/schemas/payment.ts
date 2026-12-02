import { z } from "zod";
import type { CheckoutPaymentResponse } from "./checkout";

export const MIDTRANS_ORDER_ID_MAX_LENGTH = 50;
export const MIDTRANS_ITEM_ID_MAX_LENGTH = 50;
export const MIDTRANS_ITEM_NAME_MAX_LENGTH = 50;

export const retryPaymentParamsSchema = z.object({
	id: z.uuid({ error: "Order ID harus berupa UUID yang valid." }),
});

export type RetryPaymentParams = z.infer<typeof retryPaymentParamsSchema>;

/**
 * Midtrans Snap API `/snap/v1/transactions` success response schema.
 * Uses `z.looseObject` so future Midtrans fields are preserved in `rawResponse`.
 */
export const midtransSnapApiResponseSchema = z.looseObject({
	token: z.string().min(1),
	redirect_url: z.url(),
});

export type MidtransSnapApiResponse = z.infer<
	typeof midtransSnapApiResponseSchema
>;

export const midtransErrorResponseSchema = z.looseObject({
	error_messages: z.array(z.string()).optional(),
	status_message: z.string().optional(),
	status_code: z.union([z.string(), z.number()]).optional(),
});

export const midtransCancelApiResponseSchema = z.looseObject({
	status_code: z.union([z.string(), z.number()]).optional(),
	status_message: z.string().optional(),
	transaction_status: z.string().optional(),
	order_id: z.string().optional(),
});

export type MidtransCancelApiResponse = z.infer<
	typeof midtransCancelApiResponseSchema
>;

export interface RetryPaymentResponse {
	orderId: string;
	orderNumber: string;
	orderStatus: string;
	paymentStatus: string;
	reservedUntil: string;
	attempt: number;
	payment: CheckoutPaymentResponse;
}

const midtransVaNumberSchema = z.looseObject({
	bank: z.string().optional(),
	va_number: z.string().optional(),
});

export const midtransRefundDetailSchema = z.looseObject({
	refund_chargeback_id: z.union([z.string(), z.number().int()]).optional(),
	refund_amount: z.union([z.string(), z.number()]).optional(),
	reason: z.string().optional(),
	refund_key: z.string().trim().max(64).optional(),
	refund_method: z.string().optional(),
	bank_confirmed_at: z.string().trim().optional(),
	created_at: z.string().trim().optional(),
});

export type MidtransRefundDetail = z.infer<typeof midtransRefundDetailSchema>;

export const midtransRefundApiResponseSchema = z.looseObject({
	status_code: z.union([z.string(), z.number()]).optional(),
	status_message: z.string().optional(),
	transaction_id: z.string().optional(),
	order_id: z.string().optional(),
	gross_amount: z.union([z.string(), z.number()]).optional(),
	transaction_status: z.string().optional(),
	refund_chargeback_id: z.union([z.string(), z.number().int()]).optional(),
	refund_chargeback_uuid: z.string().optional(),
	refund_amount: z.union([z.string(), z.number()]).optional(),
	refund_key: z.string().optional(),
	bank_confirmed_at: z.string().optional(),
});

export type MidtransRefundApiResponse = z.infer<
	typeof midtransRefundApiResponseSchema
>;

/**
 * Midtrans asynchronous webhook payload schema.
 * Uses `z.looseObject` (Zod v4 replacement for `.passthrough()`) so new Midtrans fields never fail validation.
 */
export const midtransWebhookPayloadSchema = z.looseObject({
	order_id: z
		.string({ error: "order_id wajib disertakan." })
		.trim()
		.min(1, "order_id tidak boleh kosong.")
		.max(50, "order_id maksimal 50 karakter."),
	status_code: z.union([
		z.string().trim().min(1, "status_code wajib disertakan."),
		z.number().int(),
	]),
	gross_amount: z.union([
		z.string().trim().min(1, "gross_amount wajib disertakan."),
		z.number(),
	]),
	signature_key: z
		.string({ error: "signature_key wajib disertakan." })
		.trim()
		.min(1, "signature_key wajib disertakan."),
	transaction_status: z
		.string({ error: "transaction_status wajib disertakan." })
		.trim()
		.min(1, "transaction_status wajib disertakan.")
		.max(30),
	transaction_id: z.string().trim().max(64).optional(),
	payment_type: z.string().trim().max(40).optional(),
	fraud_status: z.string().trim().max(20).optional(),
	settlement_time: z.string().trim().optional(),
	transaction_time: z.string().trim().optional(),
	status_message: z.string().optional(),
	bank: z.string().trim().max(40).optional(),
	acquirer: z.string().trim().max(40).optional(),
	va_numbers: z.array(midtransVaNumberSchema).optional(),
	permata_va_number: z.string().trim().max(50).optional(),
	bill_key: z.string().trim().max(50).optional(),
	biller_code: z.string().trim().max(20).optional(),
	payment_code: z.string().trim().max(50).optional(),
	refund_amount: z.union([z.string(), z.number()]).optional(),
	refund_key: z.string().trim().max(64).optional(),
	refund_chargeback_id: z.union([z.string(), z.number().int()]).optional(),
	bank_confirmed_at: z.string().trim().optional(),
	refunds: z.array(midtransRefundDetailSchema).optional(),
});

export type MidtransWebhookPayload = z.infer<
	typeof midtransWebhookPayloadSchema
>;

export type WebhookHandlingAction =
	| "settled"
	| "pending"
	| "fraud_review"
	| "cancelled"
	| "refund_processing"
	| "refund_confirmed"
	| "ignored_out_of_order"
	| "payment_attempt_closed";

export interface MidtransWebhookResponse {
	status: "ok";
	idempotentReplay: boolean;
	action: WebhookHandlingAction;
	midtransOrderId: string;
	orderId: string;
}
