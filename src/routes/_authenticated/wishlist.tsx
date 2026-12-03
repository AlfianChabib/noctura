import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Heart, ShoppingBag, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { formatIdr } from "@/lib/format";
import { buildFashionImageUrl, buildFashionLqipUrl } from "@/lib/imagekit";
import { useAddCartItemMutation } from "@/lib/queries/cart";
import {
	useToggleWishlistMutation,
	wishlistQueryOptions,
} from "@/lib/queries/wishlist";
import type {
	WishlistItem,
	WishlistVariantOption,
} from "@/shared/types/wishlist";
import { toastActions } from "@/store/toast.store";
import { uiActions } from "@/store/ui.store";

export const Route = createFileRoute("/_authenticated/wishlist")({
	loader: async ({ context }) => {
		await context.queryClient.ensureQueryData(wishlistQueryOptions());
	},
	component: WishlistPage,
});

function resolveDefaultVariant(
	item: WishlistItem,
	overrideVariantId?: string,
): WishlistVariantOption | null {
	if (overrideVariantId) {
		const matched = item.variants.find((v) => v.id === overrideVariantId);
		if (matched) return matched;
	}
	if (item.selectedVariant && item.selectedVariant.availableQuantity > 0) {
		return item.selectedVariant;
	}
	const firstInStock = item.variants.find((v) => v.availableQuantity > 0);
	return firstInStock ?? item.selectedVariant ?? item.variants[0] ?? null;
}

function WishlistProductCard({ item }: { item: WishlistItem }) {
	const [selectedVariantByProduct, setSelectedVariantByProduct] = useState<
		string | undefined
	>(undefined);
	const toggleMutation = useToggleWishlistMutation();
	const addCartItemMutation = useAddCartItemMutation();

	const activeVariant = useMemo(
		() => resolveDefaultVariant(item, selectedVariantByProduct),
		[item, selectedVariantByProduct],
	);

	const rawImageUrl =
		item.product.colors.find(
			(color) =>
				activeVariant &&
				color.colorName.toLowerCase() === activeVariant.colorName.toLowerCase(),
		)?.primaryImageUrl ??
		item.product.primaryImage?.url ??
		"";

	const imageUrl = rawImageUrl
		? buildFashionImageUrl(rawImageUrl, { width: 800 })
		: "";
	const lqipUrl = rawImageUrl ? buildFashionLqipUrl(rawImageUrl) : "";

	const displayPrice = activeVariant
		? formatIdr(activeVariant.priceIdr)
		: item.product.priceRange.minPriceIdr ===
				item.product.priceRange.maxPriceIdr
			? formatIdr(item.product.priceRange.minPriceIdr)
			: `From ${formatIdr(item.product.priceRange.minPriceIdr)}`;

	const canMoveToBag =
		Boolean(activeVariant) &&
		(activeVariant?.availableQuantity ?? 0) > 0 &&
		item.product.inStock;

	const handleMoveToBag = async () => {
		if (!activeVariant || activeVariant.availableQuantity <= 0) {
			toastActions.error(
				"Select an available size",
				"Please choose an in-stock colour and size before moving to your bag.",
			);
			return;
		}

		try {
			await addCartItemMutation.mutateAsync({
				variantId: activeVariant.id,
				quantity: 1,
			});
		} catch (err) {
			toastActions.error(
				"Bag stock limit reached",
				err instanceof Error
					? err.message
					: `Maximum available stock (${activeVariant.availableQuantity}) for ${activeVariant.sku} is already in your bag.`,
			);
			uiActions.openCartDrawer();
			return;
		}

		toggleMutation.mutate({ productId: item.productId });
		uiActions.openCartDrawer();
		toastActions.success(
			"Moved to shopping bag",
			`${item.product.name} (${activeVariant.colorName} · Size ${activeVariant.sizeLabel})`,
		);
	};

	const handleRemove = () => {
		toggleMutation.mutate({ productId: item.productId });
	};

	return (
		<article
			data-testid={`wishlist-card-${item.productId}`}
			className="flex flex-col border border-border bg-background"
		>
			<div
				className="relative aspect-3/4 w-full overflow-hidden bg-studio bg-cover bg-center"
				style={lqipUrl ? { backgroundImage: `url(${lqipUrl})` } : undefined}
			>
				{item.product.slug ? (
					<Link
						to="/products/$slug"
						params={{ slug: item.product.slug }}
						search={
							activeVariant
								? {
										color: activeVariant.colorName,
										size: activeVariant.sizeLabel,
									}
								: {}
						}
						aria-label={`View ${item.product.name}`}
						className="block h-full w-full"
					>
						{imageUrl ? (
							<img
								src={imageUrl}
								width={800}
								height={1067}
								alt={item.product.primaryImage?.altText || item.product.name}
								loading="lazy"
								decoding="async"
								referrerPolicy="no-referrer"
								className="h-full w-full object-cover object-top transition-transform duration-300 hover:scale-[1.03]"
							/>
						) : (
							<div className="flex h-full w-full items-center justify-center bg-secondary px-4 text-center text-xs font-mono uppercase text-muted-foreground">
								{item.product.name}
							</div>
						)}
					</Link>
				) : (
					<div className="flex h-full w-full items-center justify-center bg-secondary px-4 text-center text-xs font-mono uppercase text-muted-foreground">
						{item.product.name}
					</div>
				)}

				{!item.product.inStock && (
					<Badge
						variant="outline"
						className="absolute left-3 top-3 bg-background/90 text-[10px] uppercase tracking-widest"
					>
						Sold Out
					</Badge>
				)}

				<button
					type="button"
					onClick={handleRemove}
					aria-label={`Remove ${item.product.name} from wishlist`}
					className="absolute right-3 top-3 inline-flex h-9 w-9 items-center justify-center bg-background/90 text-rose-600 transition-colors hover:bg-background focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring dark:text-rose-500"
				>
					<Heart className="h-4 w-4 fill-current stroke-[1.5]" />
				</button>
			</div>

			<div className="flex flex-1 flex-col justify-between gap-4 p-4">
				<div className="space-y-1.5">
					<div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-[0.08em] text-muted-foreground">
						<span>
							{item.product.brand}
							{item.product.category.name
								? ` · ${item.product.category.name}`
								: ""}
						</span>
						{activeVariant && (
							<span className="tabular-nums">
								{activeVariant.availableQuantity > 0
									? `${activeVariant.availableQuantity} left`
									: "Out of stock"}
							</span>
						)}
					</div>

					<div className="flex items-baseline justify-between gap-3">
						{item.product.slug ? (
							<Link
								to="/products/$slug"
								params={{ slug: item.product.slug }}
								search={
									activeVariant
										? {
												color: activeVariant.colorName,
												size: activeVariant.sizeLabel,
											}
										: {}
								}
								className="font-display text-sm font-medium leading-snug text-foreground hover:underline underline-offset-4"
							>
								{item.product.name}
							</Link>
						) : (
							<span className="font-display text-sm font-medium leading-snug text-foreground">
								{item.product.name}
							</span>
						)}

						<span className="shrink-0 text-sm tabular-nums text-foreground">
							{displayPrice}
						</span>
					</div>
				</div>

				<div className="space-y-2.5">
					{item.variants.length > 0 && (
						<Select
							value={activeVariant?.id ?? ""}
							onValueChange={(nextId) => setSelectedVariantByProduct(nextId)}
						>
							<SelectTrigger
								aria-label={`Select size and colour for ${item.product.name}`}
								className="h-9 rounded-none text-xs"
							>
								<SelectValue placeholder="Choose colour & size" />
							</SelectTrigger>
							<SelectContent>
								{item.variants.map((variant) => (
									<SelectItem
										key={variant.id}
										value={variant.id}
										disabled={variant.availableQuantity <= 0}
									>
										{variant.colorName} · Size {variant.sizeLabel}
										{variant.availableQuantity <= 0
											? " (Out of stock)"
											: ` · ${formatIdr(variant.priceIdr)}`}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					)}

					<div className="flex items-center gap-2">
						<Button
							type="button"
							size="sm"
							onClick={handleMoveToBag}
							disabled={!canMoveToBag}
							className="h-10 flex-1 text-xs uppercase tracking-wider"
						>
							<ShoppingBag className="h-3.5 w-3.5 stroke-[1.5]" />
							<span>{canMoveToBag ? "Move to Bag" : "Unavailable"}</span>
						</Button>

						<Button
							type="button"
							variant="outline"
							size="icon"
							onClick={handleRemove}
							aria-label={`Delete ${item.product.name} from wishlist`}
							className="h-10 w-10"
						>
							<Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
						</Button>
					</div>
				</div>
			</div>
		</article>
	);
}

function WishlistPage() {
	const wishlistQuery = useQuery(wishlistQueryOptions());
	const items = wishlistQuery.data?.items ?? [];

	return (
		<div className="space-y-8">
			<div className="flex flex-col gap-4 border-b border-border pb-6 sm:flex-row sm:items-end sm:justify-between">
				<div className="space-y-1">
					<p className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
						Client Atelier · Saved Pieces
					</p>
					<h1 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
						Wishlist
					</h1>
					<p className="text-xs text-muted-foreground tabular-nums">
						{items.length} {items.length === 1 ? "piece" : "pieces"} synced to
						your account across devices.
					</p>
				</div>

				<Button asChild variant="outline" size="sm">
					<Link to="/products" search={{}}>
						<span>Browse Catalog</span>
						<ArrowRight className="h-3.5 w-3.5 stroke-[1.5]" />
					</Link>
				</Button>
			</div>

			{wishlistQuery.isLoading ? (
				<div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
					{["wl-sk-1", "wl-sk-2", "wl-sk-3", "wl-sk-4"].map((key) => (
						<div key={key} className="space-y-3 border border-border p-4">
							<div className="aspect-3/4 w-full animate-pulse bg-studio" />
							<div className="h-4 w-3/4 animate-pulse bg-secondary" />
							<div className="h-9 w-full animate-pulse bg-secondary" />
						</div>
					))}
				</div>
			) : wishlistQuery.isError ? (
				<div
					role="alert"
					className="flex flex-col items-center justify-center space-y-4 border border-border px-6 py-16 text-center"
				>
					<p className="font-display text-lg font-medium text-foreground">
						Unable to load your wishlist
					</p>
					<p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
						{wishlistQuery.error instanceof Error
							? wishlistQuery.error.message
							: "Please try refreshing your saved pieces."}
					</p>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => void wishlistQuery.refetch()}
					>
						Try Again
					</Button>
				</div>
			) : items.length === 0 ? (
				<div className="flex flex-col items-center justify-center space-y-4 border border-border px-6 py-20 text-center">
					<div className="inline-flex h-12 w-12 items-center justify-center border border-border bg-secondary/40 text-muted-foreground">
						<Heart className="h-5 w-5 stroke-[1.5]" />
					</div>
					<div className="space-y-1.5">
						<h2 className="font-display text-lg font-medium text-foreground">
							Your wishlist is empty
						</h2>
						<p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
							Save tailored coats, knitwear, and architectural staples while
							browsing to revisit or move them straight into your bag.
						</p>
					</div>
					<Button asChild size="sm">
						<Link to="/products" search={{}}>
							<span>Explore Collection</span>
							<ArrowRight className="h-3.5 w-3.5 stroke-[1.5]" />
						</Link>
					</Button>
				</div>
			) : (
				<div
					data-testid="wishlist-grid"
					className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
				>
					{items.map((item) => (
						<WishlistProductCard key={item.id} item={item} />
					))}
				</div>
			)}
		</div>
	);
}
