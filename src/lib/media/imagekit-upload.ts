import { api } from "@/lib/api-client";
import {
	ALLOWED_IMAGE_MIME_TYPES,
	imagekitUploadResponseSchema,
	MAX_IMAGE_SIZE_BYTES,
	type UploadSignatureRequest,
	type UploadSignatureResponse,
	uploadSignatureResponseSchema,
} from "@/shared/schemas/media";

export const IMAGEKIT_ACCEPT_ATTR = ALLOWED_IMAGE_MIME_TYPES.join(",");
export const IMAGEKIT_MAX_SIZE_MB = Math.round(
	MAX_IMAGE_SIZE_BYTES / (1024 * 1024),
);

export function buildSignaturePayload(
	purpose: "product" | "evidence" | "refund_proof",
	file: File,
	categorySlug?: string,
	orderId?: string,
	returnRequestId?: string,
): UploadSignatureRequest | null {
	if (purpose === "product") {
		if (!categorySlug?.trim()) return null;
		return {
			purpose: "product",
			categorySlug: categorySlug.trim(),
			fileName: file.name,
			mimeType: file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number],
			fileSize: file.size,
		};
	}

	if (purpose === "refund_proof") {
		if (!returnRequestId?.trim()) return null;
		return {
			purpose: "refund_proof",
			returnRequestId: returnRequestId.trim(),
			fileName: file.name,
			mimeType: file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number],
			fileSize: file.size,
		};
	}

	if (!orderId?.trim()) return null;
	return {
		purpose: "evidence",
		orderId: orderId.trim(),
		fileName: file.name,
		mimeType: file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number],
		fileSize: file.size,
	};
}

export async function requestUploadSignature(
	payload: UploadSignatureRequest,
): Promise<UploadSignatureResponse> {
	const res = await api.media["upload-signature"].$post({
		json: payload,
	});

	if (!res.ok) {
		const errorBody = (await res.json().catch(() => null)) as {
			message?: string;
			error?: { message?: string } | string;
		} | null;
		const serverMessage =
			(typeof errorBody?.error === "object"
				? errorBody.error?.message
				: undefined) ?? errorBody?.message;
		throw new Error(
			serverMessage ||
				`Gagal mendapatkan signature upload (HTTP ${res.status}).`,
		);
	}

	const raw = await res.json();
	const parsed = uploadSignatureResponseSchema.safeParse(raw);
	if (!parsed.success) {
		throw new Error("Respons signature upload dari server tidak valid.");
	}
	return parsed.data;
}

export function uploadDirectToImageKit(
	file: File,
	sig: UploadSignatureResponse,
	onProgress: (percent: number) => void,
) {
	return new Promise<ReturnType<typeof imagekitUploadResponseSchema.parse>>(
		(resolve, reject) => {
			const formData = new FormData();
			formData.append("file", file);
			formData.append("fileName", sig.sanitizedFileName);
			formData.append("publicKey", sig.publicKey);
			formData.append("token", sig.token);
			formData.append("expire", String(sig.expire));
			formData.append("signature", sig.signature);
			formData.append("folder", sig.folder);
			formData.append("useUniqueFileName", "true");

			const xhr = new XMLHttpRequest();
			xhr.open("POST", sig.uploadUrl);

			xhr.upload.onprogress = (event) => {
				if (event.lengthComputable && event.total > 0) {
					onProgress(Math.round((event.loaded / event.total) * 100));
				}
			};

			xhr.onload = () => {
				let body: unknown = null;
				try {
					body = JSON.parse(xhr.responseText);
				} catch {
					reject(new Error("Respons ImageKit tidak dapat dibaca."));
					return;
				}

				if (xhr.status < 200 || xhr.status >= 300) {
					const errObj = body as { message?: string } | null;
					reject(
						new Error(
							errObj?.message ||
								`Upload ke ImageKit gagal (HTTP ${xhr.status}).`,
						),
					);
					return;
				}

				const parsed = imagekitUploadResponseSchema.safeParse(body);
				if (!parsed.success) {
					reject(new Error("Format respons upload ImageKit tidak valid."));
					return;
				}

				resolve(parsed.data);
			};

			xhr.onerror = () => {
				reject(new Error("Koneksi jaringan ke ImageKit terputus saat upload."));
			};

			xhr.onabort = () => {
				reject(new Error("Proses upload dibatalkan."));
			};

			xhr.send(formData);
		},
	);
}

export function deriveDefaultAltText(fileName: string): string {
	const stem = fileName
		.replace(/\.[^.]+$/, "")
		.replace(/[-_]+/g, " ")
		.trim();
	return stem || "Noctura garment photo";
}
