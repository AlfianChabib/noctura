import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { AtelierSection } from "@/components/AtelierSection";
import { CatalogProductCard } from "@/components/catalog/product-card";
import { StorefrontShell } from "@/components/catalog/storefront-shell";
import { HeroSection } from "@/components/HeroSection";
import { NewsletterSection } from "@/components/NewsletterSection";
import { Button } from "@/components/ui/button";
import { getBaseUrl } from "@/lib/api-client";
import {
	catalogFacetsQueryOptions,
	productsQueryOptions,
} from "@/lib/queries/storefront-catalog";
import {
	buildHomeHeadMetadata,
	HOME_FEATURED_FILTER,
} from "@/lib/seo/storefront-seo";

export const Route = createFileRoute("/")({
	loader: async ({ context }) => {
		const [productsData, facetsData] = await Promise.all([
			context.queryClient.query({
				...productsQueryOptions(HOME_FEATURED_FILTER),
				staleTime: 60_000,
			}),
			context.queryClient.query({
				...catalogFacetsQueryOptions(),
				staleTime: 60_000,
			}),
		]);
		return { productsData, facetsData };
	},
	head: () => buildHomeHeadMetadata(getBaseUrl()),
	component: HomePage,
});

function HomePage() {
	const navigate = Route.useNavigate();
	const [headerSearch, setHeaderSearch] = useState("");
	const { data: productsData } = useSuspenseQuery(
		productsQueryOptions(HOME_FEATURED_FILTER),
	);

	const featuredItems = productsData.items;

	return (
		<StorefrontShell
			searchValue={headerSearch}
			onSearchChange={setHeaderSearch}
			onSearchSubmit={(query) => {
				const trimmed = query.trim();
				void navigate({
					to: "/products",
					search: trimmed ? { search: trimmed } : {},
				});
			}}
		>
			<HeroSection
				onExploreCollection={() => {
					void navigate({ to: "/products", search: {} });
				}}
				onOpenDesignSystem={() => {
					void navigate({
						to: "/products",
						search: { genderAudience: "women" },
					});
				}}
				secondaryActionLabel="Shop Womenswear"
			/>

			{/* Featured Arrivals SSR Grid */}
			<section
				aria-labelledby="home-featured-heading"
				className="mx-auto max-w-360 px-4 py-14 sm:px-8 lg:px-12 lg:py-20"
			>
				<div className="flex flex-col gap-4 pb-8 sm:flex-row sm:items-end sm:justify-between border-b border-border">
					<div className="space-y-1.5">
						<p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
							Curated Architectural Wardrobe
						</p>
						<h2
							id="home-featured-heading"
							className="font-display text-2xl font-medium tracking-[-0.02em] text-foreground sm:text-[30px]"
						>
							New Arrivals
						</h2>
					</div>

					<Link
						to="/products"
						search={{}}
						className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-[0.08em] text-foreground hover:underline underline-offset-4 self-start sm:self-auto"
					>
						<span>View Full Collection</span>
						<ArrowRight className="h-3.5 w-3.5 stroke-[1.5]" />
					</Link>
				</div>

				{featuredItems.length > 0 ? (
					<div
						data-testid="home-featured-grid"
						className="mt-10 grid grid-cols-2 gap-x-4 gap-y-12 sm:gap-x-6 lg:grid-cols-4 lg:gap-x-7 lg:gap-y-14"
					>
						{featuredItems.map((item, idx) => (
							<CatalogProductCard
								key={item.id}
								item={item}
								priority={idx < 4}
							/>
						))}
					</div>
				) : (
					<div className="my-12 flex flex-col items-center justify-center border border-border py-16 px-6 text-center space-y-4">
						<p className="font-display text-lg font-medium text-foreground">
							Explore the Noctura Collection
						</p>
						<Button asChild variant="outline" size="sm">
							<Link to="/products" search={{}}>
								Browse Catalog
							</Link>
						</Button>
					</div>
				)}
			</section>

			<AtelierSection
				onOpenDesignSystem={() => {
					void navigate({ to: "/products", search: {} });
				}}
				ctaLabel="Browse All Garments"
			/>

			<NewsletterSection />
		</StorefrontShell>
	);
}
