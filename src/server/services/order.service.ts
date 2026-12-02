import {
	and,
	asc,
	count,
	desc,
	eq,
	exists,
	ilike,
	inArray,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { type Database, db } from "@/db";
import { users } from "@/db/schema/auth";
import { shipments } from "@/db/schema/logistics";
import { orders } from "@/db/schema/orders";
import {
	ADMIN_ORDER_STATUS_TAB_MAP,
	type AdminOrderDetailResponse,
	type AdminOrderDto,
	type AdminOrderMutationResponse,
	type AdminOrderSortOption,
	type AdminOrdersListResponse,
	type AdminOrderTabCounts,
	type CustomerOrdersListResponse,
	ORDER_STATUS_TAB_MAP,
	type OrderDetailResponse,
	type OrderListQuery,
	type OrderStatus,
	type OrderTabCounts,
	type ShipOrderInput,
} from "@/shared/schemas/orders";
import { requiresRecipientLastPhone } from "@/shared/schemas/tracking";
import {
	hydrateCheckoutOrderResponse,
	hydrateOrderCollection,
} from "../lib/checkout-helpers";
import { buildPaginationMeta, escapeLikePattern } from "../lib/query-utils";
import { resolveCourierDisplayName } from "../lib/tracking-helpers";
import {
	type ExecutionContextLike,
	emailOrchestrator,
} from "./email/email-orchestrator";

export interface OrderServiceDeps {
	db?: Database;
	emailOrchestrator?: Pick<typeof emailOrchestrator, "onShipmentDispatched">;
	now?: () => Date;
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

export interface AdminOrderService {
	listAdminOrders(
		query: import("@/shared/schemas/orders").AdminOrderListQuery,
	): Promise<AdminOrdersListResponse>;
	getAdminOrderById(orderId: string): Promise<AdminOrderDetailResponse>;
	startOrderPacking(orderId: string): Promise<AdminOrderMutationResponse>;
	shipOrder(
		orderId: string,
		input: ShipOrderInput,
		executionCtx?: ExecutionContextLike,
	): Promise<AdminOrderMutationResponse>;
}

export type CombinedOrderService = OrderService & AdminOrderService;

function mapStatusesToTabs<TTab extends string>(
	rows: ReadonlyArray<{ orderStatus: OrderStatus; total: number }>,
	initialCounts: Record<"all" | TTab, number>,
	tabMap: Record<TTab, readonly OrderStatus[]>,
): Record<"all" | TTab, number> {
	const counts = { ...initialCounts };
	for (const row of rows) {
		const rowTotal = Number(row.total) || 0;
		counts.all += rowTotal;
		for (const [tab, statuses] of Object.entries(tabMap) as Array<
			[TTab, readonly OrderStatus[]]
		>) {
			if (statuses.includes(row.orderStatus)) {
				counts[tab] += rowTotal;
			}
		}
	}
	return counts;
}

function mapCustomerTabCounts(
	rows: ReadonlyArray<{ orderStatus: OrderStatus; total: number }>,
): OrderTabCounts {
	return mapStatusesToTabs(
		rows,
		{
			all: 0,
			pending_payment: 0,
			processing: 0,
			shipped: 0,
			completed: 0,
			cancelled: 0,
		},
		ORDER_STATUS_TAB_MAP,
	);
}

function mapAdminTabCounts(
	rows: ReadonlyArray<{ orderStatus: OrderStatus; total: number }>,
): AdminOrderTabCounts {
	return mapStatusesToTabs(
		rows,
		{
			all: 0,
			paid: 0,
			packing: 0,
			shipped: 0,
			completed: 0,
			cancelled: 0,
		},
		ADMIN_ORDER_STATUS_TAB_MAP,
	);
}

function resolveAdminOrderBy(sort: AdminOrderSortOption) {
	switch (sort) {
		case "created_asc":
			return [asc(orders.createdAt), asc(orders.id)];
		case "paid_desc":
			return [sql`${orders.paidAt} DESC NULLS LAST`, desc(orders.createdAt)];
		case "paid_asc":
			return [sql`${orders.paidAt} ASC NULLS LAST`, asc(orders.createdAt)];
		case "grand_total_desc":
			return [desc(orders.grandTotalIdr), desc(orders.createdAt)];
		case "grand_total_asc":
			return [asc(orders.grandTotalIdr), desc(orders.createdAt)];
		case "order_number_asc":
			return [asc(orders.orderNumber)];
		case "order_number_desc":
			return [desc(orders.orderNumber)];
		default:
			return [desc(orders.createdAt), desc(orders.id)];
	}
}

async function resolveUserNamesByIds(
	database: Database,
	userIds: ReadonlyArray<string | null>,
): Promise<Map<string, string>> {
	const uniqueIds = Array.from(
		new Set(userIds.filter((id): id is string => Boolean(id))),
	);
	if (uniqueIds.length === 0) {
		return new Map();
	}

	const rows = await database
		.select({ id: users.id, name: users.name })
		.from(users)
		.where(inArray(users.id, uniqueIds));

	return new Map(rows.map((row) => [row.id, row.name]));
}

function toAdminOrderDto(
	order: Awaited<ReturnType<typeof hydrateCheckoutOrderResponse>>,
	userNameById: Map<string, string>,
): AdminOrderDto {
	const customerName =
		(order.userId ? userNameById.get(order.userId) : undefined)?.trim() ||
		order.shippingAddressSnapshot.recipientName ||
		"Pelanggan Noctura";
	const totalUnits = order.items.reduce((sum, item) => sum + item.quantity, 0);

	return {
		...order,
		customerName,
		totalUnits,
	};
}

export function createOrderService(
	deps: OrderServiceDeps = {},
): CombinedOrderService {
	const database = deps.db ?? db;
	const emailDispatcher = deps.emailOrchestrator ?? emailOrchestrator;
	const now = deps.now ?? (() => new Date());

	async function hydrateAdminOrder(
		orderRow: typeof orders.$inferSelect,
	): Promise<AdminOrderDto> {
		const [hydrated, userNameById] = await Promise.all([
			hydrateCheckoutOrderResponse(database, orderRow),
			resolveUserNamesByIds(database, [orderRow.userId]),
		]);
		return toAdminOrderDto(hydrated, userNameById);
	}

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
				tabCounts: mapCustomerTabCounts(groupedCounts),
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

		async listAdminOrders(query): Promise<AdminOrdersListResponse> {
			const conditions: SQL[] = [];

			if (query.status !== "all") {
				const mappedStatuses = ADMIN_ORDER_STATUS_TAB_MAP[query.status];
				conditions.push(inArray(orders.orderStatus, [...mappedStatuses]));
			}

			if (query.search) {
				const pattern = `%${escapeLikePattern(query.search)}%`;
				const searchPredicate = or(
					ilike(orders.orderNumber, pattern),
					ilike(orders.customerEmailSnapshot, pattern),
					sql`${orders.shippingAddressSnapshot}->>'recipientName' ILIKE ${pattern}`,
					exists(
						database
							.select({ id: shipments.id })
							.from(shipments)
							.where(
								and(
									eq(shipments.orderId, orders.id),
									eq(shipments.direction, "outbound"),
									ilike(shipments.awbNumber, pattern),
								),
							),
					),
				);
				if (searchPredicate) {
					conditions.push(searchPredicate);
				}
			}

			const whereClause =
				conditions.length > 0 ? and(...conditions) : undefined;
			const offset = (query.page - 1) * query.limit;

			const [orderRows, totalResult, groupedCounts] = await Promise.all([
				database
					.select()
					.from(orders)
					.where(whereClause)
					.orderBy(...resolveAdminOrderBy(query.sort))
					.limit(query.limit)
					.offset(offset),
				database.select({ total: count() }).from(orders).where(whereClause),
				database
					.select({
						orderStatus: orders.orderStatus,
						total: count(),
					})
					.from(orders)
					.groupBy(orders.orderStatus),
			]);

			const total = Number(totalResult[0]?.total ?? 0);
			const [hydratedOrders, userNameById] = await Promise.all([
				hydrateOrderCollection(database, orderRows),
				resolveUserNamesByIds(
					database,
					orderRows.map((row) => row.userId),
				),
			]);

			return {
				items: hydratedOrders.map((order) =>
					toAdminOrderDto(order, userNameById),
				),
				pagination: buildPaginationMeta(query.page, query.limit, total),
				tabCounts: mapAdminTabCounts(groupedCounts),
			};
		},

		async getAdminOrderById(
			orderId: string,
		): Promise<AdminOrderDetailResponse> {
			const [orderRow] = await database
				.select()
				.from(orders)
				.where(eq(orders.id, orderId))
				.limit(1);

			if (!orderRow) {
				throw new HTTPException(404, {
					message: "Pesanan tidak ditemukan.",
				});
			}

			return { order: await hydrateAdminOrder(orderRow) };
		},

		async startOrderPacking(
			orderId: string,
		): Promise<AdminOrderMutationResponse> {
			const referenceTime = now();

			const updatedOrder = await database.transaction(async (tx) => {
				const [orderRow] = await tx
					.select()
					.from(orders)
					.where(eq(orders.id, orderId))
					.for("update");

				if (!orderRow) {
					throw new HTTPException(404, {
						message: "Pesanan tidak ditemukan.",
					});
				}

				if (orderRow.paymentStatus !== "paid") {
					throw new HTTPException(409, {
						message:
							"Pesanan belum berstatus pembayaran lunas sehingga belum dapat dikemas.",
					});
				}

				if (orderRow.orderStatus !== "paid") {
					throw new HTTPException(409, {
						message: `Hanya pesanan berstatus 'paid' yang dapat dimulai pengemasannya (status saat ini: ${orderRow.orderStatus}).`,
					});
				}

				const [savedOrder] = await tx
					.update(orders)
					.set({
						orderStatus: "packing",
						updatedAt: referenceTime,
					})
					.where(eq(orders.id, orderRow.id))
					.returning();

				await tx
					.update(shipments)
					.set({
						shipmentStatus: "ready_to_ship",
						updatedAt: referenceTime,
					})
					.where(
						and(
							eq(shipments.orderId, orderRow.id),
							eq(shipments.direction, "outbound"),
							eq(shipments.shipmentStatus, "preparing"),
						),
					);

				return savedOrder;
			});

			return { order: await hydrateAdminOrder(updatedOrder) };
		},

		async shipOrder(
			orderId: string,
			input: ShipOrderInput,
			executionCtx?: ExecutionContextLike,
		): Promise<AdminOrderMutationResponse> {
			const referenceTime = now();

			const { updatedOrder, updatedShipment } = await database.transaction(
				async (tx) => {
					const [orderRow] = await tx
						.select()
						.from(orders)
						.where(eq(orders.id, orderId))
						.for("update");

					if (!orderRow) {
						throw new HTTPException(404, {
							message: "Pesanan tidak ditemukan.",
						});
					}

					if (orderRow.paymentStatus !== "paid") {
						throw new HTTPException(409, {
							message:
								"Pesanan belum berstatus pembayaran lunas sehingga tidak dapat dikirim.",
						});
					}

					if (
						orderRow.orderStatus !== "paid" &&
						orderRow.orderStatus !== "packing"
					) {
						throw new HTTPException(409, {
							message: `Pesanan berstatus '${orderRow.orderStatus}' tidak dapat diubah menjadi dikirim.`,
						});
					}

					const [shipmentRow] = await tx
						.select()
						.from(shipments)
						.where(
							and(
								eq(shipments.orderId, orderRow.id),
								eq(shipments.direction, "outbound"),
							),
						)
						.for("update");

					if (!shipmentRow) {
						throw new HTTPException(404, {
							message: "Data pengiriman pesanan tidak ditemukan.",
						});
					}

					const [savedShipment] = await tx
						.update(shipments)
						.set({
							awbNumber: input.awbNumber,
							shipmentStatus: "in_transit",
							shippedAt: referenceTime,
							updatedAt: referenceTime,
						})
						.where(eq(shipments.id, shipmentRow.id))
						.returning();

					const [savedOrder] = await tx
						.update(orders)
						.set({
							orderStatus: "shipped",
							updatedAt: referenceTime,
						})
						.where(eq(orders.id, orderRow.id))
						.returning();

					return {
						updatedOrder: savedOrder,
						updatedShipment: savedShipment,
					};
				},
			);

			const hydrated = await hydrateAdminOrder(updatedOrder);

			void emailDispatcher.onShipmentDispatched(
				{
					orderId: updatedOrder.id,
					orderNumber: updatedOrder.orderNumber,
					customerEmail: updatedOrder.customerEmailSnapshot,
					customerName:
						updatedOrder.shippingAddressSnapshot.recipientName ||
						hydrated.customerName,
					courierName: resolveCourierDisplayName(updatedShipment.courierCode),
					courierService: updatedShipment.courierService,
					awbNumber: updatedShipment.awbNumber ?? input.awbNumber,
					etd: updatedShipment.etd ?? undefined,
					shippedAt: updatedShipment.shippedAt ?? referenceTime,
					destinationCity: updatedOrder.shippingAddressSnapshot.cityName,
					requiresLastPhoneDigits: requiresRecipientLastPhone(
						updatedShipment.courierCode,
					),
				},
				executionCtx,
			);

			return { order: hydrated };
		},
	};
}

export const orderService = createOrderService();
