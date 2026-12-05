import { Link } from "@tanstack/react-router";
import { Heart, ShoppingBag, Trash2 } from "lucide-react";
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
import { useToggleWishlistMutation } from "@/lib/queries/wishlist";
import type {
	WishlistItem,
	WishlistVariantOption,
} from "@/shared/types/wishlist";
import { toastActions } from "@/store/toast.store";
import { uiActions } from "@/store/ui.store";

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

export function WishlistProductCard({ item }: { item: WishlistItem }) {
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
