import {
	keepPreviousData,
	queryOptions,
	useMutation,
	useQuery,
} from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import {
	getApiErrorMessage,
	getIsomorphicApi,
} from "@/lib/queries/isomorphic-api";
import {
	DEFAULT_DESTINATION_SEARCH_LIMIT,
	type DestinationSearchResponse,
	type ShippingQuoteRequest,
	type ShippingQuoteResponse,
} from "@/shared/schemas/shipping";

export const MIN_DESTINATION_SEARCH_LENGTH = 2;
export const DESTINATION_STALE_TIME_MS = 1000 * 60 * 60;

export const shippingKeys = {
	all: ["shipping"] as const,
	destinations: () => [...shippingKeys.all, "destinations"] as const,
	destinationSearch: (search: string, limit: number, offset: number) =>
		[...shippingKeys.destinations(), { search, limit, offset }] as const,
	quotes: () => [...shippingKeys.all, "quotes"] as const,
};

export class ShippingApiError extends Error {
	readonly status: number;

	constructor(message: string, status: number) {
		super(message);
		this.name = "ShippingApiError";
		this.status = status;
	}
}

export function destinationSearchQueryOptions(
	search: string,
	limit = DEFAULT_DESTINATION_SEARCH_LIMIT,
	offset = 0,
) {
	const normalizedSearch = search.trim();

	return queryOptions({
		queryKey: shippingKeys.destinationSearch(normalizedSearch, limit, offset),
		enabled: normalizedSearch.length >= MIN_DESTINATION_SEARCH_LENGTH,
		staleTime: DESTINATION_STALE_TIME_MS,
		queryFn: async (): Promise<DestinationSearchResponse> => {
			const client = await getIsomorphicApi();
			const res = await client.shipping.destinations.$get({
				query: {
					search: normalizedSearch,
					limit: String(limit),
					offset: String(offset),
				},
			});

			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal mencari wilayah tujuan pengiriman.",
				);
				throw new ShippingApiError(message, res.status);
			}

			return (await res.json()) as DestinationSearchResponse;
		},
	});
}

export function useDestinationSearchQuery(
	search: string,
	limit = DEFAULT_DESTINATION_SEARCH_LIMIT,
	offset = 0,
) {
	return useQuery({
		...destinationSearchQueryOptions(search, limit, offset),
		placeholderData: keepPreviousData,
	});
}

export function useShippingQuoteMutation() {
	return useMutation({
		mutationFn: async (
			input: ShippingQuoteRequest,
		): Promise<ShippingQuoteResponse> => {
			const res = await api.shipping.quote.$post({ json: input });
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Gagal menghitung estimasi ongkos kirim.",
				);
				throw new ShippingApiError(message, res.status);
			}
			return (await res.json()) as ShippingQuoteResponse;
		},
	});
}
