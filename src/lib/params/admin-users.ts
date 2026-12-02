import {
	createStandardSchemaV1,
	type inferParserType,
	parseAsInteger,
	parseAsString,
	parseAsStringLiteral,
} from "nuqs/server";
import {
	ADMIN_USER_BAN_FILTERS,
	ADMIN_USER_EMAIL_FILTERS,
	ADMIN_USER_ROLE_FILTERS,
	ADMIN_USER_SORT_OPTIONS,
	type AdminUsersListQuery,
	DEFAULT_ADMIN_USERS_LIMIT,
	MAX_ADMIN_USERS_LIMIT,
} from "@/shared/schemas/admin-users";

export const adminUsersSearchParsers = {
	search: parseAsString.withDefault(""),
	role: parseAsStringLiteral(ADMIN_USER_ROLE_FILTERS).withDefault("all"),
	emailVerified: parseAsStringLiteral(ADMIN_USER_EMAIL_FILTERS).withDefault(
		"all",
	),
	banStatus: parseAsStringLiteral(ADMIN_USER_BAN_FILTERS).withDefault("all"),
	sort: parseAsStringLiteral(ADMIN_USER_SORT_OPTIONS).withDefault(
		"created_desc",
	),
	page: parseAsInteger.withDefault(1),
	limit: parseAsInteger.withDefault(DEFAULT_ADMIN_USERS_LIMIT),
};

export const validateAdminUsersSearch = createStandardSchemaV1(
	adminUsersSearchParsers,
	{ partialOutput: true },
);

export type AdminUsersSearchState = inferParserType<
	typeof adminUsersSearchParsers
>;

export function toAdminUsersQuery(
	params: Partial<AdminUsersSearchState>,
): AdminUsersListQuery {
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
			? Math.min(MAX_ADMIN_USERS_LIMIT, params.limit)
			: DEFAULT_ADMIN_USERS_LIMIT;

	return {
		search: rawSearch ? rawSearch.slice(0, 120) : undefined,
		role: params.role ?? "all",
		emailVerified: params.emailVerified ?? "all",
		banStatus: params.banStatus ?? "all",
		sort: params.sort ?? "created_desc",
		page,
		limit,
	};
}
