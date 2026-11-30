import { and, count, desc, eq, inArray, type SQL } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { type Database, db } from "@/db";
import { orders } from "@/db/schema/orders";
import {
	type CustomerOrdersListResponse,
	ORDER_STATUS_TAB_MAP,
	type OrderDetailResponse,
	type OrderListQuery,
	type OrderStatus,
	type OrderTabCounts,
} from "@/shared/schemas/orders";
import {
	hydrateCheckoutOrderResponse,
	hydrateOrderCollection,
} from "../lib/checkout-helpers";
import { buildPaginationMeta } from "../lib/query-utils";

export interface OrderServiceDeps {
	db?: Database;
}

export type { OrderDetailResponse };

export interface OrderService {
	listCustomerOrders(
		userId: string,
		query: OrderListQuery,
	): Promise<CustomerOrdersListResponse>;
	getCustomerOrderById(
		userId: string,
		orderId: string,
	): Promise<OrderDetailResponse>;
}

function buildEmptyTabCounts(): OrderTabCounts {
	return {
		all: 0,
		pending_payment: 0,
		processing: 0,
		shipped: 0,
		completed: 0,
		cancelled: 0,
	};
}

function mapGroupedStatusesToTabCounts(
	rows: ReadonlyArray<{ orderStatus: OrderStatus; total: number }>,
): OrderTabCounts {
	const counts = buildEmptyTabCounts();
	for (const row of rows) {
		const rowTotal = Number(row.total) || 0;
		counts.all += rowTotal;
		for (const [tab, statuses] of Object.entries(ORDER_STATUS_TAB_MAP) as Array<
			[Exclude<keyof OrderTabCounts, "all">, readonly OrderStatus[]]
		>) {
			if (statuses.includes(row.orderStatus)) {
				counts[tab] += rowTotal;
			}
		}
	}
	return counts;
}

export function createOrderService(deps: OrderServiceDeps = {}): OrderService {
	const database = deps.db ?? db;

	return {
		async listCustomerOrders(
			userId: string,
			query: OrderListQuery,
		): Promise<CustomerOrdersListResponse> {
			const conditions: SQL[] = [eq(orders.userId, userId)];

			if (query.status !== "all") {
				const mappedStatuses = ORDER_STATUS_TAB_MAP[query.status];
				conditions.push(inArray(orders.orderStatus, [...mappedStatuses]));
			}

			const whereClause = and(...conditions);
			const offset = (query.page - 1) * query.limit;

			const [orderRows, totalResult, groupedCounts] = await Promise.all([
				database
					.select()
					.from(orders)
					.where(whereClause)
					.orderBy(desc(orders.createdAt), desc(orders.id))
					.limit(query.limit)
					.offset(offset),
				database.select({ total: count() }).from(orders).where(whereClause),
				database
					.select({
						orderStatus: orders.orderStatus,
						total: count(),
					})
					.from(orders)
					.where(eq(orders.userId, userId))
					.groupBy(orders.orderStatus),
			]);

			const total = Number(totalResult[0]?.total ?? 0);
			const items = await hydrateOrderCollection(database, orderRows);

			return {
				items,
				pagination: buildPaginationMeta(query.page, query.limit, total),
				tabCounts: mapGroupedStatusesToTabCounts(groupedCounts),
			};
		},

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
