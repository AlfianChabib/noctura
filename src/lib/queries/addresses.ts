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
	CreateAddressInput,
	CreateAddressResponse,
	DeleteAddressResponse,
	UserAddressListResponse,
} from "@/shared/schemas/address";
import { toastActions } from "@/store/toast.store";

export const addressKeys = {
	all: ["addresses"] as const,
	list: () => [...addressKeys.all, "list"] as const,
};

export class AddressApiError extends Error {
	readonly status: number;

	constructor(message: string, status: number) {
		super(message);
		this.name = "AddressApiError";
		this.status = status;
	}
}

export const addressesQueryOptions = () =>
	queryOptions({
		queryKey: addressKeys.list(),
		staleTime: 1000 * 60,
		queryFn: async (): Promise<UserAddressListResponse> => {
			const client = await getIsomorphicApi();
			const res = await client.addresses.$get();
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal memuat daftar alamat pengiriman.",
				);
				throw new AddressApiError(message, res.status);
			}
			return (await res.json()) as UserAddressListResponse;
		},
	});

export function useAddressesQuery() {
	return useQuery(addressesQueryOptions());
}

export function useCreateAddressMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (
			input: CreateAddressInput,
		): Promise<CreateAddressResponse> => {
			const res = await api.addresses.$post({
				json: {
					...input,
					isDefault: input.isDefault ?? false,
				},
			});
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal menyimpan alamat pengiriman.",
				);
				throw new AddressApiError(message, res.status);
			}
			return (await res.json()) as CreateAddressResponse;
		},
		onSuccess: (data) => {
			void queryClient.invalidateQueries({ queryKey: addressKeys.all });
			toastActions.success(
				"Alamat tersimpan",
				`${data.address.label} · ${data.address.subdistrictName}, ${data.address.cityName}`,
			);
		},
		onError: (error: Error) => {
			toastActions.error("Gagal menyimpan alamat", error.message);
		},
	});
}

export function useSetDefaultAddressMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (addressId: string): Promise<CreateAddressResponse> => {
			const res = await api.addresses[":id"].default.$patch({
				param: { id: addressId },
			});
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal mengubah alamat utama.",
				);
				throw new AddressApiError(message, res.status);
			}
			return (await res.json()) as CreateAddressResponse;
		},
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: addressKeys.all });
		},
		onError: (error: Error) => {
			toastActions.error("Gagal memperbarui alamat utama", error.message);
		},
	});
}

export function useDeleteAddressMutation() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: async (addressId: string): Promise<DeleteAddressResponse> => {
			const res = await api.addresses[":id"].$delete({
				param: { id: addressId },
			});
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal menghapus alamat pengiriman.",
				);
				throw new AddressApiError(message, res.status);
			}
			return (await res.json()) as DeleteAddressResponse;
		},
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: addressKeys.all });
			toastActions.success("Alamat dihapus");
		},
		onError: (error: Error) => {
			toastActions.error("Gagal menghapus alamat", error.message);
		},
	});
}
