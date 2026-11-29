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
});

export interface RetryPaymentResponse {
	orderId: string;
	orderNumber: string;
	orderStatus: string;
	paymentStatus: string;
	reservedUntil: string;
	attempt: number;
	payment: CheckoutPaymentResponse;
}
