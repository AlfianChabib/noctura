import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { DsrTimerBadge } from "@/components/admin/dsr-timer-badge";
import { ProductGallery } from "@/components/catalog/product-gallery";
import { HeroSection } from "@/components/HeroSection";
import { ProductCard } from "@/components/ProductCard";
import { CATALOG_PRODUCTS, HERO_MEDIA } from "@/data/catalog";
import { useCartCount, useGuestCartItems } from "@/hooks/use-cart-count";
import { buildFashionImageUrl, buildFashionSrcSet } from "@/lib/imagekit";
import { buildProductHeadMetadata } from "@/lib/seo/product-seo";
import { buildHomeHeadMetadata } from "@/lib/seo/storefront-seo";
import { guestCartActions, useGuestCartStore } from "@/store/guest-cart.store";

function CartHydrationProbe() {
	const count = useCartCount();
	const items = useGuestCartItems();
	return createElement("div", null, `count=${count};items=${items.length}`);
}

test("TASK-703: Home head metadata preloads hero banner WebP with high fetchPriority", () => {
	const head = buildHomeHeadMetadata("https://noctura.id/");
	const preloadLink = head.links.find((link) => link.rel === "preload");
	assert.ok(preloadLink, "Expected hero preload link on homepage");
	assert.equal(preloadLink.as, "image");
	assert.equal(preloadLink.href, HERO_MEDIA.image);
	assert.ok(preloadLink.href.endsWith(".webp"));
	assert.ok(preloadLink.imageSrcSet?.includes("800w"));
	assert.ok(preloadLink.imageSrcSet?.includes("1600w"));
	assert.equal(preloadLink.fetchPriority, "high");
});

test("TASK-703: HeroSection renders immediately visible LCP image and heading in SSR HTML", () => {
	const html = renderToString(
		createElement(HeroSection, {
			onExploreCollection: () => {},
		}),
	);
	assert.ok(html.includes(HERO_MEDIA.image));
	assert.ok(html.includes('loading="eager"'));
	assert.ok(
		html.includes('fetchPriority="high"') ||
			html.includes('fetchpriority="high"'),
	);
	assert.ok(!html.includes("opacity:0"));
	assert.ok(html.includes("Architectural Form in Boiled Wool"));
});

test("TASK-703: ProductCard and ProductGallery enforce aspect-3/4, responsive srcSet, and explicit dimensions", () => {
	const sample = CATALOG_PRODUCTS[0];
	const cardHtml = renderToString(
		createElement(ProductCard, {
			product: sample,
			productHref: `/products/${sample.id}`,
			resolveImageUrl: (src) => buildFashionImageUrl(src, { width: 800 }),
			resolveSrcSet: (src) => buildFashionSrcSet(src, [400, 800, 1200]),
			imageLoading: "eager",
			imageFetchPriority: "high",
		}),
	);
	assert.ok(cardHtml.includes("aspect-3/4"));
	assert.ok(cardHtml.includes('width="800"'));
	assert.ok(cardHtml.includes('height="1067"'));
	assert.ok(cardHtml.includes('loading="eager"'));

	const galleryHtml = renderToString(
		createElement(ProductGallery, {
			media: [
				{
					id: "m-1",
					productId: "p-1",
					colorName: "Black",
					url: "https://ik.imagekit.io/noctura/products/outerwear/coat.jpg",
					altText: "Black overcoat front",
					mediaType: "image",
					isPrimary: true,
					sortOrder: 0,
					createdAt: "2026-12-01T00:00:00.000Z",
				},
			],
			selectedColorName: "Black",
			productName: "Architectural Wool Overcoat",
		}),
	);
	assert.ok(galleryHtml.includes("aspect-3/4"));
	assert.ok(galleryHtml.includes("f-auto"));
	assert.ok(galleryHtml.includes("1600w"));
	assert.ok(galleryHtml.includes('width="1200"'));
	assert.ok(galleryHtml.includes('height="1600"'));
});

test("TASK-703: PDP head metadata emits preload link matching selected color and ImageKit f-auto transforms", () => {
	const head = buildProductHeadMetadata(
		{
			slug: "tailored-coat",
			parentSku: "NOC-01",
			name: "Tailored Coat",
			brand: "NOCTURA",
			description: "Architectural wool coat.",
			genderAudience: "women",
			materialComposition: "100% Wool",
			category: { name: "Outerwear", slug: "outerwear" },
			colors: [
				{
					colorName: "Black",
					primaryImageUrl:
						"https://ik.imagekit.io/noctura/products/coat-black.jpg",
				},
			],
			media: [
				{
					url: "https://ik.imagekit.io/noctura/products/coat-black.jpg",
					altText: "Coat Black",
					colorName: "Black",
					mediaType: "image",
					isPrimary: true,
				},
			],
			variants: [
				{
					sku: "NOC-01-BLK-M",
					colorName: "Black",
					sizeLabel: "M",
					priceIdr: 2500000,
					stockQuantity: 3,
					reservedQuantity: 0,
				},
			],
		},
		"https://noctura.id",
		{ selectedColor: "Black" },
	);

	const preload = head.links?.find(
		(l): l is Extract<typeof l, { as: string }> =>
			l.rel === "preload" && "as" in l,
	);
	assert.ok(preload);
	assert.equal(preload.as, "image");
	assert.ok(preload.href.includes("f-auto"));
	assert.ok(preload.imageSrcSet?.includes("400w"));
	assert.ok(preload.imageSrcSet?.includes("1600w"));
});

test("TASK-703: SSR renders deterministic snapshots for Zustand cart & DsrTimerBadge", async () => {
	guestCartActions.clearCart();
	guestCartActions.addItem("11111111-1111-4111-8111-111111111111", 2);
	assert.equal(useGuestCartStore.getState().items.length, 1);

	const cartHtml = renderToString(createElement(CartHydrationProbe));
	assert.equal(cartHtml, "<div>count=0;items=0</div>");
	guestCartActions.clearCart();

	const firstBadge = renderToString(
		createElement(DsrTimerBadge, {
			deadlineAt: "2026-12-10T00:00:00.000Z",
			status: "submitted",
		}),
	);
	await new Promise((resolve) => setTimeout(resolve, 20));
	const secondBadge = renderToString(
		createElement(DsrTimerBadge, {
			deadlineAt: "2026-12-10T00:00:00.000Z",
			status: "submitted",
		}),
	);
	assert.equal(firstBadge, secondBadge);
});
