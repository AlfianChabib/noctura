import { z } from "zod";
import type { PaginationMeta } from "@/shared/types/pagination";
import { createPaginationQueryShape } from "./catalog";
import type { CheckoutOrderResponse } from "./checkout";

export const ORDER_STATUSES = [
	"pending_payment",
	"paid",
	"fraud_review",
	"packing",
	"shipped",
	"delivered",
	"completed",
	"cancelled",
	"returned",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_TABS = [
	"all",
	"pending_payment",
	"processing",
	"shipped",
	"completed",
	"cancelled",
] as const;

export type OrderStatusTab = (typeof ORDER_STATUS_TABS)[number];

export const ORDER_STATUS_TAB_MAP: Record<
	Exclude<OrderStatusTab, "all">,
	readonly OrderStatus[]
> = {
	pending_payment: ["pending_payment"],
	processing: ["paid", "fraud_review", "packing"],
	shipped: ["shipped"],
	completed: ["delivered", "completed"],
	cancelled: ["cancelled", "returned"],
};

export const DEFAULT_ORDERS_LIMIT = 10;
export const MAX_ORDERS_LIMIT = 50;
export const DEFAULT_ADMIN_ORDERS_LIMIT = 20;
export const MAX_ADMIN_ORDERS_LIMIT = 100;
export const RETURN_WINDOW_DAYS = 7;
const RETURN_WINDOW_MS = RETURN_WINDOW_DAYS * 24 * 60 * 60 * 1000;

export const ADMIN_ORDER_STATUS_TABS = [
	"all",
	"paid",
	"packing",
	"shipped",
	"completed",
	"cancelled",
] as const;

export type AdminOrderStatusTab = (typeof ADMIN_ORDER_STATUS_TABS)[number];

export const ADMIN_ORDER_STATUS_TAB_MAP: Record<
	Exclude<AdminOrderStatusTab, "all">,
	readonly OrderStatus[]
> = {
	paid: ["paid"],
	packing: ["packing"],
	shipped: ["shipped"],
	completed: ["delivered", "completed"],
	cancelled: ["cancelled", "returned"],
};

export const ADMIN_ORDER_SORT_OPTIONS = [
	"created_desc",
	"created_asc",
	"paid_desc",
	"paid_asc",
	"grand_total_desc",
	"grand_total_asc",
	"order_number_asc",
	"order_number_desc",
] as const;

export type AdminOrderSortOption = (typeof ADMIN_ORDER_SORT_OPTIONS)[number];

export const awbNumberSchema = z
	.string({ error: "Nomor resi AWB wajib diisi." })
	.trim()
	.min(5, "Nomor resi AWB minimal 5 karakter.")
	.max(64, "Nomor resi AWB maksimal 64 karakter.")
	.regex(
		/^[A-Za-z0-9-]+$/,
		"Nomor resi AWB hanya boleh berisi huruf, angka, dan tanda hubung (-).",
	);

export const orderIdParamsSchema = z.object({
	id: z.uuid({ error: "Order ID harus berupa UUID yang valid." }),
});

export type OrderIdParams = z.infer<typeof orderIdParamsSchema>;

export const orderStatusTabSchema = z.enum(ORDER_STATUS_TABS, {
	error:
		"Filter status pesanan harus berupa: all, pending_payment, processing, shipped, completed, atau cancelled.",
});

export const adminOrderStatusTabSchema = z.enum(ADMIN_ORDER_STATUS_TABS, {
	error:
		"Filter status pesanan admin harus berupa: all, paid, packing, shipped, completed, atau cancelled.",
});

export const adminOrderSortSchema = z.enum(ADMIN_ORDER_SORT_OPTIONS, {
	error: "Opsi pengurutan pesanan admin tidak valid.",
});

export const orderListQuerySchema = z.strictObject({
	status: z
		.union([z.literal("").transform(() => undefined), orderStatusTabSchema])
		.optional()
		.transform((val) => val ?? "all"),
	...createPaginationQueryShape(DEFAULT_ORDERS_LIMIT, MAX_ORDERS_LIMIT),
});

export type OrderListQuery = z.infer<typeof orderListQuerySchema>;

export const adminOrderListQuerySchema = z.strictObject({
	search: z
		.string()
		.trim()
		.max(120, "Kata kunci pencarian maksimal 120 karakter.")
		.optional()
		.transform((val) => (val && val.length > 0 ? val : undefined)),
	status: z
		.union([
			z.literal("").transform(() => undefined),
			adminOrderStatusTabSchema,
		])
		.optional()
		.transform((val) => val ?? "all"),
	sort: z
		.union([z.literal("").transform(() => undefined), adminOrderSortSchema])
		.optional()
		.transform((val) => val ?? "created_desc"),
	...createPaginationQueryShape(
		DEFAULT_ADMIN_ORDERS_LIMIT,
		MAX_ADMIN_ORDERS_LIMIT,
	),
});

export type AdminOrderListQuery = z.infer<typeof adminOrderListQuerySchema>;

export const shipOrderInputSchema = z.strictObject({
	awbNumber: awbNumberSchema,
});

export type ShipOrderInput = z.infer<typeof shipOrderInputSchema>;

export type OrderTabCounts = Record<OrderStatusTab, number>;
export type AdminOrderTabCounts = Record<AdminOrderStatusTab, number>;

export interface AdminOrderDto extends CheckoutOrderResponse {
	customerName: string;
	totalUnits: number;
}

export interface CustomerOrdersListResponse {
	items: CheckoutOrderResponse[];
	pagination: PaginationMeta;
	tabCounts: OrderTabCounts;
}

export interface OrderDetailResponse {
	order: CheckoutOrderResponse;
}

export interface AdminOrdersListResponse {
	items: AdminOrderDto[];
	pagination: PaginationMeta;
	tabCounts: AdminOrderTabCounts;
}

export interface AdminOrderDetailResponse {
	order: AdminOrderDto;
}

export interface AdminOrderMutationResponse {
	order: AdminOrderDto;
}

export interface ReturnWindowEvaluation {
	eligible: boolean;
	deadlineAt: Date | null;
	remainingDays: number;
}

export function evaluateReturnWindow(
	orderStatus: string,
	deliveredAtIso: string | Date | null | undefined,
	now: Date = new Date(),
): ReturnWindowEvaluation {
	if (orderStatus !== "delivered" || !deliveredAtIso) {
		return { eligible: false, deadlineAt: null, remainingDays: 0 };
	}

	const deliveredAt =
		deliveredAtIso instanceof Date ? deliveredAtIso : new Date(deliveredAtIso);
	if (Number.isNaN(deliveredAt.getTime())) {
		return { eligible: false, deadlineAt: null, remainingDays: 0 };
	}

	const deadlineAt = new Date(deliveredAt.getTime() + RETURN_WINDOW_MS);
	const diffMs = deadlineAt.getTime() - now.getTime();
	if (diffMs < 0) {
		return { eligible: false, deadlineAt, remainingDays: 0 };
	}

	const remainingDays = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
	return {
		eligible: true,
		deadlineAt,
		remainingDays,
	};
}
