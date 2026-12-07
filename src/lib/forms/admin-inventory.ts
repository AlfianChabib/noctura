import { formOptions } from "@tanstack/react-form";
import { validateWithZodSchema } from "@/lib/forms/validation";
import type { AdminInventoryRow } from "@/lib/queries/admin-inventory";
import {
	type AdminStockAdjustmentType,
	type StockAdjustmentFormInput,
	type StockAdjustmentInput,
	stockAdjustmentSchema,
} from "@/shared/schemas/inventory";
import type { QcRmaInspectionInput } from "@/shared/schemas/returns";

export const QC_CHECKLIST_ITEMS = [
	{
		id: "hangtagIntact",
		label: "Hangtag dan segel label asli masih terpasang utuh",
	},
	{
		id: "cleanCondition",
		label: "Tidak terdapat noda, sobekan baru, atau bau parfum menyengat",
	},
	{
		id: "sizeLabelMatch",
		label: "Label ukuran & SKU fisik sesuai dengan item pengajuan retur",
	},
] as const;

export type QcChecklistKey = (typeof QC_CHECKLIST_ITEMS)[number]["id"];

export function createDefaultQcValues(): QcRmaInspectionInput {
	return {
		qcResult: "qc_passed",
		qcNotes: "",
		qcEvidenceUrls: [],
		restockReturnedItem: true,
		exchangeCourierCode: "jne",
		exchangeCourierService: "REG",
		exchangeAwbNumber: "",
	};
}

export const qcInspectionFormOpts = formOptions({
	defaultValues: createDefaultQcValues(),
});

export function normalizeQcInspectionPayload(
	raw: QcRmaInspectionInput,
	evidenceUrls: readonly string[],
	isSizeExchange: boolean,
): QcRmaInspectionInput {
	return {
		qcResult: raw.qcResult,
		qcNotes: raw.qcNotes?.trim() ? raw.qcNotes.trim() : undefined,
		qcEvidenceUrls: evidenceUrls.length > 0 ? [...evidenceUrls] : undefined,
		restockReturnedItem:
			raw.qcResult === "qc_passed" ? raw.restockReturnedItem : false,
		...(raw.qcResult === "qc_passed" && isSizeExchange
			? {
					exchangeCourierCode: raw.exchangeCourierCode || undefined,
					exchangeCourierService: raw.exchangeCourierService?.trim()
						? raw.exchangeCourierService.trim()
						: undefined,
					exchangeAwbNumber: raw.exchangeAwbNumber?.trim()
						? raw.exchangeAwbNumber.trim()
						: undefined,
				}
			: {}),
	};
}

export const MOVEMENT_TYPE_OPTIONS: ReadonlyArray<{
	value: AdminStockAdjustmentType;
	label: string;
}> = [
	{ value: "restock", label: "Restock — Tambah Stok Masuk" },
	{ value: "manual_adjust", label: "Koreksi Fisik — Stock Opname (+/-)" },
	{ value: "return_restock", label: "Return Restock — Retur Layak Jual" },
];

export const REFERENCE_TYPE_OPTIONS = [
	{ value: "manual", label: "Manual / Opname Gudang" },
	{ value: "return_request", label: "Tiket Retur (RMA)" },
] as const;

export function createDefaultAdjustmentValues(
	variantId: string,
): StockAdjustmentFormInput {
	return {
		variantId,
		movementType: "restock",
		quantityDelta: 1,
		notes: "",
		referenceType: "manual",
		referenceId: null,
	};
}

export function normalizeAdjustmentSubmission(
	raw: StockAdjustmentFormInput,
): StockAdjustmentInput {
	return stockAdjustmentSchema.parse({
		...raw,
		referenceId: raw.referenceId?.trim() ? raw.referenceId.trim() : null,
	});
}

export function validateAdjustmentForm(
	value: StockAdjustmentFormInput,
	variant: AdminInventoryRow,
) {
	const normalized: StockAdjustmentFormInput = {
		...value,
		referenceId: value.referenceId?.trim() ? value.referenceId.trim() : null,
	};

	const schemaErrors = validateWithZodSchema(
		stockAdjustmentSchema,
		normalized,
		"Periksa kembali rincian penyesuaian stok.",
	);
	if (schemaErrors) {
		return schemaErrors;
	}

	const nextStock = variant.stockQuantity + normalized.quantityDelta;
	if (nextStock < variant.reservedQuantity) {
		return {
			form: `Stok fisik hasil penyesuaian (${nextStock}) tidak boleh lebih kecil dari stok tereservasi (${variant.reservedQuantity}).`,
			fields: {
				quantityDelta: `Minimal stok fisik adalah ${variant.reservedQuantity} pcs (delta minimal ${variant.reservedQuantity - variant.stockQuantity}).`,
			},
		};
	}

	return undefined;
}

export const stockAdjustmentFormOpts = formOptions({
	defaultValues: createDefaultAdjustmentValues(""),
});
