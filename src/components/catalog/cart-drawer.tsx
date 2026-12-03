import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AnimatePresence, motion } from "framer-motion";
import {
	AlertCircle,
	ArrowRight,
	Minus,
	Plus,
	Trash2,
	WifiOff,
} from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetTitle,
} from "@/components/ui/sheet";
import { useCartCount, useGuestCartItems } from "@/hooks/use-cart-count";
import { authClient } from "@/lib/auth-client";
import { formatIdr } from "@/lib/format";
import { buildFashionImageUrl } from "@/lib/imagekit";
import { COS_EASE } from "@/lib/motion";
import {
	useCart,
	useClearCartMutation,
	useRemoveCartItemMutation,
	useUpdateCartItemMutation,
} from "@/lib/queries/cart";
import { cartVariantsQueryOptions } from "@/lib/queries/storefront-catalog";
import type { CartResolvedVariant } from "@/shared/types/catalog";
import { guestCartActions } from "@/store/guest-cart.store";
import { uiActions, useUiStore } from "@/store/ui.store";

interface DrawerLineItem {
	variantId: string;
	quantity: number;
	productName: string | null;
	productSlug: string | null;
	colorName: string | null;
	sizeLabel: string | null;
	priceIdr: number | null;
	availableQuantity: number | null;
	imageUrl: string | null;
	imageAlt: string | null;
	isMissingFromCatalog: boolean;
}

export function GuestCartDrawer() {
	const open = useUiStore((s) => s.isCartDrawerOpen);
	const { data: session } = authClient.useSession();
	const isAuthenticated = Boolean(session?.user);

	const guestItems = useGuestCartItems();
	const totalCount = useCartCount();

	const serverCartQuery = useCart();
	const updateCartItemMutation = useUpdateCartItemMutation();
	const removeCartItemMutation = useRemoveCartItemMutation();
	const clearCartMutation = useClearCartMutation();

	const guestVariantIds = useMemo(
		() => (isAuthenticated ? [] : guestItems.map((item) => item.variantId)),
		[guestItems, isAuthenticated],
	);

	const variantsQuery = useQuery({
		...cartVariantsQueryOptions(guestVariantIds),
		enabled: !isAuthenticated && guestVariantIds.length > 0,
		placeholderData: keepPreviousData,
	});

	const variantById = useMemo(() => {
		const map = new Map<string, CartResolvedVariant>();
		for (const variant of variantsQuery.data ?? []) {
			map.set(variant.id, variant);
		}
		return map;
	}, [variantsQuery.data]);

	const lineItems: DrawerLineItem[] = useMemo(() => {
		if (isAuthenticated) {
			return (serverCartQuery.data?.items ?? []).map((item) => ({
				variantId: item.variantId,
				quantity: item.quantity,
				productName: item.productName,
				productSlug: item.productSlug,
				colorName: item.colorName,
				sizeLabel: item.sizeLabel,
				priceIdr: item.priceIdr,
				availableQuantity: item.availableStock,
				imageUrl: item.imageUrl,
				imageAlt: `${item.productName} ${item.colorName}`,
				isMissingFromCatalog: false,
			}));
		}

		return guestItems.map((item) => {
			const resolved = variantById.get(item.variantId);
			return {
				variantId: item.variantId,
				quantity: item.quantity,
				productName: resolved?.productName ?? null,
				productSlug: resolved?.productSlug ?? null,
				colorName: resolved?.colorName ?? null,
				sizeLabel: resolved?.sizeLabel ?? null,
				priceIdr: resolved?.priceIdr ?? null,
				availableQuantity: resolved?.availableQuantity ?? null,
				imageUrl: resolved?.imageUrl ?? null,
				imageAlt: resolved?.imageAlt ?? null,
				isMissingFromCatalog: variantsQuery.isSuccess && resolved === undefined,
			};
		});
	}, [
		guestItems,
		isAuthenticated,
		serverCartQuery.data?.items,
		variantById,
		variantsQuery.isSuccess,
	]);

	const subtotalIdr = useMemo(() => {
		if (isAuthenticated) {
			return serverCartQuery.data?.subtotalIdr ?? 0;
		}
		let sum = 0;
		for (const item of lineItems) {
			if (item.priceIdr !== null) {
				sum += item.priceIdr * item.quantity;
			}
		}
		return sum;
	}, [isAuthenticated, lineItems, serverCartQuery.data?.subtotalIdr]);

	const hasResolvedPrices = isAuthenticated
		? lineItems.length > 0
		: lineItems.some((item) => item.priceIdr !== null);

	const hasStockIssue = useMemo(() => {
		if (!isAuthenticated && !variantsQuery.isSuccess) return false;
		return lineItems.some((item) => {
			if (item.isMissingFromCatalog || item.availableQuantity === null) {
				return true;
			}
			return item.availableQuantity < item.quantity;
		});
	}, [isAuthenticated, lineItems, variantsQuery.isSuccess]);

	const isMutatingCart =
		updateCartItemMutation.isPending ||
		removeCartItemMutation.isPending ||
		clearCartMutation.isPending;

	const handleQuantityDelta = (item: DrawerLineItem, delta: number) => {
		if (isAuthenticated) {
			const nextQuantity = item.quantity + delta;
			if (nextQuantity <= 0) {
				removeCartItemMutation.mutate(item.variantId);
				return;
			}
			updateCartItemMutation.mutate({
				variantId: item.variantId,
				quantity: nextQuantity,
			});
			return;
		}

		guestCartActions.updateItemQuantity(
			item.variantId,
			delta,
			item.availableQuantity ?? undefined,
		);
	};

	const handleRemoveItem = (variantId: string) => {
		if (isAuthenticated) {
			removeCartItemMutation.mutate(variantId);
			return;
		}
		guestCartActions.removeItem(variantId);
	};

	const handleClearBag = () => {
		if (isAuthenticated) {
			clearCartMutation.mutate();
			return;
		}
		guestCartActions.clearCart();
	};

	return (
		<Sheet open={open} onOpenChange={uiActions.setCartDrawerOpen}>
			<AnimatePresence>
				{open && (
					<SheetContent side="right" className="p-0">
						<div className="border-b border-border px-6 py-5">
							<div className="pr-10">
								<SheetTitle>Shopping Bag ({totalCount})</SheetTitle>
								<SheetDescription className="mt-1">
									{lineItems.length === 0
										? isAuthenticated
											? "Your Noctura shopping bag is saved to your account."
											: "Guest bag saved locally in this browser."
										: !isAuthenticated && variantsQuery.isError
											? "Offline mode — quantities remain editable locally."
											: "Live IDR pricing & stock verified from Noctura catalog."}
								</SheetDescription>
							</div>
						</div>

						<div className="flex-1 overflow-y-auto px-6 py-5">
							{!isAuthenticated &&
								variantsQuery.isError &&
								lineItems.length > 0 && (
									<div
										role="status"
										className="mb-4 flex items-start gap-2.5 border border-border bg-secondary/40 px-3.5 py-2.5 text-xs text-muted-foreground"
									>
										<WifiOff className="mt-0.5 h-3.5 w-3.5 shrink-0 stroke-[1.5]" />
										<span>
											Unable to verify live IDR prices right now. You can still
											adjust quantities or remove items offline.
										</span>
									</div>
								)}

							{lineItems.length === 0 ? (
								<div className="flex h-full min-h-65 flex-col items-center justify-center space-y-4 text-center">
									<p className="font-display text-base font-medium text-foreground">
										Your shopping bag is empty
									</p>
									<p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
										Explore our architectural wardrobe to add tailored coats,
										knitwear, and foundational pieces.
									</p>
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={() => uiActions.closeCartDrawer()}
									>
										Continue Browsing
									</Button>
								</div>
							) : (
								<ul className="divide-y divide-border">
									<AnimatePresence initial={false}>
										{lineItems.map((item) => {
											const thumbnailUrl = item.imageUrl
												? buildFashionImageUrl(item.imageUrl, {
														width: 400,
													})
												: "";
											const isOverStock =
												item.availableQuantity !== null &&
												item.quantity > item.availableQuantity;

											return (
												<motion.li
													key={item.variantId}
													layout
													initial={{ opacity: 0, y: 8 }}
													animate={{ opacity: 1, y: 0 }}
													exit={{ opacity: 0, height: 0, marginBottom: 0 }}
													transition={{ duration: 0.22, ease: COS_EASE }}
													className="flex gap-4 py-5 first:pt-0"
												>
													<div className="aspect-3/4 w-20 shrink-0 overflow-hidden bg-studio">
														{thumbnailUrl ? (
															<img
																src={thumbnailUrl}
																width={400}
																height={533}
																alt={item.imageAlt ?? "Product thumbnail"}
																loading="lazy"
																decoding="async"
																referrerPolicy="no-referrer"
																className="h-full w-full object-cover object-top"
															/>
														) : (
															<div className="flex h-full w-full items-center justify-center border border-border text-[10px] font-mono uppercase text-muted-foreground">
																No Img
															</div>
														)}
													</div>

													<div className="flex flex-1 flex-col justify-between">
														<div className="space-y-1">
															<div className="flex items-start justify-between gap-2">
																{item.productName && item.productSlug ? (
																	<Link
																		to="/products/$slug"
																		params={{ slug: item.productSlug }}
																		search={{
																			...(item.colorName
																				? { color: item.colorName }
																				: {}),
																			...(item.sizeLabel
																				? { size: item.sizeLabel }
																				: {}),
																		}}
																		onClick={() => uiActions.closeCartDrawer()}
																		className="font-display text-[13px] font-medium leading-snug text-foreground hover:underline underline-offset-4"
																	>
																		{item.productName}
																	</Link>
																) : (
																	<span className="font-mono text-xs text-foreground">
																		{item.isMissingFromCatalog
																			? "Unavailable Piece"
																			: `Item · ${item.variantId.slice(0, 8)}`}
																	</span>
																)}

																<span className="text-[13px] tabular-nums text-foreground whitespace-nowrap">
																	{item.priceIdr !== null
																		? formatIdr(item.priceIdr * item.quantity)
																		: variantsQuery.isPending
																			? "..."
																			: "—"}
																</span>
															</div>

															{item.colorName && item.sizeLabel ? (
																<p className="text-xs text-muted-foreground">
																	{item.colorName} · Size {item.sizeLabel}
																</p>
															) : (
																<p className="font-mono text-[11px] text-muted-foreground">
																	{item.isMissingFromCatalog
																		? "No longer published in catalog"
																		: "Saved locally"}
																</p>
															)}

															{isOverStock &&
																item.availableQuantity !== null && (
																	<p
																		role="status"
																		className="flex items-center gap-1.5 pt-1 text-[11px] text-amber-700 dark:text-amber-400"
																	>
																		<AlertCircle className="h-3 w-3 shrink-0" />
																		<span>
																			{item.availableQuantity === 0
																				? "Out of stock"
																				: `Only ${item.availableQuantity} available`}
																		</span>
																	</p>
																)}
														</div>

														<div className="flex items-center justify-between pt-3">
															<div className="inline-flex items-center border border-border">
																<button
																	type="button"
																	disabled={isMutatingCart}
																	onClick={() => handleQuantityDelta(item, -1)}
																	aria-label={`Decrease quantity of ${item.productName ?? item.variantId}`}
																	className="inline-flex h-8 w-8 items-center justify-center text-foreground transition-colors hover:bg-secondary disabled:opacity-40"
																>
																	<Minus className="h-3 w-3 stroke-[1.5]" />
																</button>
																<span className="w-8 text-center text-xs tabular-nums text-foreground">
																	{item.quantity}
																</span>
																<button
																	type="button"
																	disabled={
																		isMutatingCart ||
																		(item.availableQuantity !== null &&
																			item.quantity >= item.availableQuantity)
																	}
																	onClick={() => handleQuantityDelta(item, 1)}
																	aria-label={`Increase quantity of ${item.productName ?? item.variantId}`}
																	className="inline-flex h-8 w-8 items-center justify-center text-foreground transition-colors hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-40"
																>
																	<Plus className="h-3 w-3 stroke-[1.5]" />
																</button>
															</div>

															<button
																type="button"
																disabled={isMutatingCart}
																onClick={() => handleRemoveItem(item.variantId)}
																aria-label={`Remove ${item.productName ?? item.variantId}`}
																className="inline-flex h-8 items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
															>
																<Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
																<span>Remove</span>
															</button>
														</div>
													</div>
												</motion.li>
											);
										})}
									</AnimatePresence>
								</ul>
							)}
						</div>

						{lineItems.length > 0 && (
							<div className="space-y-4 border-t border-border bg-background px-6 py-5">
								<div className="space-y-2 text-[13px]">
									<div className="flex items-center justify-between text-muted-foreground">
										<span>Items ({totalCount})</span>
										<button
											type="button"
											disabled={isMutatingCart}
											onClick={handleClearBag}
											className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground underline underline-offset-4 hover:text-foreground disabled:opacity-40"
										>
											Clear Bag
										</button>
									</div>
									<div className="flex items-center justify-between text-muted-foreground">
										<span>Shipping</span>
										<span className="text-xs">Calculated at checkout</span>
									</div>
									<div className="flex items-center justify-between border-t border-border pt-2.5 font-display text-sm font-medium text-foreground">
										<span>Estimated Subtotal</span>
										<span className="tabular-nums">
											{hasResolvedPrices ? formatIdr(subtotalIdr) : "—"}
										</span>
									</div>
								</div>

								{isAuthenticated ? (
									<Button
										asChild
										className="h-12 w-full text-[13px] tracking-[0.06em] uppercase"
										disabled={hasStockIssue}
									>
										<Link
											to="/checkout"
											onClick={() => uiActions.closeCartDrawer()}
										>
											<span>Proceed to Checkout</span>
											<ArrowRight className="h-3.5 w-3.5 stroke-[1.75]" />
										</Link>
									</Button>
								) : (
									<Button
										asChild
										className="h-12 w-full text-[13px] tracking-[0.06em] uppercase"
										disabled={hasStockIssue}
									>
										<Link
											to="/auth/login"
											search={{ redirect: "/checkout" }}
											onClick={() => uiActions.closeCartDrawer()}
										>
											<span>Sign In to Checkout</span>
											<ArrowRight className="h-3.5 w-3.5 stroke-[1.75]" />
										</Link>
									</Button>
								)}
							</div>
						)}
					</SheetContent>
				)}
			</AnimatePresence>
		</Sheet>
	);
}
