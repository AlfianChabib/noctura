import { and, eq, ne, sql } from "drizzle-orm";
import { paymentRefunds, payments } from "@/db/schema/logistics";
import { orders, returnRequests } from "@/db/schema/orders";
import type { DatabaseTransaction } from "@/server/types/common";
import { computeRefundSettlementStatuses } from "./refund-helpers";

/**
 * Reconciles `payments.midtrans_status`, `orders.payment_status`, and `return_requests.status`
 * inside an active DB transaction whenever a refund reaches `confirmed`.
 */
export async function reconcileConfirmedRefundInTx(
	tx: DatabaseTransaction,
	params: {
		paymentId: string;
		orderId: string;
		returnRequestId: string | null;
		paymentGrossAmountIdr: number;
		now: Date;
	},
): Promise<{
	orderPaymentStatus: "refunded" | "partial_refunded";
	midtransPaymentStatus: "refund" | "partial_refund";
	totalConfirmedRefundsIdr: number;
}> {
	const [sumRow] = await tx
		.select({
			total: sql<number>`COALESCE(SUM(${paymentRefunds.amountIdr}), 0)`,
		})
		.from(paymentRefunds)
		.where(
			and(
				eq(paymentRefunds.paymentId, params.paymentId),
				eq(paymentRefunds.status, "confirmed"),
			),
		);

	const totalConfirmedRefundsIdr = Number(sumRow?.total ?? 0);
	const { orderPaymentStatus, midtransPaymentStatus } =
		computeRefundSettlementStatuses(
			params.paymentGrossAmountIdr,
			totalConfirmedRefundsIdr,
		);

	await tx
		.update(payments)
		.set({
			midtransStatus: midtransPaymentStatus,
			updatedAt: params.now,
		})
		.where(eq(payments.id, params.paymentId));

	await tx
		.update(orders)
		.set({
			paymentStatus: orderPaymentStatus,
			updatedAt: params.now,
		})
		.where(eq(orders.id, params.orderId));

	if (params.returnRequestId) {
		await tx
			.update(returnRequests)
			.set({
				status: "refunded",
				updatedAt: params.now,
			})
			.where(
				and(
					eq(returnRequests.id, params.returnRequestId),
					ne(returnRequests.status, "completed"),
				),
			);
	}

	return {
		orderPaymentStatus,
		midtransPaymentStatus,
		totalConfirmedRefundsIdr,
	};
}
