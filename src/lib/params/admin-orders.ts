import {
	createStandardSchemaV1,
	type inferParserType,
	parseAsInteger,
	parseAsString,
	parseAsStringLiteral,
} from "nuqs/server";
import {
	ADMIN_ORDER_SORT_OPTIONS,
	ADMIN_ORDER_STATUS_TABS,
	type AdminOrderListQuery,
	DEFAULT_ADMIN_ORDERS_LIMIT,
	MAX_ADMIN_ORDERS_LIMIT,
} from "@/shared/schemas/orders";

export const adminOrdersSearchParsers = {
	search: parseAsString.withDefault(""),
	status: parseAsStringLiteral(ADMIN_ORDER_STATUS_TABS).withDefault("all"),
	sort: parseAsStringLiteral(ADMIN_ORDER_SORT_OPTIONS).withDefault(
		"created_desc",
	),
	page: parseAsInteger.withDefault(1),
	limit: parseAsInteger.withDefault(DEFAULT_ADMIN_ORDERS_LIMIT),
};

export const validateAdminOrdersSearch = createStandardSchemaV1(
	adminOrdersSearchParsers,
	{ partialOutput: true },
);

export type AdminOrdersSearchState = inferParserType<
	typeof adminOrdersSearchParsers
>;

export function toAdminOrdersFilter(
	params: Partial<AdminOrdersSearchState>,
): AdminOrderListQuery {
	const rawSearch = params.search?.trim();
	const page =
		typeof params.page === "number" &&
		Number.isInteger(params.page) &&
		params.page >= 1
			? params.page
			: 1;
	const limit =
		typeof params.limit === "number" &&
		Number.isInteger(params.limit) &&
		params.limit >= 1
			? Math.min(MAX_ADMIN_ORDERS_LIMIT, params.limit)
			: DEFAULT_ADMIN_ORDERS_LIMIT;

	return {
		search: rawSearch ? rawSearch.slice(0, 120) : undefined,
		status: params.status ?? "all",
		sort: params.sort ?? "created_desc",
		page,
		limit,
	};
}
