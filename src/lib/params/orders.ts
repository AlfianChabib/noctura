import {
	type inferParserType,
	parseAsInteger,
	parseAsStringLiteral,
} from "nuqs/server";
import {
	DEFAULT_ORDERS_LIMIT,
	MAX_ORDERS_LIMIT,
	ORDER_STATUS_TABS,
	type OrderListQuery,
} from "@/shared/schemas/orders";

export const ordersSearchParsers = {
	status: parseAsStringLiteral(ORDER_STATUS_TABS).withDefault("all"),
	page: parseAsInteger.withDefault(1),
	limit: parseAsInteger.withDefault(DEFAULT_ORDERS_LIMIT),
};

export type OrdersSearchState = inferParserType<typeof ordersSearchParsers>;

function parseIntegerParam(raw: unknown): number | undefined {
	if (typeof raw === "number") {
		return Number.isInteger(raw) ? raw : undefined;
	}
	if (typeof raw === "string") {
		const parsed = ordersSearchParsers.page.parse(raw.trim());
		return parsed ?? undefined;
	}
	return undefined;
}

export function validateOrdersSearch(
	search: Record<string, unknown>,
): Partial<OrdersSearchState> {
	const result: Partial<OrdersSearchState> = {};

	if (typeof search.status === "string") {
		const parsedStatus = ordersSearchParsers.status.parse(search.status.trim());
		if (parsedStatus && parsedStatus !== "all") {
			result.status = parsedStatus;
		}
	}

	const page = parseIntegerParam(search.page);
	if (page !== undefined && page > 1) {
		result.page = page;
	}

	const limit = parseIntegerParam(search.limit);
	if (
		limit !== undefined &&
		limit >= 1 &&
		limit <= MAX_ORDERS_LIMIT &&
		limit !== DEFAULT_ORDERS_LIMIT
	) {
		result.limit = limit;
	}

	return result;
}

export function toOrdersListFilter(
	search: Partial<OrdersSearchState>,
): OrderListQuery {
	const rawPage = search.page ?? 1;
	const rawLimit = search.limit ?? DEFAULT_ORDERS_LIMIT;
	return {
		status: search.status ?? "all",
		page: Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1,
		limit:
			Number.isInteger(rawLimit) && rawLimit >= 1
				? Math.min(MAX_ORDERS_LIMIT, rawLimit)
				: DEFAULT_ORDERS_LIMIT,
	};
}
