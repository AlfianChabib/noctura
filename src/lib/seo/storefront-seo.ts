import { HERO_MEDIA } from "@/data/catalog";
import {
	PRIVACY_POLICY_DOCUMENT,
	TERMS_CONDITIONS_DOCUMENT,
} from "@/data/legal-documents";
import { resolvePlpHeading } from "@/lib/catalog/plp";
import { buildFashionImageUrl, buildFashionSrcSet } from "@/lib/imagekit";
import { toStorefrontCatalogFilter } from "@/lib/params/catalog-products";
import type { CatalogFilter } from "@/shared/schemas/catalog";
import type {
	CatalogFacetsResponse,
	ProductListResponse,
} from "@/shared/types/catalog";

export const GOOGLE_FONTS_URL =
	"https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;1,9..40,400&family=IBM+Plex+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap";

export function resolveImageKitPreconnectOrigin(
	endpoint: string | undefined,
): string | null {
	if (!endpoint) return null;
	try {
		return new URL(endpoint).origin;
	} catch {
		return null;
	}
}

export const HOME_FEATURED_FILTER = toStorefrontCatalogFilter({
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

export function buildPlpHeadMetadata(input: {
	origin: string;
	filter?: CatalogFilter;
	facetsData?: CatalogFacetsResponse;
	productsData?: ProductListResponse;
}) {
	const filter = input.filter ?? toStorefrontCatalogFilter({});
	const facets = input.facetsData;
	const categoryMap = new Map(
		(facets?.categories ?? []).map((c) => [c.slug, c.name]),
	);
	const collectionMap = new Map(
		(facets?.collections ?? []).map((c) => [c.slug, c.name]),
	);

	const heading = resolvePlpHeading(filter, categoryMap, collectionMap);
	const total = input.productsData?.pagination.total ?? 0;
	const title = `${heading} | NOCTURA`;
	const description = `Explore ${total > 0 ? `${total} ` : ""}architectural ${heading.toLowerCase()} pieces crafted by NOCTURA. Filter by size, colour, stock availability, and IDR price range.`;

	const cleanOrigin = input.origin.replace(/\/+$/, "");
	const canonicalParams = new URLSearchParams();
	if (filter.category) canonicalParams.set("category", filter.category);
	if (filter.collection) canonicalParams.set("collection", filter.collection);
	if (filter.genderAudience) {
		canonicalParams.set("genderAudience", filter.genderAudience);
	}
	const canonicalQuery = canonicalParams.toString();
	const canonicalUrl = `${cleanOrigin}/products${canonicalQuery ? `?${canonicalQuery}` : ""}`;

	const firstVisualProduct = input.productsData?.items.find((item) =>
		Boolean(item.colors[0]?.primaryImageUrl ?? item.primaryImage?.url),
	);
	const leadImageRaw =
		firstVisualProduct?.colors[0]?.primaryImageUrl ??
		firstVisualProduct?.primaryImage?.url;
	const ogImage = leadImageRaw
		? buildFashionImageUrl(leadImageRaw, { width: 1200 })
		: undefined;
	const preloadHref = leadImageRaw
		? buildFashionImageUrl(leadImageRaw, { width: 800 })
		: "";
	const preloadSrcSet = leadImageRaw
		? buildFashionSrcSet(leadImageRaw, [400, 800, 1200])
		: "";

	const breadcrumbItems = [
		{
			"@type": "ListItem",
			position: 1,
			name: "Home",
			item: cleanOrigin,
		},
		{
			"@type": "ListItem",
			position: 2,
			name: "Products",
			item: `${cleanOrigin}/products`,
		},
	];
	if (filter.category || filter.collection || filter.genderAudience) {
		breadcrumbItems.push({
			"@type": "ListItem",
			position: 3,
			name: heading,
			item: canonicalUrl,
		});
	}

	const jsonLd = [
		{
			"@context": "https://schema.org",
			"@type": "CollectionPage",
			name: heading,
			description,
			url: canonicalUrl,
		},
		{
			"@context": "https://schema.org",
			"@type": "BreadcrumbList",
			itemListElement: breadcrumbItems,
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
			...(ogImage ? [{ property: "og:image", content: ogImage }] : []),
			{
				name: "twitter:card",
				content: ogImage ? "summary_large_image" : "summary",
			},
			{ name: "twitter:title", content: title },
			{ name: "twitter:description", content: description },
			...(ogImage ? [{ name: "twitter:image", content: ogImage }] : []),
		],
		links: [
			{ rel: "canonical", href: canonicalUrl },
			...(preloadHref
				? [
						{
							rel: "preload",
							as: "image",
							href: preloadHref,
							...(preloadSrcSet
								? {
										imageSrcSet: preloadSrcSet,
										imageSizes:
											"(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw",
									}
								: {}),
							fetchPriority: "high" as const,
							referrerPolicy: "no-referrer" as const,
						},
					]
				: []),
		],
		scripts: [
			{
				type: "application/ld+json",
				children: JSON.stringify(jsonLd),
			},
		],
	};
}

function buildLegalPageHeadMetadata(options: {
	origin: string;
	path: "/privacy-policy" | "/terms";
	title: string;
	description: string;
}) {
	const cleanOrigin = options.origin.replace(/\/+$/, "");
	const canonicalUrl = `${cleanOrigin}${options.path}`;

	return {
		meta: [
			{ title: options.title },
			{ name: "description", content: options.description },
			{ property: "og:site_name", content: "NOCTURA" },
			{ property: "og:title", content: options.title },
			{ property: "og:description", content: options.description },
			{ property: "og:url", content: canonicalUrl },
			{ property: "og:type", content: "website" },
		],
		links: [{ rel: "canonical", href: canonicalUrl }],
	};
}

export function buildPrivacyPolicyHeadMetadata(origin: string) {
	return buildLegalPageHeadMetadata({
		origin,
		path: "/privacy-policy",
		title: `Kebijakan Privasi (${PRIVACY_POLICY_DOCUMENT.version}) | NOCTURA`,
		description:
			"Kebijakan Privasi & Pemrosesan Data Pribadi Noctura sesuai UU PDP No. 27/2022, PP No. 33/2026, SLA hak subjek data 3×24 jam, dan retensi UU KUP 10 tahun.",
	});
}

export function buildTermsHeadMetadata(origin: string) {
	return buildLegalPageHeadMetadata({
		origin,
		path: "/terms",
		title: `Syarat & Ketentuan (${TERMS_CONDITIONS_DOCUMENT.version}) | NOCTURA`,
		description:
			"Syarat & Ketentuan Layanan e-commerce Noctura: pemesanan, reservasi stok atomik, pembayaran Midtrans Snap, pengiriman RajaOngkir V2, dan kebijakan retur H+7.",
	});
}
