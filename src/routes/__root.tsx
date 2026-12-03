import type { QueryClient } from "@tanstack/react-query";
import {
	createRootRouteWithContext,
	type ErrorComponentProps,
	HeadContent,
	Link,
	Scripts,
} from "@tanstack/react-router";
import { NuqsAdapter } from "nuqs/adapters/tanstack-router";
import { lazy, Suspense, useEffect, useState } from "react";
import { ImpersonationBanner } from "@/components/auth/impersonation-banner";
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

const LazyDevtools = import.meta.env.DEV
	? lazy(async () => {
			const [
				{ TanStackDevtools },
				{ TanStackRouterDevtoolsPanel },
				{ default: TanStackQueryDevtools },
			] = await Promise.all([
				import("@tanstack/react-devtools"),
				import("@tanstack/react-router-devtools"),
				import("../integrations/tanstack-query/devtools"),
			]);

			return {
				default: function DevtoolsBundle() {
					return (
						<TanStackDevtools
							config={{
								position: "bottom-right",
							}}
							plugins={[
								{
									name: "Tanstack Router",
									render: <TanStackRouterDevtoolsPanel />,
								},
								TanStackQueryDevtools,
							]}
						/>
					);
				},
			};
		})
	: null;

function ClientDevtools() {
	const [mounted, setMounted] = useState(false);

	useEffect(() => {
		setMounted(true);
	}, []);

	if (!import.meta.env.DEV || !LazyDevtools || !mounted) {
		return null;
	}

	return (
		<Suspense fallback={null}>
			<LazyDevtools />
		</Suspense>
	);
}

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

function RootStatusShell({
	eyebrow,
	title,
	description,
	actions,
}: {
	eyebrow?: string;
	title: string;
	description: string;
	actions: React.ReactNode;
}) {
	return (
		<div className="min-h-screen flex flex-col items-center justify-center p-6 bg-background text-foreground">
			<div className="max-w-md w-full text-center space-y-4 p-8 border border-border">
				<Link
					to="/"
					className="font-display text-xl font-bold tracking-[0.24em] uppercase block hover:opacity-80 transition-opacity"
				>
					NOCTURA
				</Link>
				<div className="space-y-1.5">
					{eyebrow ? (
						<p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
							{eyebrow}
						</p>
					) : null}
					<h1 className="text-sm font-semibold tracking-wider uppercase">
						{title}
					</h1>
					<p className="text-xs text-muted-foreground leading-relaxed">
						{description}
					</p>
				</div>
				<div className="pt-4 flex gap-3 justify-center">{actions}</div>
			</div>
		</div>
	);
}

function RootErrorComponent({ error, reset }: ErrorComponentProps) {
	const errorMessage =
		error instanceof Error
			? error.message
			: typeof error === "string"
				? error
				: "An unexpected error occurred during rendering.";

	return (
		<RootStatusShell
			title="Application Notice"
			description={errorMessage}
			actions={
				<>
					<button
						type="button"
						onClick={() => reset()}
						className="px-4 py-2 border border-border text-xs uppercase tracking-wider hover:bg-muted/30 transition-colors"
					>
						Try Again
					</button>
					<Link
						to="/"
						className="px-4 py-2 bg-foreground text-background text-xs uppercase tracking-wider hover:opacity-90 transition-opacity"
					>
						Storefront
					</Link>
				</>
			}
		/>
	);
}

function RootNotFoundComponent() {
	return (
		<RootStatusShell
			eyebrow="404 Not Found"
			title="Page Not Found"
			description="The page or collection piece you are looking for may have been moved or is no longer available."
			actions={
				<>
					<button
						type="button"
						onClick={() => window.history.back()}
						className="px-4 py-2 border border-border text-xs uppercase tracking-wider hover:bg-muted/30 transition-colors"
					>
						Go Back
					</button>
					<Link
						to="/"
						className="px-4 py-2 bg-foreground text-background text-xs uppercase tracking-wider hover:opacity-90 transition-opacity"
					>
						Storefront
					</Link>
				</>
			}
		/>
	);
}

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
