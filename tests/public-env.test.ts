import assert from "node:assert/strict";
import test from "node:test";
import { resolveMidtransClientConfig } from "@/hooks/use-midtrans-snap";
import { buildFashionImageUrl } from "@/lib/imagekit";
import { getPublicEnv, setPublicRuntimeEnv } from "@/lib/public-env";

test("public env supports SSR-hydrated Cloudflare runtime env and non-VITE server fallbacks", () => {
	setPublicRuntimeEnv(undefined);

	// 1. Hydrated runtime env (e.g. copy-pasted .env into Cloudflare Worker Variables & Secrets)
	setPublicRuntimeEnv({
		VITE_MIDTRANS_CLIENT_KEY: "SB-Mid-client-runtime-123",
		VITE_MIDTRANS_SNAP_URL: "https://app.sandbox.midtrans.com/snap/snap.js",
		VITE_IMAGEKIT_URL_ENDPOINT: "https://ik.imagekit.io/noctura",
	});

	const snapCfg = resolveMidtransClientConfig();
	assert.equal(snapCfg.clientKey, "SB-Mid-client-runtime-123");
	assert.equal(
		snapCfg.snapUrl,
		"https://app.sandbox.midtrans.com/snap/snap.js",
	);

	const imgUrl = buildFashionImageUrl("/products/coat.jpg");
	assert.ok(
		imgUrl.startsWith("https://ik.imagekit.io/noctura/products/coat.jpg"),
	);

	// 2. Server-side fallback when only non-VITE keys exist in process.env
	setPublicRuntimeEnv({});
	const envRecord = process.env as Record<string, string | undefined>;
	const prevViteClient = envRecord.VITE_MIDTRANS_CLIENT_KEY;
	const prevMidClient = envRecord.MIDTRANS_CLIENT_KEY;
	try {
		delete envRecord.VITE_MIDTRANS_CLIENT_KEY;
		envRecord.MIDTRANS_CLIENT_KEY = "SB-Mid-client-fallback-456";
		const resolved = getPublicEnv();
		assert.equal(
			resolved.VITE_MIDTRANS_CLIENT_KEY,
			"SB-Mid-client-fallback-456",
		);
	} finally {
		if (prevViteClient === undefined) {
			delete envRecord.VITE_MIDTRANS_CLIENT_KEY;
		} else {
			envRecord.VITE_MIDTRANS_CLIENT_KEY = prevViteClient;
		}
		if (prevMidClient === undefined) {
			delete envRecord.MIDTRANS_CLIENT_KEY;
		} else {
			envRecord.MIDTRANS_CLIENT_KEY = prevMidClient;
		}
		setPublicRuntimeEnv(undefined);
	}
});
