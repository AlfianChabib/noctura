import { useCallback, useEffect, useRef, useState } from "react";
import { env } from "@/env";
import { getPublicEnv } from "@/lib/public-env";

export const DEFAULT_MIDTRANS_SANDBOX_SNAP_URL =
	"https://app.sandbox.midtrans.com/snap/snap.js";
export const MIDTRANS_SNAP_SCRIPT_SELECTOR =
	'script[data-midtrans-snap="true"]';

export interface MidtransSnapResultPayload {
	status_code?: string;
	status_message?: string;
	transaction_id?: string;
	order_id?: string;
	gross_amount?: string;
	payment_type?: string;
	transaction_time?: string;
	transaction_status?: string;
	fraud_status?: string;
	pdf_url?: string;
	finish_redirect_url?: string;
	[key: string]: unknown;
}

export interface MidtransSnapPayCallbacks {
	onSuccess?: (result: MidtransSnapResultPayload) => void;
	onPending?: (result: MidtransSnapResultPayload) => void;
	onError?: (result: MidtransSnapResultPayload) => void;
	onClose?: () => void;
}

export interface MidtransSnapGlobal {
	pay: (snapToken: string, callbacks?: MidtransSnapPayCallbacks) => void;
	hide?: () => void;
}

declare global {
	interface Window {
		snap?: MidtransSnapGlobal;
	}
}

export interface MidtransClientConfig {
	clientKey: string;
	snapUrl: string;
}

let inFlightSnapLoad: Promise<MidtransSnapGlobal> | null = null;

export function resolveMidtransClientConfig(
	overrides?: Partial<MidtransClientConfig>,
): MidtransClientConfig {
	const runtimePublicEnv = getPublicEnv();
	const clientKey = (
		overrides?.clientKey ??
		runtimePublicEnv.VITE_MIDTRANS_CLIENT_KEY ??
		env.VITE_MIDTRANS_CLIENT_KEY ??
		""
	).trim();
	const snapUrl = (
		overrides?.snapUrl ??
		runtimePublicEnv.VITE_MIDTRANS_SNAP_URL ??
		env.VITE_MIDTRANS_SNAP_URL ??
		DEFAULT_MIDTRANS_SANDBOX_SNAP_URL
	).trim();

	if (!clientKey) {
		throw new Error(
			"Konfigurasi Midtrans Client Key (VITE_MIDTRANS_CLIENT_KEY) belum diatur.",
		);
	}

	return { clientKey, snapUrl };
}

export function resetMidtransSnapLoaderForTests(): void {
	inFlightSnapLoad = null;
}

export function loadMidtransSnapScript(
	overrides?: Partial<MidtransClientConfig>,
): Promise<MidtransSnapGlobal> {
	if (typeof window === "undefined" || typeof document === "undefined") {
		return Promise.reject(
			new Error("Midtrans Snap hanya dapat dimuat di lingkungan browser."),
		);
	}

	if (window.snap && typeof window.snap.pay === "function") {
		return Promise.resolve(window.snap);
	}

	if (inFlightSnapLoad) {
		return inFlightSnapLoad;
	}

	let config: MidtransClientConfig;
	try {
		config = resolveMidtransClientConfig(overrides);
	} catch (err) {
		return Promise.reject(
			err instanceof Error
				? err
				: new Error("Konfigurasi Midtrans Snap tidak valid."),
		);
	}

	inFlightSnapLoad = new Promise<MidtransSnapGlobal>((resolve, reject) => {
		const existingScript = document.querySelector<HTMLScriptElement>(
			MIDTRANS_SNAP_SCRIPT_SELECTOR,
		);

		const cleanupHandlers = (scriptEl: HTMLScriptElement) => {
			scriptEl.removeEventListener("load", handleLoad);
			scriptEl.removeEventListener("error", handleError);
		};

		const handleLoad = () => {
			if (existingScript) {
				cleanupHandlers(existingScript);
			}
			if (window.snap && typeof window.snap.pay === "function") {
				resolve(window.snap);
			} else {
				inFlightSnapLoad = null;
				reject(
					new Error(
						"Skrip Midtrans Snap termuat tetapi window.snap tidak tersedia.",
					),
				);
			}
		};

		const handleError = () => {
			if (existingScript) {
				cleanupHandlers(existingScript);
			}
			inFlightSnapLoad = null;
			reject(
				new Error(
					"Gagal memuat modal pembayaran Midtrans Snap. Periksa koneksi internet Anda.",
				),
			);
		};

		if (existingScript) {
			if (
				existingScript.dataset.loaded === "true" &&
				window.snap &&
				typeof window.snap.pay === "function"
			) {
				resolve(window.snap);
				return;
			}
			existingScript.addEventListener("load", handleLoad, { once: true });
			existingScript.addEventListener("error", handleError, { once: true });
			return;
		}

		const script = document.createElement("script");
		script.src = config.snapUrl;
		script.async = true;
		script.setAttribute("data-client-key", config.clientKey);
		script.setAttribute("data-midtrans-snap", "true");

		script.addEventListener(
			"load",
			() => {
				script.dataset.loaded = "true";
				if (window.snap && typeof window.snap.pay === "function") {
					resolve(window.snap);
				} else {
					inFlightSnapLoad = null;
					reject(
						new Error(
							"Skrip Midtrans Snap termuat tetapi window.snap tidak tersedia.",
						),
					);
				}
			},
			{ once: true },
		);

		script.addEventListener(
			"error",
			() => {
				script.remove();
				inFlightSnapLoad = null;
				reject(
					new Error(
						"Gagal memuat skrip pembayaran Midtrans Snap. Coba muat ulang halaman.",
					),
				);
			},
			{ once: true },
		);

		document.head.appendChild(script);
	});

	return inFlightSnapLoad;
}

export interface UseMidtransSnapOptions {
	preload?: boolean;
	clientKey?: string;
	snapUrl?: string;
}

export function useMidtransSnap(options: UseMidtransSnapOptions = {}) {
	const { preload = true, clientKey, snapUrl } = options;
	const [isReady, setIsReady] = useState<boolean>(
		() =>
			typeof window !== "undefined" && typeof window.snap?.pay === "function",
	);
	const [isLoadingScript, setIsLoadingScript] = useState(false);
	const [isPaying, setIsPaying] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const mountedRef = useRef(true);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	const ensureSnapLoaded = useCallback(async () => {
		if (
			typeof window !== "undefined" &&
			typeof window.snap?.pay === "function"
		) {
			if (mountedRef.current) {
				setIsReady(true);
				setError(null);
			}
			return window.snap;
		}

		if (mountedRef.current) {
			setIsLoadingScript(true);
			setError(null);
		}

		try {
			const snap = await loadMidtransSnapScript({ clientKey, snapUrl });
			if (mountedRef.current) {
				setIsReady(true);
			}
			return snap;
		} catch (err) {
			const message =
				err instanceof Error
					? err.message
					: "Gagal menyiapkan popup pembayaran Midtrans.";
			if (mountedRef.current) {
				setError(message);
				setIsReady(false);
			}
			throw new Error(message);
		} finally {
			if (mountedRef.current) {
				setIsLoadingScript(false);
			}
		}
	}, [clientKey, snapUrl]);

	useEffect(() => {
		if (!preload || typeof window === "undefined") {
			return;
		}
		// Preload silently so clicking "Bayar Sekarang" opens Snap immediately.
		void ensureSnapLoaded().catch(() => {
			// Surface script loading error only when the user actually initiates payment or inspects state.
		});
	}, [ensureSnapLoaded, preload]);

	const pay = useCallback(
		async (
			snapToken: string,
			callbacks: MidtransSnapPayCallbacks = {},
		): Promise<void> => {
			const trimmedToken = snapToken.trim();
			if (!trimmedToken) {
				const msg = "Snap token pembayaran tidak tersedia.";
				if (mountedRef.current) {
					setError(msg);
				}
				throw new Error(msg);
			}

			const snap = await ensureSnapLoaded();

			if (mountedRef.current) {
				setIsPaying(true);
				setError(null);
			}

			snap.pay(trimmedToken, {
				onSuccess: (result) => {
					if (mountedRef.current) {
						setIsPaying(false);
					}
					callbacks.onSuccess?.(result);
				},
				onPending: (result) => {
					if (mountedRef.current) {
						setIsPaying(false);
					}
					callbacks.onPending?.(result);
				},
				onError: (result) => {
					if (mountedRef.current) {
						setIsPaying(false);
						setError(
							result?.status_message ||
								"Terjadi kendala saat memproses pembayaran di Midtrans.",
						);
					}
					callbacks.onError?.(result);
				},
				onClose: () => {
					if (mountedRef.current) {
						setIsPaying(false);
					}
					callbacks.onClose?.();
				},
			});
		},
		[ensureSnapLoaded],
	);

	return {
		isReady,
		isLoadingScript,
		isPaying,
		error,
		clearError: useCallback(() => setError(null), []),
		ensureSnapLoaded,
		pay,
	};
}
