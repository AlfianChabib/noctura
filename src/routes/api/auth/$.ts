import { createFileRoute } from "@tanstack/react-router";
import { app } from "@/server/app";

export const Route = createFileRoute("/api/auth/$")({
	server: {
		handlers: {
			GET: ({ request }) => app.fetch(request),
			POST: ({ request }) => app.fetch(request),
			OPTIONS: ({ request }) => app.fetch(request),
		},
	},
});
