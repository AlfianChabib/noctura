import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { authClient } from "@/lib/auth-client";
import {
	cartKeys,
	cartQueryOptions,
	useMergeCartMutation,
} from "@/lib/queries/cart";
import { guestCartActions, useGuestCartStore } from "@/store/guest-cart.store";

export function useSyncCart() {
	const { data: session, isPending } = authClient.useSession();
	const queryClient = useQueryClient();
	const mergeMutation = useMergeCartMutation();
	const processedUserRef = useRef<string | null>(null);

	useEffect(() => {
		if (isPending) {
			return;
		}

		const userId = session?.user?.id;

		if (!userId) {
			processedUserRef.current = null;
			return;
		}

		if (processedUserRef.current === userId) {
			return;
		}

		const guestItems = useGuestCartStore.getState().items;
		if (guestItems.length === 0) {
			processedUserRef.current = userId;
			return;
		}

		processedUserRef.current = userId;

		mergeMutation.mutate(
			{
				items: guestItems.map((item) => ({
					variantId: item.variantId,
					quantity: item.quantity,
				})),
			},
			{
				onSuccess: () => {
					guestCartActions.clearCart();
					void queryClient.invalidateQueries(cartQueryOptions());
					void queryClient.invalidateQueries({ queryKey: cartKeys.all });
				},
				onError: () => {
					// Allow retry on failure
					processedUserRef.current = null;
				},
			},
		);
	}, [session?.user?.id, isPending, mergeMutation, queryClient]);

	return {
		isSyncing: mergeMutation.isPending,
		isSuccess: mergeMutation.isSuccess,
		error: mergeMutation.error,
	};
}
