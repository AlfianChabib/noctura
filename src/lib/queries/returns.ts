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
import { orderKeys } from "@/lib/queries/orders";
import type {
	ManualBankAccountInput,
	PaymentRefundDto,
} from "@/shared/schemas/refunds";
import type {
	CreateRmaRequestInput,
	OrderReturnsContextResponse,
	RmaActionResponse,
	ShipBackRmaInput,
} from "@/shared/schemas/returns";

export const returnKeys = {
	all: ["returns"] as const,
	byOrder: (orderId: string) => [...returnKeys.all, "order", orderId] as const,
};

export class ReturnApiError extends Error {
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
		this.name = "ReturnApiError";
		this.status = status;
		this.code = code;
		this.details = details;
	}
}

async function parseReturnApiError(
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

export const orderReturnsQueryOptions = (orderId: string, enabled = true) =>
	queryOptions({
		queryKey: returnKeys.byOrder(orderId),
		enabled: Boolean(orderId) && enabled,
		staleTime: 1000 * 15,
		queryFn: async (): Promise<OrderReturnsContextResponse> => {
			const client = await getIsomorphicApi();
			const res = await client.orders[":id"].returns.$get({
				param: { id: orderId },
			});
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal memuat informasi retur pesanan.",
				);
				throw new ReturnApiError(message, res.status);
			}
			return (await res.json()) as OrderReturnsContextResponse;
		},
	});

export function useOrderReturnsQuery(orderId: string, enabled = true) {
	return useQuery(orderReturnsQueryOptions(orderId, enabled));
}

export function useCreateRmaMutation(orderId: string) {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (
			payload: CreateRmaRequestInput,
		): Promise<RmaActionResponse> => {
			const res = await api.orders[":id"].returns.$post({
				param: { id: orderId },
				json: payload,
			});
			if (!res.ok) {
				throw await parseReturnApiError(
					res,
					"Gagal mengajukan retur atau tukar ukuran.",
				);
			}
			return (await res.json()) as RmaActionResponse;
		},
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: returnKeys.byOrder(orderId),
				}),
				queryClient.invalidateQueries({ queryKey: orderKeys.detail(orderId) }),
				queryClient.invalidateQueries({ queryKey: orderKeys.lists() }),
			]);
		},
	});
}

export function useShipBackRmaMutation(orderId: string) {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (params: {
			returnId: string;
			payload: ShipBackRmaInput;
		}): Promise<RmaActionResponse> => {
			const res = await api.returns[":id"]["ship-back"].$patch({
				param: { id: params.returnId },
				json: params.payload,
			});
			if (!res.ok) {
				throw await parseReturnApiError(
					res,
					"Gagal menyimpan nomor resi pengiriman balik.",
				);
			}
			return (await res.json()) as RmaActionResponse;
		},
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: returnKeys.byOrder(orderId),
				}),
				queryClient.invalidateQueries({ queryKey: orderKeys.detail(orderId) }),
			]);
		},
	});
}

export function useSwitchRmaToRefundMutation(orderId: string) {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (returnId: string): Promise<RmaActionResponse> => {
			const res = await api.returns[":id"]["switch-to-refund"].$patch({
				param: { id: returnId },
			});
			if (!res.ok) {
				throw await parseReturnApiError(
					res,
					"Gagal mengalihkan pengajuan ke jalur refund.",
				);
			}
			return (await res.json()) as RmaActionResponse;
		},
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: returnKeys.byOrder(orderId),
				}),
				queryClient.invalidateQueries({ queryKey: orderKeys.detail(orderId) }),
			]);
		},
	});
}

export function useSubmitRefundBankInfoMutation(orderId: string) {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (params: {
			returnId: string;
			payload: ManualBankAccountInput;
		}): Promise<{ refund: PaymentRefundDto }> => {
			const res = await api.returns[":id"]["refund-bank-info"].$patch({
				param: { id: params.returnId },
				json: params.payload,
			});
			if (!res.ok) {
				throw await parseReturnApiError(
					res,
					"Gagal menyimpan data rekening tujuan refund.",
				);
			}
			return (await res.json()) as { refund: PaymentRefundDto };
		},
		onSuccess: async () => {
			await Promise.all([
				queryClient.invalidateQueries({
					queryKey: returnKeys.byOrder(orderId),
				}),
				queryClient.invalidateQueries({ queryKey: orderKeys.detail(orderId) }),
			]);
		},
	});
}
