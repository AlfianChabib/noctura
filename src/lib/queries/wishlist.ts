import {
	queryOptions,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "@/lib/api-client";
import { authClient } from "@/lib/auth-client";
import {
	getApiErrorMessage,
	getIsomorphicApi,
} from "@/lib/queries/isomorphic-api";
import type { ProductListItem } from "@/server/services/catalog.service";
import type {
	WishlistItem,
	WishlistListResponse,
	WishlistToggleResponse,
} from "@/server/services/wishlist.service";
import { authModalActions } from "@/store/auth-modal.store";
import { toastActions } from "@/store/toast.store";

export const wishlistKeys = {
	all: ["wishlist"] as const,
	list: () => [...wishlistKeys.all, "list"] as const,
};

export class WishlistApiError extends Error {
	readonly status: number;

	constructor(message: string, status: number) {
		super(message);
		this.name = "WishlistApiError";
		this.status = status;
	}
}

export interface OptimisticToggleInput {
	productId: string;
	variantId?: string | null;
	optimisticProduct?: ProductListItem;
}

export function buildOptimisticWishlistResponse(
	previous: WishlistListResponse | undefined,
	input: OptimisticToggleInput,
): WishlistListResponse {
	const currentItems = previous?.items ?? [];
	const alreadySaved = currentItems.some(
		(item) => item.productId === input.productId,
	);

	if (alreadySaved) {
		return {
			items: currentItems.filter((item) => item.productId !== input.productId),
		};
	}

	const placeholderProduct: ProductListItem = input.optimisticProduct ?? {
		id: input.productId,
		slug: "",
		parentSku: "",
		name: "Saved Piece",
		brand: "Noctura",
		genderAudience: "unisex",
		fitType: null,
		basePriceIdr: 0,
		publishedAt: null,
		category: { id: "", name: "", slug: "" },
		priceRange: {
			minPriceIdr: 0,
			maxPriceIdr: 0,
			compareAtMinPriceIdr: null,
		},
		colors: [],
		sizes: [],
		totalAvailableStock: 0,
		inStock: true,
		primaryImage: null,
		hoverImage: null,
	};

	const optimisticEntry: WishlistItem = {
		id: `optimistic-${input.productId}`,
		productId: input.productId,
		variantId: input.variantId ?? null,
		createdAt: new Date().toISOString(),
		product: placeholderProduct,
		variants: [],
		selectedVariant: null,
	};

	return {
		items: [optimisticEntry, ...currentItems],
	};
}

export function wishlistQueryOptions() {
	return queryOptions({
		queryKey: wishlistKeys.list(),
		staleTime: 30_000,
		queryFn: async (): Promise<WishlistListResponse> => {
			const client = await getIsomorphicApi();
			const res = await client.wishlist.$get();
			if ((res.status as number) === 401) {
				return { items: [] };
			}
			if (!res.ok) {
				throw new WishlistApiError(
					await getApiErrorMessage(res, "Failed to load wishlist"),
					res.status,
				);
			}
			return res.json();
		},
	});
}

export function useWishlistQuery() {
	const { data: session } = authClient.useSession();
	const isAuthenticated = Boolean(session?.user);

	const query = useQuery({
		...wishlistQueryOptions(),
		enabled: isAuthenticated,
	});

	const items = useMemo(
		() => (isAuthenticated ? (query.data?.items ?? []) : []),
		[isAuthenticated, query.data?.items],
	);

	const wishlistedProductIds = useMemo(
		() => new Set(items.map((item) => item.productId)),
		[items],
	);

	return {
		...query,
		isAuthenticated,
		items,
		wishlistedProductIds,
		count: items.length,
	};
}

export function useToggleWishlistMutation() {
	const queryClient = useQueryClient();

	return useMutation<
		WishlistToggleResponse,
		WishlistApiError,
		OptimisticToggleInput,
		{ previousWishlist: WishlistListResponse | undefined }
	>({
		mutationFn: async (input) => {
			const res = await api.wishlist.toggle.$post({
				json: {
					productId: input.productId,
					...(input.variantId !== undefined
						? { variantId: input.variantId }
						: {}),
				},
			});
			if (!res.ok) {
				const message = await getApiErrorMessage(
					res,
					"Failed to update wishlist",
				);
				throw new WishlistApiError(message, res.status);
			}
			return res.json();
		},
		onMutate: async (variables) => {
			await queryClient.cancelQueries({ queryKey: wishlistKeys.list() });
			const previousWishlist = queryClient.getQueryData<WishlistListResponse>(
				wishlistKeys.list(),
			);

			queryClient.setQueryData<WishlistListResponse>(
				wishlistKeys.list(),
				(old) => buildOptimisticWishlistResponse(old, variables),
			);

			return { previousWishlist };
		},
		onError: (error, _variables, context) => {
			if (context?.previousWishlist !== undefined) {
				queryClient.setQueryData(wishlistKeys.list(), context.previousWishlist);
			} else {
				queryClient.setQueryData<WishlistListResponse>(wishlistKeys.list(), {
					items: [],
				});
			}

			if (error.status === 401) {
				authModalActions.open({
					reason:
						"Your session has expired. Sign in to save pieces to your wishlist.",
					redirect:
						typeof window !== "undefined"
							? window.location.pathname + window.location.search
							: undefined,
				});
				return;
			}

			toastActions.error(
				"Could not update wishlist",
				error.message ||
					"Connection interrupted. Your previous state was restored.",
			);
		},
		onSettled: () => {
			void queryClient.invalidateQueries({ queryKey: wishlistKeys.list() });
		},
	});
}
