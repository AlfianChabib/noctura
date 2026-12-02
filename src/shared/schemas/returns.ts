import { z } from "zod";
import type { PaginationMeta } from "@/shared/types/pagination";
import { createPaginationQueryShape } from "./catalog";
import type { ReturnWindowEvaluation } from "./orders";
import type {
	ManualBankInfoSnapshot,
	RefundChannel,
	RefundChannelEvaluation,
	RefundStatus,
} from "./refunds";
import { courierCodeSchema } from "./shipping";
import type { ShipmentDirection, ShipmentStatus } from "./tracking";

export const RMA_REQUEST_TYPES = ["size_exchange", "refund"] as const;
export type RmaRequestType = (typeof RMA_REQUEST_TYPES)[number];

export const RMA_REASON_CODES = [
	"size_too_small",
	"size_too_large",
	"defect",
	"wrong_item",
	"other",
] as const;
export type RmaReasonCode = (typeof RMA_REASON_CODES)[number];

export const RMA_STATUSES = [
	"requested",
	"approved",
	"rejected",
	"item_shipped_back",
	"qc_passed",
	"qc_failed",
	"exchange_shipped",
	"refunded",
	"completed",
] as const;
export type RmaStatus = (typeof RMA_STATUSES)[number];

/**
 * Statuses that prevent filing another RMA for the same order item.
 * Only a CS-rejected request (`rejected`) may be re-filed within the H+7 window.
 */
export const NON_REAPPLYABLE_RMA_STATUSES = [
	"requested",
	"approved",
	"item_shipped_back",
	"qc_passed",
	"qc_failed",
	"exchange_shipped",
	"refunded",
	"completed",
] as const satisfies readonly RmaStatus[];

export const ACTIVE_RMA_STATUSES = [
	"requested",
	"approved",
	"item_shipped_back",
	"qc_passed",
	"exchange_shipped",
] as const satisfies readonly RmaStatus[];

export const RETURN_COURIER_CODES = [
	"jne",
	"jnt",
	"sicepat",
	"lion",
	"pos",
	"anteraja",
	"ninja",
	"tiki",
	"ide",
] as const;

export const MAX_EVIDENCE_URLS = 4;
export const DEFAULT_ADMIN_RETURNS_LIMIT = 20;
export const MAX_ADMIN_RETURNS_LIMIT = 50;

export const returnIdParamsSchema = z.object({
	id: z.uuid({ error: "Return Request ID harus berupa UUID yang valid." }),
});
export type ReturnIdParams = z.infer<typeof returnIdParamsSchema>;

export const rmaRequestTypeSchema = z.enum(RMA_REQUEST_TYPES, {
	error: "Jenis pengajuan harus berupa size_exchange atau refund.",
});

export const rmaReasonCodeSchema = z.enum(RMA_REASON_CODES, {
	error:
		"Alasan retur harus berupa size_too_small, size_too_large, defect, wrong_item, atau other.",
});

export const rmaStatusSchema = z.enum(RMA_STATUSES, {
	error: "Status RMA tidak valid.",
});

export const createRmaRequestSchema = z
	.strictObject({
		orderItemId: z.uuid({ error: "Item pesanan wajib dipilih." }),
		requestType: rmaRequestTypeSchema,
		reasonCode: rmaReasonCodeSchema,
		reasonDetail: z
			.string()
			.trim()
			.max(1000, "Penjelasan detail maksimal 1000 karakter.")
			.optional(),
		replacementVariantId: z
			.uuid({ error: "Varian pengganti harus berupa UUID yang valid." })
			.nullable()
			.optional(),
		evidenceUrls: z
			.array(
				z.url({
					error: "URL foto bukti harus berupa URL yang valid.",
				}),
			)
			.min(1, "Unggah minimal 1 foto bukti kondisi pakaian dan hangtag.")
			.max(
				MAX_EVIDENCE_URLS,
				`Maksimal ${MAX_EVIDENCE_URLS} foto bukti yang dapat diunggah.`,
			),
	})
	.superRefine((data, ctx) => {
		if (data.requestType === "size_exchange" && !data.replacementVariantId) {
			ctx.addIssue({
				code: "custom",
				path: ["replacementVariantId"],
				message: "Pilih varian ukuran pengganti untuk tukar ukuran.",
			});
		}

		if (data.requestType === "refund" && data.replacementVariantId) {
			ctx.addIssue({
				code: "custom",
				path: ["replacementVariantId"],
				message: "Pengajuan refund tidak boleh menyertakan varian pengganti.",
			});
		}

		if (
			data.reasonCode === "other" &&
			(!data.reasonDetail || data.reasonDetail.trim().length < 10)
		) {
			ctx.addIssue({
				code: "custom",
				path: ["reasonDetail"],
				message:
					"Jelaskan alasan retur minimal 10 karakter jika memilih alasan Lainnya.",
			});
		}
	});

export type CreateRmaRequestInput = z.infer<typeof createRmaRequestSchema>;

export const shipBackRmaSchema = z.strictObject({
	returnCourier: z
		.string({ error: "Kurir pengiriman balik wajib dipilih." })
		.trim()
		.min(2, "Nama kurir minimal 2 karakter.")
		.max(30, "Nama kurir maksimal 30 karakter.")
		.toLowerCase(),
	returnAwb: z
		.string({ error: "Nomor resi pengiriman balik wajib diisi." })
		.trim()
		.min(5, "Nomor resi minimal 5 karakter.")
		.max(64, "Nomor resi maksimal 64 karakter.")
		.regex(
			/^[A-Za-z0-9-]+$/,
			"Nomor resi hanya boleh berisi huruf, angka, dan tanda hubung (-).",
		),
});

export type ShipBackRmaInput = z.infer<typeof shipBackRmaSchema>;

export const reviewRmaRequestSchema = z
	.strictObject({
		action: z.enum(["approve", "reject"], {
			error: "Aksi review harus berupa approve atau reject.",
		}),
		notes: z
			.string()
			.trim()
			.max(500, "Catatan review maksimal 500 karakter.")
			.optional(),
	})
	.superRefine((data, ctx) => {
		if (data.action === "reject" && (!data.notes || data.notes.length < 5)) {
			ctx.addIssue({
				code: "custom",
				path: ["notes"],
				message: "Alasan penolakan wajib diisi minimal 5 karakter.",
			});
		}
	});

export type ReviewRmaRequestInput = z.infer<typeof reviewRmaRequestSchema>;

export const qcRmaInspectionSchema = z
	.strictObject({
		qcResult: z.enum(["qc_passed", "qc_failed"], {
			error: "Hasil inspeksi QC harus berupa qc_passed atau qc_failed.",
		}),
		qcNotes: z
			.string()
			.trim()
			.max(1000, "Catatan QC maksimal 1000 karakter.")
			.optional(),
		qcEvidenceUrls: z
			.array(
				z.url({
					error: "URL foto bukti QC harus berupa URL yang valid.",
				}),
			)
			.max(
				MAX_EVIDENCE_URLS,
				`Maksimal ${MAX_EVIDENCE_URLS} foto bukti inspeksi QC.`,
			)
			.optional(),
		restockReturnedItem: z.boolean().default(true),
		exchangeCourierCode: courierCodeSchema.optional(),
		exchangeCourierService: z
			.string()
			.trim()
			.min(1, "Layanan kurir pengganti tidak boleh kosong.")
			.max(50, "Layanan kurir pengganti maksimal 50 karakter.")
			.optional(),
		exchangeAwbNumber: z
			.string()
			.trim()
			.min(5, "Nomor resi pengganti minimal 5 karakter.")
			.max(64, "Nomor resi pengganti maksimal 64 karakter.")
			.regex(
				/^[A-Za-z0-9-]+$/,
				"Nomor resi pengganti hanya boleh berisi huruf, angka, dan tanda hubung (-).",
			)
			.optional(),
	})
	.superRefine((data, ctx) => {
		if (
			data.qcResult === "qc_failed" &&
			(!data.qcNotes || data.qcNotes.length < 5)
		) {
			ctx.addIssue({
				code: "custom",
				path: ["qcNotes"],
				message: "Catatan ketidaksesuaian QC wajib diisi minimal 5 karakter.",
			});
		}
	});

export type QcRmaInspectionInput = z.infer<typeof qcRmaInspectionSchema>;

export const ADMIN_RETURNS_TABS = [
	"all",
	"requested",
	"approved",
	"item_shipped_back",
	"qc_passed",
	"qc_failed",
	"completed",
] as const;

export type AdminReturnsTab = (typeof ADMIN_RETURNS_TABS)[number];

export const ADMIN_RETURNS_TAB_MAP: Record<
	Exclude<AdminReturnsTab, "all">,
	readonly RmaStatus[]
> = {
	requested: ["requested"],
	approved: ["approved"],
	item_shipped_back: ["item_shipped_back"],
	qc_passed: ["qc_passed"],
	qc_failed: ["qc_failed"],
	completed: ["exchange_shipped", "refunded", "completed"],
};

export const ADMIN_RETURNS_SORT_OPTIONS = [
	"created_desc",
	"created_asc",
	"updated_desc",
] as const;

export type AdminReturnsSortOption =
	(typeof ADMIN_RETURNS_SORT_OPTIONS)[number];

export const adminReturnsTabSchema = z.enum(ADMIN_RETURNS_TABS, {
	error: "Tab antrean RMA tidak valid.",
});

export const adminReturnsSortSchema = z.enum(ADMIN_RETURNS_SORT_OPTIONS, {
	error: "Opsi pengurutan antrean RMA tidak valid.",
});

export const adminReturnsQuerySchema = z.strictObject({
	tab: z
		.union([z.literal("").transform(() => undefined), adminReturnsTabSchema])
		.optional(),
	status: z
		.union([z.literal("").transform(() => undefined), rmaStatusSchema])
		.optional(),
	requestType: z
		.union([z.literal("").transform(() => undefined), rmaRequestTypeSchema])
		.optional(),
	search: z
		.string()
		.trim()
		.max(120, "Kata kunci pencarian maksimal 120 karakter.")
		.optional()
		.transform((val) => (val && val.length > 0 ? val : undefined)),
	sort: z
		.union([z.literal("").transform(() => undefined), adminReturnsSortSchema])
		.optional(),
	...createPaginationQueryShape(
		DEFAULT_ADMIN_RETURNS_LIMIT,
		MAX_ADMIN_RETURNS_LIMIT,
	),
});

export type AdminReturnsQuery = z.infer<typeof adminReturnsQuerySchema>;
export type AdminReturnsTabCounts = Record<AdminReturnsTab, number>;

export interface ReplacementVariantOption {
	variantId: string;
	productId: string;
	sku: string;
	colorName: string;
	colorHex: string;
	sizeLabel: string;
	sizeSortOrder: number;
	priceIdr: number;
	availableQuantity: number;
	inStock: boolean;
}

export interface RmaOrderItemSnapshotDto {
	id: string;
	variantId: string;
	skuSnapshot: string;
	productNameSnapshot: string;
	colorSnapshot: string;
	sizeSnapshot: string;
	unitPriceIdr: number;
	quantity: number;
	subtotalIdr: number;
}

export interface RmaExchangeShipmentDto {
	id: string;
	direction: ShipmentDirection;
	shipmentStatus: ShipmentStatus;
	courierCode: string;
	courierService: string;
	awbNumber: string | null;
	shippedAt: string | null;
	deliveredAt: string | null;
}

export interface RmaRefundSummaryDto {
	id: string;
	refundKey: string;
	refundChannel: RefundChannel;
	amountIdr: number;
	status: RefundStatus;
	midtransRefundId: string | null;
	bankConfirmedAt: string | null;
	manualBankInfo: ManualBankInfoSnapshot | null;
	createdAt: string;
	updatedAt: string;
}

export interface RmaRequestDto {
	id: string;
	rmaNumber: string;
	orderId: string;
	orderNumber: string | null;
	orderItemId: string;
	userId: string | null;
	requestType: RmaRequestType;
	reasonCode: RmaReasonCode;
	reasonDetail: string | null;
	replacementVariantId: string | null;
	replacementVariant: ReplacementVariantOption | null;
	evidenceUrls: string[];
	qcEvidenceUrls: string[];
	status: RmaStatus;
	returnCourier: string | null;
	returnAwb: string | null;
	refundAmountIdr: number | null;
	qcNotes: string | null;
	reviewedBy: string | null;
	orderItem: RmaOrderItemSnapshotDto | null;
	exchangeShipment: RmaExchangeShipmentDto | null;
	refund: RmaRefundSummaryDto | null;
	createdAt: string;
	updatedAt: string;
}

export interface OrderReturnsContextResponse {
	orderId: string;
	orderNumber: string;
	orderStatus: string;
	returnWindow: {
		eligible: boolean;
		deadlineAt: string | null;
		remainingDays: number;
	};
	returns: RmaRequestDto[];
	replacementOptionsByOrderItemId: Record<string, ReplacementVariantOption[]>;
	eligibleOrderItemIds: string[];
	refundChannelEvaluation: RefundChannelEvaluation | null;
}

export interface RmaActionResponse {
	returnRequest: RmaRequestDto;
}

export interface AdminReturnsListResponse {
	items: RmaRequestDto[];
	pagination: PaginationMeta;
	tabCounts: AdminReturnsTabCounts;
}

export function serializeReturnWindow(
	windowEval: ReturnWindowEvaluation,
): OrderReturnsContextResponse["returnWindow"] {
	return {
		eligible: windowEval.eligible,
		deadlineAt: windowEval.deadlineAt
			? windowEval.deadlineAt.toISOString()
			: null,
		remainingDays: windowEval.remainingDays,
	};
}
