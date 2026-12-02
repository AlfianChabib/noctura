import {
	type AllowedImageMimeType,
	MIME_TYPE_TO_EXTENSION,
	type UploadSignatureRequest,
} from "@/shared/schemas/media";

/**
 * Strips path segments and unsafe characters, guaranteeing the output extension
 * matches the validated image MIME type.
 */
export function sanitizeImageFileName(
	rawName: string,
	mimeType: AllowedImageMimeType,
): string {
	const base = rawName.split(/[\\/]/).pop() ?? "image";
	const lastDot = base.lastIndexOf(".");
	const stemRaw = lastDot > 0 ? base.slice(0, lastDot) : base;

	const cleanStem =
		stemRaw
			.toLowerCase()
			.replace(/[^a-z0-9_-]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 80) || "noctura-media";

	const ext = MIME_TYPE_TO_EXTENSION[mimeType];
	return `${cleanStem}.${ext}`;
}

/**
 * Maps upload purpose to its canonical ImageKit folder path.
 */
export function resolveImageKitFolder(input: UploadSignatureRequest): string {
	if (input.purpose === "product") {
		return `/products/${input.categorySlug}/`;
	}
	if (input.purpose === "refund_proof") {
		return `/refunds/${input.returnRequestId}/`;
	}
	return `/evidence/${input.orderId}/`;
}

/**
 * Computes ImageKit Upload API v1 HMAC-SHA1 signature using Web Crypto API,
 * compatible with both Node.js 22+ and Cloudflare Workers (`workerd`).
 */
export async function computeImageKitSignature(
	privateKey: string,
	token: string,
	expire: number,
): Promise<string> {
	const encoder = new TextEncoder();
	const cryptoKey = await crypto.subtle.importKey(
		"raw",
		encoder.encode(privateKey),
		{ name: "HMAC", hash: "SHA-1" },
		false,
		["sign"],
	);
	const rawSignature = await crypto.subtle.sign(
		"HMAC",
		cryptoKey,
		encoder.encode(`${token}${expire}`),
	);
	return Array.from(new Uint8Array(rawSignature))
		.map((byte) => byte.toString(16).padStart(2, "0"))
		.join("");
}
