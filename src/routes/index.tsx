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
import { HERO_MEDIA } from "@/data/catalog";
import { getBaseUrl } from "@/lib/api-client";
import { toStorefrontCatalogFilter } from "@/lib/params/catalog-products";
import {
	catalogFacetsQueryOptions,
	productsQueryOptions,
} from "@/lib/queries/storefront-catalog";

const HOME_FEATURED_FILTER = toStorefrontCatalogFilter({
	page: 1,
	limit: 8,
	sort: "newest",
});

export function buildHomeHeadMetadata(origin: string) {
	const cleanOrigin = origin.replace(/\/+$/, "");
	const canonicalUrl = cleanOrigin;
	const title = "NOCTURA — Architectural Fashion Storefront";
	const description =
		"Centred on impeccable craftsmanship, the NOCTURA collection is led by modern suiting, boiled wool outerwear, and assured foundational pieces.";
	const ogImage = `${cleanOrigin}${HERO_MEDIA.image}`;

	const jsonLd = [
		{
			"@context": "https://schema.org",
			"@type": "WebSite",
			name: "NOCTURA",
			url: cleanOrigin,
		},
		{
			"@context": "https://schema.org",
			"@type": "Organization",
			name: "NOCTURA",
			url: cleanOrigin,
		},
	];

	return {
		meta: [
			{ title },
			{ name: "description", content: description },
			{ property: "og:site_name", content: "NOCTURA" },
			{ property: "og:title", content: title },
			{ property: "og:description", content: description },
			{ property: "og:url", content: canonicalUrl },
			{ property: "og:type", content: "website" },
			{ property: "og:image", content: ogImage },
			{ name: "twitter:card", content: "summary_large_image" },
			{ name: "twitter:title", content: title },
			{ name: "twitter:description", content: description },
			{ name: "twitter:image", content: ogImage },
		],
		links: [
			{ rel: "canonical", href: canonicalUrl },
			{
				rel: "preload",
				as: "image",
				href: HERO_MEDIA.image,
				imageSrcSet: HERO_MEDIA.srcSet,
				imageSizes: "(max-width: 1440px) 100vw, 1440px",
				fetchPriority: "high" as const,
			},
		],
		scripts: [
			{
				type: "application/ld+json",
				children: JSON.stringify(jsonLd),
			},
		],
	};
}

export const Route = createFileRoute("/")({
	loader: async ({ context }) => {
		const [productsData, facetsData] = await Promise.all([
			context.queryClient.ensureQueryData({
				...productsQueryOptions(HOME_FEATURED_FILTER),
				staleTime: 60_000,
			}),
			context.queryClient.ensureQueryData({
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
