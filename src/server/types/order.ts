import type { Database } from "@/db";
import type { ExecutionContextLike } from "@/server/types/common";
import type { EmailOrchestrator } from "@/server/types/email/email-orchestrator";
import type {
	AdminOrderDetailResponse,
	AdminOrderListQuery,
	AdminOrderMutationResponse,
	AdminOrdersListResponse,
	CustomerOrdersListResponse,
	OrderDetailResponse,
	OrderListQuery,
	ShipOrderInput,
} from "@/shared/schemas/orders";

export interface OrderServiceDeps {
	db?: Database;
	emailOrchestrator?: Pick<EmailOrchestrator, "onShipmentDispatched">;
	now?: () => Date;
}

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
	listAdminOrders(query: AdminOrderListQuery): Promise<AdminOrdersListResponse>;
	getAdminOrderById(orderId: string): Promise<AdminOrderDetailResponse>;
	startOrderPacking(orderId: string): Promise<AdminOrderMutationResponse>;
	shipOrder(
		orderId: string,
		input: ShipOrderInput,
		executionCtx?: ExecutionContextLike,
	): Promise<AdminOrderMutationResponse>;
}

export type CombinedOrderService = OrderService & AdminOrderService;
