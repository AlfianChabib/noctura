import {
	queryOptions,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { authClient } from "@/lib/auth-client";
import {
	getApiErrorMessage,
	getIsomorphicApi,
} from "@/lib/queries/isomorphic-api";
import {
	type AdminUsersAuditResponse,
	type AdminUsersListQuery,
	type AdminUsersListResponse,
	BAN_DURATION_SECONDS,
	type BanDurationPreset,
	type RbacRoleValue,
} from "@/shared/schemas/admin-users";

export const adminUsersKeys = {
	all: ["admin-users"] as const,
	list: (filter: Partial<AdminUsersListQuery>) =>
		[...adminUsersKeys.all, "list", filter] as const,
	audit: () => [...adminUsersKeys.all, "audit"] as const,
};

function unwrapBetterAuthError(
	res: { error?: { message?: string; statusText?: string } | null },
	fallback: string,
) {
	if (res.error) {
		throw new Error(res.error.message || res.error.statusText || fallback);
	}
}

export const adminUsersQueryOptions = (
	filter: Partial<AdminUsersListQuery> = {},
) => {
	const resolved: AdminUsersListQuery = {
		search: filter.search?.trim() || undefined,
		role: filter.role ?? "all",
		emailVerified: filter.emailVerified ?? "all",
		banStatus: filter.banStatus ?? "all",
		sort: filter.sort ?? "created_desc",
		page: filter.page ?? 1,
		limit: filter.limit ?? 20,
	};

	return queryOptions({
		queryKey: adminUsersKeys.list(resolved),
		staleTime: 1000 * 15,
		queryFn: async (): Promise<AdminUsersListResponse> => {
			const client = await getIsomorphicApi();
			const res = await client.admin.users.$get({
				query: {
					...(resolved.search ? { search: resolved.search } : {}),
					role: resolved.role,
					emailVerified: resolved.emailVerified,
					banStatus: resolved.banStatus,
					sort: resolved.sort,
					page: String(resolved.page),
					limit: String(resolved.limit),
				},
			});
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal memuat daftar pengguna sistem.",
				);
				throw new Error(message);
			}
			return (await res.json()) as AdminUsersListResponse;
		},
	});
};

export const adminUsersAuditQueryOptions = () =>
	queryOptions({
		queryKey: adminUsersKeys.audit(),
		staleTime: 1000 * 10,
		queryFn: async (): Promise<AdminUsersAuditResponse> => {
			const client = await getIsomorphicApi();
			const res = await client.admin.users.audit.$get();
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal memuat jejak audit impersonasi & keamanan.",
				);
				throw new Error(message);
			}
			return (await res.json()) as AdminUsersAuditResponse;
		},
	});

export function useAdminUsersAuditQuery(enabled = true) {
	return useQuery({
		...adminUsersAuditQueryOptions(),
		enabled,
	});
}

export function useSetUserRoleMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async ({
			userId,
			role,
		}: {
			userId: string;
			role: RbacRoleValue;
		}) => {
			const res = await authClient.admin.setRole({
				userId,
				role,
			});
			unwrapBetterAuthError(res, "Gagal memperbarui role pengguna.");
			return res.data;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: adminUsersKeys.all });
		},
	});
}

export function useBanUserMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async ({
			userId,
			banReason,
			durationPreset,
		}: {
			userId: string;
			banReason: string;
			durationPreset: BanDurationPreset;
		}) => {
			const banExpiresIn = BAN_DURATION_SECONDS[durationPreset];
			const res = await authClient.admin.banUser({
				userId,
				banReason,
				...(typeof banExpiresIn === "number" ? { banExpiresIn } : {}),
			});
			unwrapBetterAuthError(res, "Gagal membekukan akun pengguna.");
			return res.data;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: adminUsersKeys.all });
		},
	});
}

export function useUnbanUserMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (userId: string) => {
			const res = await authClient.admin.unbanUser({ userId });
			unwrapBetterAuthError(res, "Gagal mengaktifkan kembali akun pengguna.");
			return res.data;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({ queryKey: adminUsersKeys.all });
		},
	});
}

export function useImpersonateUserMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (userId: string) => {
			const res = await authClient.admin.impersonateUser({ userId });
			unwrapBetterAuthError(res, "Gagal memulai sesi impersonasi.");
			return res.data;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries();
		},
	});
}

export function useStopImpersonatingMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async () => {
			const res = await authClient.admin.stopImpersonating();
			unwrapBetterAuthError(res, "Gagal mengakhiri sesi impersonasi.");
			return res.data;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries();
		},
	});
}
