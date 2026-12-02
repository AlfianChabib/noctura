import {
	createStandardSchemaV1,
	type inferParserType,
	parseAsInteger,
	parseAsString,
	parseAsStringLiteral,
} from "nuqs/server";
import {
	INVENTORY_SORT_OPTIONS,
	INVENTORY_STOCK_STATUSES,
	type InventoryFilter,
} from "@/shared/schemas/inventory";

export const DEFAULT_ADMIN_INVENTORY_LIMIT = 25;
export const MAX_ADMIN_INVENTORY_LIMIT = 100;

export const adminInventorySearchParsers = {
	search: parseAsString.withDefault(""),
	stockStatus: parseAsStringLiteral(INVENTORY_STOCK_STATUSES).withDefault(
		"all",
	),
	sort: parseAsStringLiteral(INVENTORY_SORT_OPTIONS).withDefault(
		"available_asc",
	),
	page: parseAsInteger.withDefault(1),
	limit: parseAsInteger.withDefault(DEFAULT_ADMIN_INVENTORY_LIMIT),
};

export const validateAdminInventorySearch = createStandardSchemaV1(
	adminInventorySearchParsers,
	{ partialOutput: true },
);

export type AdminInventorySearchState = inferParserType<
	typeof adminInventorySearchParsers
>;

export function toAdminInventoryFilter(
	params: Partial<AdminInventorySearchState>,
): InventoryFilter {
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
			? Math.min(MAX_ADMIN_INVENTORY_LIMIT, params.limit)
			: DEFAULT_ADMIN_INVENTORY_LIMIT;

	return {
		search: rawSearch ? rawSearch.slice(0, 120) : undefined,
		stockStatus: params.stockStatus ?? "all",
		sort: params.sort ?? "available_asc",
		page,
		limit,
	};
}
