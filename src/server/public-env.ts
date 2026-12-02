import { createServerFn } from "@tanstack/react-start";
import { getPublicEnv, type PublicRuntimeEnv } from "@/lib/public-env";

/**
 * Exposes ONLY non-secret public client configuration from runtime environment
 * (e.g. Cloudflare Workers Secrets/Vars) to the browser during SSR hydration.
 */
export const getPublicEnvFn = createServerFn({ method: "GET" }).handler(
	async (): Promise<PublicRuntimeEnv> => {
		return getPublicEnv();
	},
);
