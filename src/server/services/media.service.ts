import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { db } from "@/db";
import { orders } from "@/db/schema/orders";
import { env } from "@/env";
import type { Role } from "@/lib/auth-access";
import { IMAGEKIT_UPLOAD_URL } from "@/lib/imagekit";
import type {
	ImageKitConfig,
	MediaActor,
	MediaServiceDeps,
} from "@/server/types/media";
import {
	DEFAULT_SIGNATURE_TTL_SECONDS,
	type UploadSignatureRequest,
	type UploadSignatureResponse,
} from "@/shared/schemas/media";
import {
	computeImageKitSignature,
	resolveImageKitFolder,
	sanitizeImageFileName,
} from "../lib/media-utils";

const PRODUCT_UPLOAD_ROLES = new Set<Role>(["admin", "merchandiser"]);
const EVIDENCE_STAFF_ROLES = new Set<Role>([
	"admin",
	"cs_staff",
	"warehouse_staff",
]);

function defaultGetConfig(): ImageKitConfig | null {
	const publicKey = env.IMAGEKIT_PUBLIC_KEY;
	const privateKey = env.IMAGEKIT_PRIVATE_KEY;
	const urlEndpoint = env.IMAGEKIT_URL_ENDPOINT;

	if (!publicKey || !privateKey || !urlEndpoint) {
		return null;
	}

	return {
		publicKey,
		privateKey,
		urlEndpoint: urlEndpoint.replace(/\/+$/, ""),
	};
}

async function defaultVerifyOrderOwnership(
	orderId: string,
	actor: MediaActor,
): Promise<void> {
	const [order] = await db
		.select({ id: orders.id, userId: orders.userId })
		.from(orders)
		.where(eq(orders.id, orderId))
		.limit(1);

	if (!order) {
		throw new HTTPException(404, {
			message: "Pesanan tidak ditemukan untuk unggahan bukti retur.",
		});
	}

	if (!EVIDENCE_STAFF_ROLES.has(actor.role) && order.userId !== actor.id) {
		throw new HTTPException(403, {
			message:
				"Anda tidak memiliki izin mengunggah bukti retur untuk pesanan ini.",
		});
	}
}

export function createMediaService(deps: MediaServiceDeps = {}) {
	const getConfig = deps.getConfig ?? defaultGetConfig;
	const verifyOrderOwnership =
		deps.verifyOrderOwnership ?? defaultVerifyOrderOwnership;
	const nowSeconds = deps.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
	const createToken = deps.createToken ?? (() => crypto.randomUUID());

	return {
		async generateUploadSignature(
			input: UploadSignatureRequest,
			actor: MediaActor,
		): Promise<UploadSignatureResponse> {
			if (input.purpose === "product") {
				if (!PRODUCT_UPLOAD_ROLES.has(actor.role)) {
					throw new HTTPException(403, {
						message:
							"Akses ditolak: hanya merchandiser atau admin yang dapat mengunggah media produk.",
					});
				}
			} else if (input.purpose === "refund_proof") {
				if (actor.role !== "admin") {
					throw new HTTPException(403, {
						message:
							"Akses ditolak: hanya admin yang dapat mengunggah bukti transfer bank refund.",
					});
				}
			} else {
				await verifyOrderOwnership(input.orderId, actor);
			}

			const config = getConfig();
			if (!config) {
				throw new HTTPException(503, {
					message:
						"Konfigurasi ImageKit belum lengkap di server. Periksa IMAGEKIT_PUBLIC_KEY, IMAGEKIT_PRIVATE_KEY, dan IMAGEKIT_URL_ENDPOINT.",
				});
			}

			const ttlSeconds =
				input.expiresInSeconds ?? DEFAULT_SIGNATURE_TTL_SECONDS;
			const token = createToken();
			const expire = nowSeconds() + ttlSeconds;
			const signature = await computeImageKitSignature(
				config.privateKey,
				token,
				expire,
			);

			return {
				token,
				expire,
				signature,
				publicKey: config.publicKey,
				urlEndpoint: config.urlEndpoint.replace(/\/+$/, ""),
				uploadUrl: IMAGEKIT_UPLOAD_URL,
				folder: resolveImageKitFolder(input),
				sanitizedFileName: sanitizeImageFileName(
					input.fileName,
					input.mimeType,
				),
			};
		},
	};
}

export const mediaService = createMediaService();
export type MediaService = ReturnType<typeof createMediaService>;
