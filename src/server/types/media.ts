import type {
	UploadSignatureRequest,
	UploadSignatureResponse,
} from "@/shared/schemas/media";
import type { ServiceActor } from "./common";

export interface ImageKitConfig {
	publicKey: string;
	privateKey: string;
	urlEndpoint: string;
}

export type MediaActor = ServiceActor;

export interface MediaServiceDeps {
	getConfig?: () => ImageKitConfig | null;
	verifyOrderOwnership?: (orderId: string, actor: MediaActor) => Promise<void>;
	nowSeconds?: () => number;
	createToken?: () => string;
}

export interface MediaService {
	generateUploadSignature(
		input: UploadSignatureRequest,
		actor: MediaActor,
	): Promise<UploadSignatureResponse>;
}
