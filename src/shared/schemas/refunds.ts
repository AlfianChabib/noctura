import { z } from "zod";
import type { PaginationMeta } from "@/shared/types/pagination";
import { createPaginationQueryShape } from "./catalog";

export const REFUND_CHANNELS = [
	"midtrans_online",
	"manual_bank_transfer",
] as const;
export type RefundChannel = (typeof REFUND_CHANNELS)[number];

export const REFUND_STATUSES = [
	"requested",
	"processing",
	"confirmed",
	"failed",
] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export const INDONESIAN_BANK_OPTIONS = [
	"BCA",
	"Mandiri",
	"BRI",
	"BNI",
	"CIMB Niaga",
	"Permata",
	"Danamon",
	"BSI",
	"SeaBank",
	"Bank Jago",
	"Lainnya",
] as const;

export const DEFAULT_ADMIN_REFUNDS_LIMIT = 20;
export const MAX_ADMIN_REFUNDS_LIMIT = 50;

export const CREDIT_CARD_REFUND_WINDOW_DAYS = 180;
export const EWALLET_QRIS_REFUND_WINDOW_DAYS = 45;

export const refundIdParamsSchema = z.object({
	id: z.uuid({ error: "Refund ID harus berupa UUID yang valid." }),
});
export type RefundIdParams = z.infer<typeof refundIdParamsSchema>;

export const refundChannelSchema = z.enum(REFUND_CHANNELS, {
	error: "Kanal refund harus berupa midtrans_online atau manual_bank_transfer.",
});

export const refundStatusSchema = z.enum(REFUND_STATUSES, {
	error: "Status refund tidak valid.",
});

export const manualBankAccountSchema = z.strictObject({
	bankName: z
		.string({ error: "Nama bank wajib diisi." })
		.trim()
		.min(2, "Nama bank minimal 2 karakter.")
		.max(80, "Nama bank maksimal 80 karakter."),
	accountNumber: z
		.string({ error: "Nomor rekening wajib diisi." })
		.trim()
		.min(6, "Nomor rekening minimal 6 digit.")
		.max(32, "Nomor rekening maksimal 32 karakter.")
		.regex(
			/^[0-9-]+$/,
			"Nomor rekening hanya boleh berisi angka dan tanda hubung (-).",
		),
	accountHolderName: z
		.string({ error: "Nama pemilik rekening wajib diisi." })
		.trim()
		.min(2, "Nama pemilik rekening minimal 2 karakter.")
		.max(120, "Nama pemilik rekening maksimal 120 karakter."),
});

export type ManualBankAccountInput = z.infer<typeof manualBankAccountSchema>;

export const manualBankInfoSnapshotSchema = z.looseObject({
	bankName: z.string(),
	accountNumber: z.string(),
	accountHolderName: z.string(),
	proofImageUrl: z.url().optional(),
	transferReference: z.string().optional(),
	confirmedNotes: z.string().optional(),
	submittedAt: z.string().optional(),
});

export type ManualBankInfoSnapshot = z.infer<
	typeof manualBankInfoSnapshotSchema
>;

export const executeAdminRefundSchema = z.strictObject({
	amountIdr: z
		.int({ error: "Nominal refund harus berupa bilangan bulat Rupiah." })
		.positive("Nominal refund harus lebih besar dari Rp 0.")
		.optional(),
	reason: z
		.string()
		.trim()
		.min(3, "Alasan refund minimal 3 karakter.")
		.max(255, "Alasan refund maksimal 255 karakter.")
		.optional(),
	manualBankInfo: manualBankAccountSchema.optional(),
	proofImageUrl: z
		.url({ error: "URL bukti transfer bank harus berupa URL yang valid." })
		.optional(),
	transferReference: z
		.string()
		.trim()
		.max(100, "Referensi transfer maksimal 100 karakter.")
		.optional(),
});

export type ExecuteAdminRefundInput = z.infer<typeof executeAdminRefundSchema>;

export const confirmManualRefundSchema = z.strictObject({
	proofImageUrl: z.url({
		error: "URL bukti transfer bank (ImageKit) wajib valid.",
	}),
	transferReference: z
		.string()
		.trim()
		.max(100, "Nomor referensi transfer maksimal 100 karakter.")
		.optional(),
	notes: z
		.string()
		.trim()
		.max(255, "Catatan konfirmasi maksimal 255 karakter.")
		.optional(),
});

export type ConfirmManualRefundInput = z.infer<
	typeof confirmManualRefundSchema
>;

export const adminRefundsQuerySchema = z.strictObject({
	status: z
		.union([z.literal("").transform(() => undefined), refundStatusSchema])
		.optional(),
	refundChannel: z
		.union([z.literal("").transform(() => undefined), refundChannelSchema])
		.optional(),
	...createPaginationQueryShape(
		DEFAULT_ADMIN_REFUNDS_LIMIT,
		MAX_ADMIN_REFUNDS_LIMIT,
	),
});

export type AdminRefundsQuery = z.infer<typeof adminRefundsQuerySchema>;

export interface RefundChannelEvaluation {
	channel: RefundChannel;
	paymentType: string | null;
	acquiringBank: string | null;
	reason: string;
	onlineWindowExpired: boolean;
}

export interface PaymentRefundDto {
	id: string;
	paymentId: string;
	returnRequestId: string | null;
	rmaNumber: string | null;
	orderId: string | null;
	orderNumber: string | null;
	orderPaymentStatus: string | null;
	paymentType: string | null;
	acquiringBank: string | null;
	refundKey: string;
	refundChannel: RefundChannel;
	amountIdr: number;
	reason: string;
	status: RefundStatus;
	midtransRefundId: string | null;
	bankConfirmedAt: string | null;
	manualBankInfo: ManualBankInfoSnapshot | null;
	initiatedBy: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface RefundActionResponse {
	refund: PaymentRefundDto;
	channelEvaluation: RefundChannelEvaluation;
	nextAction: "await_midtrans_webhook" | "upload_transfer_proof" | "completed";
}

export interface AdminRefundsListResponse {
	items: PaymentRefundDto[];
	pagination: PaginationMeta;
}
