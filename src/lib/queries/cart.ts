import {
	QueryClient,
	QueryClientContext,
	queryOptions,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useContext } from "react";
import { api } from "@/lib/api-client";
import { authClient } from "@/lib/auth-client";
import {
	getApiErrorMessage,
	getIsomorphicApi,
} from "@/lib/queries/isomorphic-api";
import type {
	AddCartItemInput,
	CartMergeInput,
	CartMergeResponse,
	UserCartResponse,
} from "@/shared/schemas/cart";
import { toastActions } from "@/store/toast.store";

export const cartKeys = {
	all: ["cart"] as const,
	detail: () => [...cartKeys.all, "detail"] as const,
};

export class CartApiError extends Error {
	readonly status: number;

	constructor(message: string, status: number) {
		super(message);
		this.name = "CartApiError";
		this.status = status;
	}
}

export const cartQueryOptions = () =>
	queryOptions({
		queryKey: cartKeys.detail(),
		queryFn: async (): Promise<UserCartResponse> => {
			const activeApi = await getIsomorphicApi();
			const res = await activeApi.cart.$get();

			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal memuat keranjang belanja.",
				);
				throw new CartApiError(message, res.status);
			}

			return (await res.json()) as UserCartResponse;
		},
		staleTime: 1000 * 30,
	});

const DISABLED_FALLBACK_QUERY_CLIENT = new QueryClient();

export function useCart() {
	const contextQueryClient = useContext(QueryClientContext);
	const { data: session } = authClient.useSession();
	const isAuthenticated = Boolean(session?.user);

	return useQuery(
		{
			...cartQueryOptions(),
			enabled: Boolean(contextQueryClient) && isAuthenticated,
		},
		contextQueryClient ?? DISABLED_FALLBACK_QUERY_CLIENT,
	);
}

export function useAddCartItemMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (input: AddCartItemInput): Promise<UserCartResponse> => {
			const res = await api.cart.items.$post({
				json: {
					variantId: input.variantId,
					quantity: input.quantity ?? 1,
				},
			});
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal menambahkan produk ke keranjang.",
				);
				throw new CartApiError(message, res.status);
			}
			return (await res.json()) as UserCartResponse;
		},
		onSuccess: (updatedCart) => {
			queryClient.setQueryData(cartKeys.detail(), updatedCart);
			void queryClient.invalidateQueries({ queryKey: cartKeys.all });
		},
	});
}

export function useMergeCartMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (input: CartMergeInput): Promise<CartMergeResponse> => {
			const res = await api.cart.merge.$post({ json: input });
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal menggabungkan keranjang belanja.",
				);
				throw new CartApiError(message, res.status);
			}
			return (await res.json()) as CartMergeResponse;
		},
		onSuccess: (data) => {
			queryClient.setQueryData(cartKeys.detail(), data.cart);
			void queryClient.invalidateQueries({ queryKey: cartKeys.all });

			if (data.adjustments.length > 0) {
				const adjustmentMessages = data.adjustments
					.map((adj) => adj.message)
					.join("\n");
				toastActions.show({
					title: "Penyesuaian Stok Keranjang",
					description: adjustmentMessages,
					variant: "default",
				});
			}
		},
		onError: (error: Error) => {
			toastActions.show({
				title: "Gagal Menggabungkan Keranjang",
				description: error.message,
				variant: "error",
			});
		},
	});
}

export function useUpdateCartItemMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async ({
			variantId,
			quantity,
		}: {
			variantId: string;
			quantity: number;
		}): Promise<UserCartResponse> => {
			const res = await api.cart.items[":variantId"].$patch({
				param: { variantId },
				json: { quantity },
			});
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal memperbarui kuantitas produk.",
				);
				throw new CartApiError(message, res.status);
			}
			return (await res.json()) as UserCartResponse;
		},
		onSuccess: (updatedCart) => {
			queryClient.setQueryData(cartKeys.detail(), updatedCart);
			void queryClient.invalidateQueries({ queryKey: cartKeys.all });
		},
		onError: (error: Error) => {
			toastActions.show({
				title: "Gagal Memperbarui Keranjang",
				description: error.message,
				variant: "error",
			});
		},
	});
}

export function useRemoveCartItemMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (variantId: string): Promise<UserCartResponse> => {
			const res = await api.cart.items[":variantId"].$delete({
				param: { variantId },
			});
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal menghapus produk dari keranjang.",
				);
				throw new CartApiError(message, res.status);
			}
			return (await res.json()) as UserCartResponse;
		},
		onSuccess: (updatedCart) => {
			queryClient.setQueryData(cartKeys.detail(), updatedCart);
			void queryClient.invalidateQueries({ queryKey: cartKeys.all });
		},
		onError: (error: Error) => {
			toastActions.show({
				title: "Gagal Menghapus Item",
				description: error.message,
				variant: "error",
			});
		},
	});
}

export function useClearCartMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (): Promise<UserCartResponse> => {
			const res = await api.cart.$delete();
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal mengosongkan keranjang.",
				);
				throw new CartApiError(message, res.status);
			}
			return (await res.json()) as UserCartResponse;
		},
		onSuccess: (updatedCart) => {
			queryClient.setQueryData(cartKeys.detail(), updatedCart);
			void queryClient.invalidateQueries({ queryKey: cartKeys.all });
		},
		onError: (error: Error) => {
			toastActions.show({
				title: "Gagal Mengosongkan Keranjang",
				description: error.message,
				variant: "error",
			});
		},
	});
}
