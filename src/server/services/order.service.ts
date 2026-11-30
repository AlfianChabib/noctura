import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { type Database, db } from "@/db";
import { orders } from "@/db/schema/orders";
import type { CheckoutOrderResponse } from "@/shared/schemas/checkout";
import { hydrateCheckoutOrderResponse } from "../lib/checkout-helpers";

export interface OrderServiceDeps {
	db?: Database;
}

export interface OrderDetailResponse {
	order: CheckoutOrderResponse;
}

export interface OrderService {
	getCustomerOrderById(
		userId: string,
		orderId: string,
	): Promise<OrderDetailResponse>;
}

export function createOrderService(deps: OrderServiceDeps = {}): OrderService {
	const database = deps.db ?? db;

	return {
		async getCustomerOrderById(
			userId: string,
			orderId: string,
		): Promise<OrderDetailResponse> {
			const [orderRow] = await database
				.select()
				.from(orders)
				.where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
				.limit(1);

			if (!orderRow) {
				throw new HTTPException(404, {
					message: "Pesanan tidak ditemukan.",
				});
			}

			const hydrated = await hydrateCheckoutOrderResponse(database, orderRow);
			return { order: hydrated };
		},
	};
}

export const orderService = createOrderService();
