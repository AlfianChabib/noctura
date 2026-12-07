import { CATALOG_PRODUCTS } from "@/data/catalog";

const STATIC_SITEMAP_ROUTES = [
	{ path: "/", priority: "1.0", changefreq: "daily" },
	{ path: "/products", priority: "0.9", changefreq: "daily" },
	{ path: "/privacy-policy", priority: "0.4", changefreq: "monthly" },
	{ path: "/terms", priority: "0.4", changefreq: "monthly" },
	{ path: "/test", priority: "0.8", changefreq: "weekly" },
	{ path: "/auth/login", priority: "0.5", changefreq: "monthly" },
] as const;

export function buildSitemapXml(origin: string): string {
	const productRoutes = CATALOG_PRODUCTS.map((product) => ({
		path: `/products/${product.id}`,
		priority: "0.7",
		changefreq: "weekly",
	}));

	const allEntries = [...STATIC_SITEMAP_ROUTES, ...productRoutes];

	return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${allEntries
	.map(
		(entry) => `  <url>
    <loc>${origin}${entry.path}</loc>
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`,
	)
	.join("\n")}
</urlset>`;
}
