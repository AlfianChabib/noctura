import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Heart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { WishlistProductCard } from "@/components/wishlist/wishlist-product-card";
import { wishlistQueryOptions } from "@/lib/queries/wishlist";

export const Route = createFileRoute("/_authenticated/wishlist")({
	loader: async ({ context }) => {
		await context.queryClient.ensureQueryData(wishlistQueryOptions());
	},
	component: WishlistPage,
});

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
