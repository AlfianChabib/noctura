import {
	createStandardSchemaV1,
	type inferParserType,
	parseAsInteger,
	parseAsString,
	parseAsStringLiteral,
} from "nuqs/server";
import {
	ADMIN_DSR_REQUEST_TYPE_FILTERS,
	ADMIN_DSR_SLA_FILTERS,
	ADMIN_DSR_SORT_OPTIONS,
	ADMIN_DSR_STATUS_TABS,
	type AdminDsrQueueQuery,
	DEFAULT_ADMIN_DSR_LIMIT,
	MAX_ADMIN_DSR_LIMIT,
} from "@/shared/schemas/privacy";

export const adminPrivacySearchParsers = {
	search: parseAsString.withDefault(""),
	status: parseAsStringLiteral(ADMIN_DSR_STATUS_TABS).withDefault("active"),
	slaState: parseAsStringLiteral(ADMIN_DSR_SLA_FILTERS).withDefault("all"),
	requestType: parseAsStringLiteral(ADMIN_DSR_REQUEST_TYPE_FILTERS).withDefault(
		"all",
	),
	sort: parseAsStringLiteral(ADMIN_DSR_SORT_OPTIONS).withDefault(
		"deadline_asc",
	),
	page: parseAsInteger.withDefault(1),
	limit: parseAsInteger.withDefault(DEFAULT_ADMIN_DSR_LIMIT),
};

export const validateAdminPrivacySearch = createStandardSchemaV1(
	adminPrivacySearchParsers,
	{ partialOutput: true },
);

export type AdminPrivacySearchState = inferParserType<
	typeof adminPrivacySearchParsers
>;

export function toAdminPrivacyQuery(
	params: Partial<AdminPrivacySearchState>,
): AdminDsrQueueQuery {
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
			? Math.min(MAX_ADMIN_DSR_LIMIT, params.limit)
			: DEFAULT_ADMIN_DSR_LIMIT;

	return {
		status: params.status ?? "active",
		slaState: params.slaState ?? "all",
		requestType: params.requestType ?? "all",
		search: rawSearch ? rawSearch.slice(0, 120) : undefined,
		sort: params.sort ?? "deadline_asc",
		page,
		limit,
	};
}
