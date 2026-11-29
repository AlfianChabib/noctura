import { motion } from "framer-motion";
import { Heart } from "lucide-react";
import type * as React from "react";
import { authClient } from "@/lib/auth-client";
import {
	useToggleWishlistMutation,
	useWishlistQuery,
} from "@/lib/queries/wishlist";
import { cn } from "@/lib/utils";
import type { ProductListItem } from "@/server/services/catalog.service";
import { authModalActions } from "@/store/auth-modal.store";

export interface WishlistButtonProps {
	productId: string;
	variantId?: string | null;
	productName?: string;
	optimisticProduct?: ProductListItem;
	appearance?: "card" | "outline";
	className?: string;
}

export function WishlistButton({
	productId,
	variantId,
	productName = "this piece",
	optimisticProduct,
	appearance = "outline",
	className,
}: WishlistButtonProps) {
	const { data: session } = authClient.useSession();
	const { wishlistedProductIds } = useWishlistQuery();
	const toggleMutation = useToggleWishlistMutation();

	const isWishlisted =
		Boolean(session?.user) && wishlistedProductIds.has(productId);

	const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
		event.preventDefault();
		event.stopPropagation();

		if (!session?.user) {
			const redirect =
				typeof window !== "undefined"
					? window.location.pathname + window.location.search
					: "/products";
			authModalActions.open({
				reason: `Sign in to save ${productName} to your wishlist across devices.`,
				redirect,
			});
			return;
		}

		toggleMutation.mutate({
			productId,
			variantId: variantId ?? null,
			optimisticProduct,
		});
	};

	const label = isWishlisted
		? `Remove ${productName} from wishlist`
		: `Save ${productName} to wishlist`;

	if (appearance === "card") {
		return (
			<motion.button
				type="button"
				whileTap={{ scale: 0.88 }}
				onClick={handleClick}
				aria-label={label}
				aria-pressed={isWishlisted}
				data-testid={`wishlist-button-${productId}`}
				data-wishlisted={isWishlisted ? "true" : "false"}
				className={cn(
					"inline-flex h-9 w-9 items-center justify-center rounded-none bg-background/85 text-foreground backdrop-blur-xs transition-opacity duration-200 hover:bg-background focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
					className,
				)}
			>
				<Heart
					className={cn(
						"h-4 w-4 stroke-[1.5] transition-colors duration-150",
						isWishlisted
							? "fill-rose-600 text-rose-600 dark:fill-rose-500 dark:text-rose-500"
							: "text-foreground",
					)}
				/>
			</motion.button>
		);
	}

	return (
		<motion.button
			type="button"
			whileTap={{ scale: 0.92 }}
			onClick={handleClick}
			aria-label={label}
			aria-pressed={isWishlisted}
			data-testid={`wishlist-button-${productId}`}
			data-wishlisted={isWishlisted ? "true" : "false"}
			className={cn(
				"inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-none border border-foreground/25 bg-transparent text-foreground transition-colors duration-200 hover:border-foreground hover:bg-secondary/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
				isWishlisted && "border-rose-600/40 dark:border-rose-500/40",
				className,
			)}
		>
			<Heart
				className={cn(
					"h-4 w-4 stroke-[1.5] transition-colors duration-150",
					isWishlisted
						? "fill-rose-600 text-rose-600 dark:fill-rose-500 dark:text-rose-500"
						: "text-foreground",
				)}
			/>
		</motion.button>
	);
}
