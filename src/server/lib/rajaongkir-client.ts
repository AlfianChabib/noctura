import { HTTPException } from "hono/http-exception";
import { env } from "@/env";
import type {
	RajaOngkirConfig,
	RajaOngkirEnvelope,
} from "@/server/types/shipping";
import {
	DEFAULT_RAJAONGKIR_BASE_URL,
	normalizeBaseUrl,
	RAJAONGKIR_TIMEOUT_MS,
	resolveApiKey,
} from "./shipping-helpers";

export interface RajaOngkirClientDeps {
	fetchFn?: typeof fetch;
	getConfig?: () => Partial<RajaOngkirConfig>;
}

export interface RajaOngkirClient {
	getConfig(): Partial<RajaOngkirConfig>;
	request<T>(path: string, init: RequestInit, contextLabel: string): Promise<T>;
	postForm<T>(
		path: string,
		params: Record<string, string>,
		contextLabel: string,
	): Promise<T>;
}

export function defaultGetRajaOngkirConfig(): Partial<RajaOngkirConfig> {
	return {
		apiKey: env.RAJAONGKIR_API_KEY,
		baseUrl: env.RAJAONGKIR_BASE_URL ?? DEFAULT_RAJAONGKIR_BASE_URL,
		originSubdistrictId: env.RAJAONGKIR_ORIGIN_SUBDISTRICT_ID,
	};
}

/**
 * Creates a shared RajaOngkir Komerce V2 HTTP client handling API key headers,
 * request timeouts, and upstream envelope error normalization.
 */
export function createRajaOngkirClient(
	deps: RajaOngkirClientDeps = {},
): RajaOngkirClient {
	const fetchFn = deps.fetchFn ?? fetch;
	const getConfig = deps.getConfig ?? defaultGetRajaOngkirConfig;

	async function request<T>(
		path: string,
		init: RequestInit,
		contextLabel: string,
	): Promise<T> {
		const config = getConfig();
		const apiKey = resolveApiKey(config);
		const baseUrl = normalizeBaseUrl(config.baseUrl);
		const targetUrl = new URL(path.replace(/^\/+/, ""), baseUrl).toString();

		const headers = new Headers(init.headers);
		headers.set("key", apiKey);

		let response: Response;
		try {
			response = await fetchFn(targetUrl, {
				...init,
				headers,
				signal: init.signal ?? AbortSignal.timeout(RAJAONGKIR_TIMEOUT_MS),
			});
		} catch (error) {
			const isTimeout =
				error instanceof Error &&
				(error.name === "TimeoutError" || error.name === "AbortError");
			throw new HTTPException(isTimeout ? 504 : 502, {
				message: isTimeout
					? `Permintaan ${contextLabel} ke RajaOngkir melebihi batas waktu.`
					: `Gagal menghubungi layanan RajaOngkir saat ${contextLabel}.`,
			});
		}

		const payload = (await response
			.json()
			.catch(() => null)) as RajaOngkirEnvelope<T> | null;

		const metaCode = Number(payload?.meta?.code);
		const hasMetaError =
			payload?.meta?.status === false ||
			payload?.meta?.status === "error" ||
			(Number.isFinite(metaCode) && metaCode >= 400);

		if (!response.ok || hasMetaError) {
			const upstreamMessage =
				typeof payload?.meta?.message === "string" && payload.meta.message
					? payload.meta.message
					: `RajaOngkir mengembalikan status HTTP ${response.status}.`;
			throw new HTTPException(502, {
				message: `Gagal ${contextLabel}: ${upstreamMessage}`,
			});
		}

		return (payload?.data ?? ([] as unknown)) as T;
	}

	return {
		getConfig,
		request,
		postForm<T>(
			path: string,
			params: Record<string, string>,
			contextLabel: string,
		): Promise<T> {
			const formBody = new URLSearchParams(params);
			return request<T>(
				path,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/x-www-form-urlencoded",
					},
					body: formBody.toString(),
				},
				contextLabel,
			);
		},
	};
}
