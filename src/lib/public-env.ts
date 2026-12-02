export interface PublicRuntimeEnv {
	VITE_APP_TITLE?: string;
	VITE_APP_URL?: string;
	VITE_MIDTRANS_CLIENT_KEY?: string;
	VITE_MIDTRANS_SNAP_URL?: string;
	VITE_IMAGEKIT_PUBLIC_KEY?: string;
	VITE_IMAGEKIT_URL_ENDPOINT?: string;
}

let hydratedPublicEnv: PublicRuntimeEnv = {};

function pickNonEmpty(value: string | undefined): string | undefined {
	const trimmed = value?.trim();
	return trimmed ? trimmed : undefined;
}

/**
 * Stores non-secret public configuration hydrated from SSR so client code works
 * even when variables are configured only as Cloudflare Workers runtime env/secrets.
 */
export function setPublicRuntimeEnv(
	values: PublicRuntimeEnv | undefined,
): void {
	if (!values) return;
	hydratedPublicEnv = { ...values };
}

function readBuildTimePublicEnv(): PublicRuntimeEnv {
	// Access `import.meta.env.VITE_*` directly (not via alias) so Vite statically inlines them.
	if (typeof import.meta === "undefined" || !import.meta.env) {
		return {};
	}
	return {
		VITE_APP_TITLE: pickNonEmpty(import.meta.env.VITE_APP_TITLE),
		VITE_APP_URL: pickNonEmpty(import.meta.env.VITE_APP_URL),
		VITE_MIDTRANS_CLIENT_KEY: pickNonEmpty(
			import.meta.env.VITE_MIDTRANS_CLIENT_KEY,
		),
		VITE_MIDTRANS_SNAP_URL: pickNonEmpty(
			import.meta.env.VITE_MIDTRANS_SNAP_URL,
		),
		VITE_IMAGEKIT_PUBLIC_KEY: pickNonEmpty(
			import.meta.env.VITE_IMAGEKIT_PUBLIC_KEY,
		),
		VITE_IMAGEKIT_URL_ENDPOINT: pickNonEmpty(
			import.meta.env.VITE_IMAGEKIT_URL_ENDPOINT,
		),
	};
}

/**
 * Reads public client configuration from build-time `import.meta.env`,
 * SSR-hydrated runtime values, or server `process.env` (with non-VITE fallbacks).
 */
export function getPublicEnv(): PublicRuntimeEnv {
	const buildEnv = readBuildTimePublicEnv();
	const serverEnv: Record<string, string | undefined> =
		typeof process !== "undefined" && process.env
			? (process.env as Record<string, string | undefined>)
			: {};

	return {
		VITE_APP_TITLE:
			hydratedPublicEnv.VITE_APP_TITLE ??
			buildEnv.VITE_APP_TITLE ??
			pickNonEmpty(serverEnv.VITE_APP_TITLE),
		VITE_APP_URL:
			hydratedPublicEnv.VITE_APP_URL ??
			buildEnv.VITE_APP_URL ??
			pickNonEmpty(serverEnv.VITE_APP_URL) ??
			pickNonEmpty(serverEnv.BETTER_AUTH_URL),
		VITE_MIDTRANS_CLIENT_KEY:
			hydratedPublicEnv.VITE_MIDTRANS_CLIENT_KEY ??
			buildEnv.VITE_MIDTRANS_CLIENT_KEY ??
			pickNonEmpty(serverEnv.VITE_MIDTRANS_CLIENT_KEY) ??
			pickNonEmpty(serverEnv.MIDTRANS_CLIENT_KEY),
		VITE_MIDTRANS_SNAP_URL:
			hydratedPublicEnv.VITE_MIDTRANS_SNAP_URL ??
			buildEnv.VITE_MIDTRANS_SNAP_URL ??
			pickNonEmpty(serverEnv.VITE_MIDTRANS_SNAP_URL) ??
			pickNonEmpty(serverEnv.MIDTRANS_SNAP_URL),
		VITE_IMAGEKIT_PUBLIC_KEY:
			hydratedPublicEnv.VITE_IMAGEKIT_PUBLIC_KEY ??
			buildEnv.VITE_IMAGEKIT_PUBLIC_KEY ??
			pickNonEmpty(serverEnv.VITE_IMAGEKIT_PUBLIC_KEY) ??
			pickNonEmpty(serverEnv.IMAGEKIT_PUBLIC_KEY),
		VITE_IMAGEKIT_URL_ENDPOINT:
			hydratedPublicEnv.VITE_IMAGEKIT_URL_ENDPOINT ??
			buildEnv.VITE_IMAGEKIT_URL_ENDPOINT ??
			pickNonEmpty(serverEnv.VITE_IMAGEKIT_URL_ENDPOINT) ??
			pickNonEmpty(serverEnv.IMAGEKIT_URL_ENDPOINT),
	};
}
