import { createFileRoute } from "@tanstack/react-router";
import { buildSitemapXml } from "@/lib/seo/sitemap";

export const Route = createFileRoute("/sitemap.xml")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const origin =
					process.env.BETTER_AUTH_URL ||
					(request ? new URL(request.url).origin : "https://noctura.fashion");

				const xml = buildSitemapXml(origin);

				return new Response(xml, {
					status: 200,
					headers: {
						"Content-Type": "application/xml; charset=utf-8",
						"Cache-Control": "public, max-age=3600, s-maxage=86400",
					},
				});
			},
		},
	},
});
