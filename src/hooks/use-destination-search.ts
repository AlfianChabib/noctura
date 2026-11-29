import { useEffect, useState } from "react";
import {
	MIN_DESTINATION_SEARCH_LENGTH,
	useDestinationSearchQuery,
} from "@/lib/queries/shipping";
import { DEFAULT_DESTINATION_SEARCH_LIMIT } from "@/shared/schemas/shipping";

export const DEFAULT_DESTINATION_DEBOUNCE_MS = 400;

/**
 * Delays propagating rapid value changes until the caller pauses for `delayMs`.
 */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
	const [debounced, setDebounced] = useState(value);

	useEffect(() => {
		if (delayMs <= 0) {
			setDebounced(value);
			return;
		}

		const timer = setTimeout(() => {
			setDebounced(value);
		}, delayMs);

		return () => {
			clearTimeout(timer);
		};
	}, [value, delayMs]);

	return debounced;
}

export interface UseDestinationSearchOptions {
	initialQuery?: string;
	debounceMs?: number;
	limit?: number;
	offset?: number;
}

/**
 * Debounced RajaOngkir V2 subdistrict/postal-code search hook for checkout forms.
 */
export function useDestinationSearch({
	initialQuery = "",
	debounceMs = DEFAULT_DESTINATION_DEBOUNCE_MS,
	limit = DEFAULT_DESTINATION_SEARCH_LIMIT,
	offset = 0,
}: UseDestinationSearchOptions = {}) {
	const [query, setQuery] = useState(initialQuery);
	const debouncedQuery = useDebouncedValue(query.trim(), debounceMs);
	const destinationQuery = useDestinationSearchQuery(
		debouncedQuery,
		limit,
		offset,
	);

	const isQueryReady = debouncedQuery.length >= MIN_DESTINATION_SEARCH_LENGTH;

	return {
		query,
		setQuery,
		debouncedQuery,
		isQueryReady,
		destinations: isQueryReady ? (destinationQuery.data?.items ?? []) : [],
		cacheHit: destinationQuery.data?.cacheHit ?? false,
		isLoading: isQueryReady && destinationQuery.isLoading,
		isFetching: isQueryReady && destinationQuery.isFetching,
		isError: destinationQuery.isError,
		error: destinationQuery.error,
	};
}
