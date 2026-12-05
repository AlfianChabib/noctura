import type { QueryClient } from "@tanstack/react-query";
import {
	createRootRouteWithContext,
	HeadContent,
	Scripts,
} from "@tanstack/react-router";
import { NuqsAdapter } from "nuqs/adapters/tanstack-router";
import { lazy, Suspense, useEffect, useState } from "react";
import { ImpersonationBanner } from "@/components/auth/impersonation-banner";
import { ClientDevtools } from "@/components/root/client-devtools";
import { RootErrorComponent } from "@/components/root/root-error-component";
import { RootNotFoundComponent } from "@/components/root/root-not-found-component";
import { Toaster } from "@/components/ui/toaster";
import { useGuestCartHydration } from "@/hooks/use-cart-count";
import { useSyncCart } from "@/hooks/use-sync-cart";
import { getPublicEnv, setPublicRuntimeEnv } from "@/lib/public-env";
import { getPublicEnvFn } from "@/server/public-env";
import { useAuthModalStore } from "@/store/auth-modal.store";
import appCss from "../styles.css?url";

const LazyAuthPromptModal = lazy(() =>
	import("@/components/auth/auth-prompt-modal").then((mod) => ({
		default: mod.AuthPromptModal,
	})),
);

const GOOGLE_FONTS_URL =
	"https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;1,9..40,400&family=IBM+Plex+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap";

function resolveImageKitPreconnectOrigin(
	endpoint: string | undefined,
): string | null {
	if (!endpoint) return null;
	try {
		return new URL(endpoint).origin;
	} catch {
		return null;
	}
}

interface MyRouterContext {
	queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<MyRouterContext>()({
	staleTime: Number.POSITIVE_INFINITY,
	loader: () => getPublicEnvFn(),
	head: ({ loaderData }) => {
		const imageKitOrigin = resolveImageKitPreconnectOrigin(
			loaderData?.VITE_IMAGEKIT_URL_ENDPOINT ??
				getPublicEnv().VITE_IMAGEKIT_URL_ENDPOINT,
		);
		const preconnectOrigins = Array.from(
			new Set(
				["https://ik.imagekit.io", imageKitOrigin].filter((v): v is string =>
					Boolean(v),
				),
			),
		);

		return {
			meta: [
				{
					charSet: "utf-8",
				},
				{
					name: "viewport",
					content: "width=device-width, initial-scale=1",
				},
				{
					title: "NOCTURA",
				},
				{
					name: "description",
					content:
						"Centred on impeccable craftsmanship, the NOCTURA collection is led by modern suiting and assured foundational pieces",
				},
			],
			links: [
				{
					rel: "icon",
					type: "image/svg+xml",
					href: "/favicon.svg",
				},
				{
					rel: "alternate icon",
					href: "/favicon.ico",
				},
				{
					rel: "preload",
					as: "style",
					href: appCss,
				},
				{
					rel: "stylesheet",
					href: appCss,
				},
				{
					rel: "preconnect",
					href: "https://fonts.googleapis.com",
				},
				{
					rel: "preconnect",
					href: "https://fonts.gstatic.com",
					crossOrigin: "anonymous",
				},
				...preconnectOrigins.flatMap((origin) => [
					{
						rel: "preconnect",
						href: origin,
						crossOrigin: "anonymous" as const,
					},
					{
						rel: "dns-prefetch",
						href: origin,
					},
				]),
			],
		};
	},
	errorComponent: RootErrorComponent,
	notFoundComponent: RootNotFoundComponent,
	shellComponent: RootDocument,
});

function RootDocument({ children }: { children: React.ReactNode }) {
	const publicEnv = Route.useLoaderData();
	setPublicRuntimeEnv(publicEnv);
	useGuestCartHydration();
	useSyncCart();
	const authModalOpen = useAuthModalStore((s) => s.isOpen);
	const [fontsMedia, setFontsMedia] = useState<"print" | "all">("print");

	useEffect(() => {
		setFontsMedia("all");
	}, []);

	return (
		<html lang="en">
			<head>
				<HeadContent />
				<link rel="stylesheet" href={GOOGLE_FONTS_URL} media={fontsMedia} />
			</head>
			<body>
				<NuqsAdapter>
					<ImpersonationBanner />
					{children}
					{authModalOpen && (
						<Suspense fallback={null}>
							<LazyAuthPromptModal />
						</Suspense>
					)}
					<Toaster />
				</NuqsAdapter>
				<ClientDevtools />
				<Scripts />
			</body>
		</html>
	);
}
