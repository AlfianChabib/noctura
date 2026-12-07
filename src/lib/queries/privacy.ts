import {
	queryOptions,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import {
	getApiErrorMessage,
	getIsomorphicApi,
} from "@/lib/queries/isomorphic-api";
import type {
	AdminDsrQueueQuery,
	AdminDsrQueueResponse,
	AnonymizeAccountResponse,
	CreateDsrRequestInput,
	CreateDsrRequestResponse,
	CustomerPrivacyOverviewResponse,
	DsrEscalationSweepResponse,
	ExecuteAnonymizationInput,
	MaskExpiredOrdersInput,
	MaskExpiredOrdersResponse,
	PortabilityExportInput,
	PortabilityExportResponse,
	RecordConsentsInput,
	RecordConsentsResponse,
	UpdateAdminDsrResponse,
	UpdateAdminDsrStatusInput,
} from "@/shared/schemas/privacy";

export const privacyKeys = {
	all: ["privacy"] as const,
	overview: () => [...privacyKeys.all, "overview"] as const,
	adminQueue: (filter: Partial<AdminDsrQueueQuery>) =>
		[...privacyKeys.all, "admin-queue", filter] as const,
};

export class PrivacyApiError extends Error {
	readonly status: number;
	readonly code?: string;
	readonly details?: Record<string, unknown>;

	constructor(
		message: string,
		status: number,
		code?: string,
		details?: Record<string, unknown>,
	) {
		super(message);
		this.name = "PrivacyApiError";
		this.status = status;
		this.code = code;
		this.details = details;
	}
}

async function parsePrivacyApiError(
	res: { status: number; json(): Promise<unknown> },
	fallback: string,
): Promise<PrivacyApiError> {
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

	const nested = typeof raw?.error === "object" ? raw.error : null;
	const message =
		nested?.message ||
		(typeof raw?.error === "string" ? raw.error : undefined) ||
		raw?.message ||
		`${fallback} (HTTP ${res.status}).`;

	return new PrivacyApiError(
		message,
		res.status,
		nested?.code,
		nested?.details,
	);
}

export const privacyOverviewQueryOptions = () =>
	queryOptions({
		queryKey: privacyKeys.overview(),
		staleTime: 1000 * 15,
		queryFn: async (): Promise<CustomerPrivacyOverviewResponse> => {
			const client = await getIsomorphicApi();
			const res = await client.privacy.$get();
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal memuat informasi privasi & persetujuan Anda.",
				);
				throw new PrivacyApiError(message, res.status);
			}
			return (await res.json()) as CustomerPrivacyOverviewResponse;
		},
	});

export function usePrivacyOverviewQuery(enabled = true) {
	return useQuery({
		...privacyOverviewQueryOptions(),
		enabled,
	});
}

export function useRecordConsentsMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (
			payload: RecordConsentsInput,
		): Promise<RecordConsentsResponse> => {
			const res = await api.privacy.consents.$post({
				json: payload,
			});
			if (!res.ok) {
				throw await parsePrivacyApiError(
					res,
					"Gagal menyimpan preferensi persetujuan privasi.",
				);
			}
			return (await res.json()) as RecordConsentsResponse;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({
				queryKey: privacyKeys.overview(),
			});
		},
	});
}

export function useCreateDsrRequestMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (
			payload: CreateDsrRequestInput,
		): Promise<CreateDsrRequestResponse> => {
			const res = await api.privacy.requests.$post({
				json: payload,
			});
			if (!res.ok) {
				throw await parsePrivacyApiError(
					res,
					"Gagal mengajukan permintaan hak subjek data (UU PDP).",
				);
			}
			return (await res.json()) as CreateDsrRequestResponse;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({
				queryKey: privacyKeys.all,
			});
		},
	});
}

export function useExportPortabilityMutation() {
	return useMutation({
		mutationFn: async (
			payload: PortabilityExportInput,
		): Promise<PortabilityExportResponse> => {
			const res = await api.privacy.exports.$post({
				json: payload,
			});
			if (!res.ok) {
				throw await parsePrivacyApiError(
					res,
					"Gagal mengekspor data pribadi terenkripsi.",
				);
			}
			return (await res.json()) as PortabilityExportResponse;
		},
	});
}

export const adminDsrQueueQueryOptions = (
	filter: Partial<AdminDsrQueueQuery> = {},
) => {
	const resolved: AdminDsrQueueQuery = {
		status: filter.status ?? "active",
		slaState: filter.slaState ?? "all",
		requestType: filter.requestType ?? "all",
		search: filter.search?.trim() || undefined,
		sort: filter.sort ?? "deadline_asc",
		page: filter.page ?? 1,
		limit: filter.limit ?? 20,
	};

	return queryOptions({
		queryKey: privacyKeys.adminQueue(resolved),
		staleTime: 1000 * 15,
		queryFn: async (): Promise<AdminDsrQueueResponse> => {
			const client = await getIsomorphicApi();
			const res = await client.admin.privacy.dsr.$get({
				query: {
					status: resolved.status,
					slaState: resolved.slaState,
					...(resolved.requestType && resolved.requestType !== "all"
						? { requestType: resolved.requestType }
						: {}),
					...(resolved.search ? { search: resolved.search } : {}),
					...(resolved.sort ? { sort: resolved.sort } : {}),
					page: String(resolved.page),
					limit: String(resolved.limit),
				},
			});
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal memuat antrean DSR UU PDP.",
				);
				throw new PrivacyApiError(message, res.status);
			}
			return (await res.json()) as AdminDsrQueueResponse;
		},
	});
};

export function useAdminDsrQueueQuery(
	filter: Partial<AdminDsrQueueQuery> = {},
	enabled = true,
) {
	return useQuery({
		...adminDsrQueueQueryOptions(filter),
		enabled,
	});
}

export function useCheckDsrEscalationsMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (): Promise<DsrEscalationSweepResponse> => {
			const res = await api.admin.privacy.dsr["check-escalations"].$post();
			if (!res.ok) {
				throw await parsePrivacyApiError(
					res,
					"Gagal menjalankan pemeriksaan eskalasi SLA H-24 jam.",
				);
			}
			return (await res.json()) as DsrEscalationSweepResponse;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({
				queryKey: privacyKeys.all,
			});
		},
	});
}

export function useUpdateAdminDsrStatusMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async ({
			dsrId,
			payload,
		}: {
			dsrId: string;
			payload: UpdateAdminDsrStatusInput;
		}): Promise<UpdateAdminDsrResponse> => {
			const res = await api.admin.privacy.dsr[":id"].$patch({
				param: { id: dsrId },
				json: payload,
			});
			if (!res.ok) {
				throw await parsePrivacyApiError(
					res,
					"Gagal memperbarui status tiket DSR.",
				);
			}
			return (await res.json()) as UpdateAdminDsrResponse;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({
				queryKey: privacyKeys.all,
			});
		},
	});
}

export function useExportAdminDsrMutation() {
	return useMutation({
		mutationFn: async ({
			dsrId,
			payload = {},
		}: {
			dsrId: string;
			payload?: PortabilityExportInput;
		}): Promise<PortabilityExportResponse> => {
			const res = await api.admin.privacy.dsr[":id"].export.$post({
				param: { id: dsrId },
				json: payload,
			});
			if (!res.ok) {
				throw await parsePrivacyApiError(
					res,
					"Gagal menghasilkan salinan data JSON terenkripsi untuk tiket DSR.",
				);
			}
			return (await res.json()) as PortabilityExportResponse;
		},
	});
}

export function useAnonymizeByDsrMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async ({
			dsrId,
			payload = {},
		}: {
			dsrId: string;
			payload?: ExecuteAnonymizationInput;
		}): Promise<AnonymizeAccountResponse> => {
			const res = await api.admin.privacy.dsr[":id"].anonymizations.$post({
				param: { id: dsrId },
				json: payload,
			});
			if (!res.ok) {
				throw await parsePrivacyApiError(
					res,
					"Gagal mengeksekusi anonimisasi akun UU PDP.",
				);
			}
			return (await res.json()) as AnonymizeAccountResponse;
		},
		onSuccess: async () => {
			await queryClient.invalidateQueries({
				queryKey: privacyKeys.all,
			});
		},
	});
}

export function useMaskExpiredOrdersMutation() {
	return useMutation({
		mutationFn: async (
			payload: MaskExpiredOrdersInput = { dryRun: false },
		): Promise<MaskExpiredOrdersResponse> => {
			const res = await api.admin.privacy.orders["mask-expired"].$post({
				json: payload,
			});
			if (!res.ok) {
				throw await parsePrivacyApiError(
					res,
					"Gagal melakukan masking pesanan historis pasca-H+7.",
				);
			}
			return (await res.json()) as MaskExpiredOrdersResponse;
		},
	});
}
