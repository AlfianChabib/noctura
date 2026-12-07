import {
	queryOptions,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { getIsomorphicApi } from "@/lib/queries/isomorphic-api";
import { ReturnApiError } from "@/lib/queries/returns";
import type {
	AdminRefundsListResponse,
	AdminRefundsQuery,
	ConfirmManualRefundInput,
	ExecuteAdminRefundInput,
	RefundActionResponse,
} from "@/shared/schemas/refunds";
import type {
	AdminReturnsListResponse,
	AdminReturnsQuery,
	QcRmaInspectionInput,
	ReviewRmaRequestInput,
	RmaActionResponse,
} from "@/shared/schemas/returns";

export const adminOperationsKeys = {
	returns: ["admin", "returns"] as const,
	returnsList: (query: AdminReturnsQuery) =>
		[...adminOperationsKeys.returns, "list", query] as const,
	returnsDetail: (returnId: string) =>
		[...adminOperationsKeys.returns, "detail", returnId] as const,
	refunds: ["admin", "refunds"] as const,
	refundsList: (query: AdminRefundsQuery) =>
		[...adminOperationsKeys.refunds, "list", query] as const,
};

async function parseAdminOpsError(
	res: { status: number; json(): Promise<unknown> },
	fallback: string,
): Promise<ReturnApiError> {
	const raw = (await res.json().catch(() => null)) as {
		message?: string;
		error?:
			| string
			| {
					message?: string;
					code?: string;
					details?: Record<string, unknown>;
			  };
	} | null;

	const errorObj = typeof raw?.error === "object" ? raw.error : null;
	const message =
		errorObj?.message ||
		(typeof raw?.error === "string" ? raw.error : undefined) ||
		raw?.message ||
		`${fallback} (HTTP ${res.status}).`;

	return new ReturnApiError(
		message,
		res.status,
		errorObj?.code,
		errorObj?.details,
	);
}

export const adminReturnsQueryOptions = (query: AdminReturnsQuery) =>
	queryOptions({
		queryKey: adminOperationsKeys.returnsList(query),
		staleTime: 1000 * 10,
		queryFn: async (): Promise<AdminReturnsListResponse> => {
			const client = await getIsomorphicApi();
			const res = await client.admin.returns.$get({
				query: {
					...(query.tab ? { tab: query.tab } : {}),
					...(query.status ? { status: query.status } : {}),
					...(query.requestType ? { requestType: query.requestType } : {}),
					search: query.search,
					...(query.sort ? { sort: query.sort } : {}),
					page: String(query.page),
					limit: String(query.limit),
				},
			});
			if (!res.ok) {
				throw await parseAdminOpsError(res, "Gagal memuat daftar tiket RMA.");
			}
			return (await res.json()) as AdminReturnsListResponse;
		},
	});

export function useAdminReturnsQuery(query: AdminReturnsQuery) {
	return useQuery(adminReturnsQueryOptions(query));
}

export const adminReturnDetailQueryOptions = (returnId: string) =>
	queryOptions({
		queryKey: adminOperationsKeys.returnsDetail(returnId),
		enabled: Boolean(returnId),
		staleTime: 1000 * 10,
		queryFn: async (): Promise<RmaActionResponse> => {
			const client = await getIsomorphicApi();
			const res = await client.admin.returns[":id"].$get({
				param: { id: returnId },
			});
			if (!res.ok) {
				throw await parseAdminOpsError(res, "Gagal memuat detail tiket RMA.");
			}
			return (await res.json()) as RmaActionResponse;
		},
	});

export function useAdminReturnDetailQuery(returnId: string) {
	return useQuery(adminReturnDetailQueryOptions(returnId));
}

export const adminRefundsQueryOptions = (query: AdminRefundsQuery) =>
	queryOptions({
		queryKey: adminOperationsKeys.refundsList(query),
		staleTime: 1000 * 10,
		queryFn: async (): Promise<AdminRefundsListResponse> => {
			const client = await getIsomorphicApi();
			const res = await client.admin.refunds.$get({
				query: {
					...(query.status ? { status: query.status } : {}),
					...(query.refundChannel
						? { refundChannel: query.refundChannel }
						: {}),
					page: String(query.page),
					limit: String(query.limit),
				},
			});
			if (!res.ok) {
				throw await parseAdminOpsError(
					res,
					"Gagal memuat daftar catatan refund.",
				);
			}
			return (await res.json()) as AdminRefundsListResponse;
		},
	});

export function useAdminRefundsQuery(query: AdminRefundsQuery) {
	return useQuery(adminRefundsQueryOptions(query));
}

export function useReviewRmaMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (params: {
			returnId: string;
			payload: ReviewRmaRequestInput;
		}): Promise<RmaActionResponse> => {
			const res = await api.admin.returns[":id"].reviews.$patch({
				param: { id: params.returnId },
				json: params.payload,
			});
			if (!res.ok) {
				throw await parseAdminOpsError(res, "Gagal memproses review RMA.");
			}
			return (await res.json()) as RmaActionResponse;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({
				queryKey: adminOperationsKeys.returns,
			});
		},
	});
}

export function useCompleteQcMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (params: {
			returnId: string;
			payload: QcRmaInspectionInput;
		}): Promise<RmaActionResponse> => {
			const res = await api.admin.returns[":id"]["qc-inspections"].$patch({
				param: { id: params.returnId },
				json: params.payload,
			});
			if (!res.ok) {
				throw await parseAdminOpsError(res, "Gagal menyimpan hasil QC.");
			}
			return (await res.json()) as RmaActionResponse;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({
				queryKey: adminOperationsKeys.returns,
			});
		},
	});
}

export function useExecuteAdminRefundMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (params: {
			returnId: string;
			payload: ExecuteAdminRefundInput;
		}): Promise<RefundActionResponse> => {
			const res = await api.admin.returns[":id"].refund.$post({
				param: { id: params.returnId },
				json: params.payload,
			});
			if (!res.ok) {
				throw await parseAdminOpsError(
					res,
					"Gagal mengeksekusi pengembalian dana.",
				);
			}
			return (await res.json()) as RefundActionResponse;
		},
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: adminOperationsKeys.returns,
				}),
				queryClient.invalidateQueries({
					queryKey: adminOperationsKeys.refunds,
				}),
			]);
		},
	});
}

export function useConfirmManualRefundMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (params: {
			refundId: string;
			payload: ConfirmManualRefundInput;
		}): Promise<RefundActionResponse> => {
			const res = await api.admin.refunds[":id"].$patch({
				param: { id: params.refundId },
				json: params.payload,
			});
			if (!res.ok) {
				throw await parseAdminOpsError(
					res,
					"Gagal mengonfirmasi bukti transfer bank manual.",
				);
			}
			return (await res.json()) as RefundActionResponse;
		},
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: adminOperationsKeys.returns,
				}),
				queryClient.invalidateQueries({
					queryKey: adminOperationsKeys.refunds,
				}),
			]);
		},
	});
}
