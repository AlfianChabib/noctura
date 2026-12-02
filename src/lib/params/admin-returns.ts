import {
	createStandardSchemaV1,
	type inferParserType,
	parseAsInteger,
	parseAsString,
	parseAsStringLiteral,
} from "nuqs/server";
import {
	ADMIN_RETURNS_SORT_OPTIONS,
	ADMIN_RETURNS_TABS,
	type AdminReturnsQuery,
	DEFAULT_ADMIN_RETURNS_LIMIT,
	MAX_ADMIN_RETURNS_LIMIT,
	RMA_REQUEST_TYPES,
} from "@/shared/schemas/returns";

const REQUEST_TYPE_FILTER_OPTIONS = ["all", ...RMA_REQUEST_TYPES] as const;

export const adminReturnsSearchParsers = {
	search: parseAsString.withDefault(""),
	tab: parseAsStringLiteral(ADMIN_RETURNS_TABS).withDefault("all"),
	requestType: parseAsStringLiteral(REQUEST_TYPE_FILTER_OPTIONS).withDefault(
		"all",
	),
	sort: parseAsStringLiteral(ADMIN_RETURNS_SORT_OPTIONS).withDefault(
		"created_desc",
	),
	page: parseAsInteger.withDefault(1),
	limit: parseAsInteger.withDefault(DEFAULT_ADMIN_RETURNS_LIMIT),
};

export const validateAdminReturnsSearch = createStandardSchemaV1(
	adminReturnsSearchParsers,
	{ partialOutput: true },
);

export type AdminReturnsSearchState = inferParserType<
	typeof adminReturnsSearchParsers
>;

export function toAdminReturnsQuery(
	params: Partial<AdminReturnsSearchState>,
): AdminReturnsQuery {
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
			? Math.min(MAX_ADMIN_RETURNS_LIMIT, params.limit)
			: DEFAULT_ADMIN_RETURNS_LIMIT;

	return {
		tab: params.tab ?? "all",
		requestType:
			params.requestType && params.requestType !== "all"
				? params.requestType
				: undefined,
		search: rawSearch ? rawSearch.slice(0, 120) : undefined,
		sort: params.sort ?? "created_desc",
		page,
		limit,
	};
}
