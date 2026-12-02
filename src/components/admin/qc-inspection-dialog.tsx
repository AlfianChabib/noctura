import { formOptions } from "@tanstack/react-form";
import { AnimatePresence } from "framer-motion";
import {
	AlertCircle,
	CheckCircle2,
	ClipboardCheck,
	XCircle,
} from "lucide-react";
import { useState } from "react";
import {
	ImageUpload,
	type ImageUploadValue,
} from "@/components/common/image-upload";
import {
	FormFieldShell,
	useAppForm,
	validateWithZodSchema,
} from "@/components/form";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useCompleteQcMutation } from "@/lib/queries/admin-refunds";
import { cn } from "@/lib/utils";
import {
	type QcRmaInspectionInput,
	qcRmaInspectionSchema,
	type RmaRequestDto,
} from "@/shared/schemas/returns";
import { SUPPORTED_COURIERS } from "@/shared/schemas/shipping";
import { toastActions } from "@/store/toast.store";

export interface QcInspectionDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	rma: RmaRequestDto | null;
	onCompleted?: (rma: RmaRequestDto) => void;
}

const COURIER_SELECT_OPTIONS = SUPPORTED_COURIERS.map((code) => ({
	value: code,
	label: code.toUpperCase(),
}));

const QC_CHECKLIST_ITEMS = [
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

type QcChecklistKey = (typeof QC_CHECKLIST_ITEMS)[number]["id"];

function createDefaultQcValues(): QcRmaInspectionInput {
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

const qcInspectionFormOpts = formOptions({
	defaultValues: createDefaultQcValues(),
});

function QcInspectionForm({
	rma,
	onClose,
	onCompleted,
}: {
	rma: RmaRequestDto;
	onClose: () => void;
	onCompleted?: (rma: RmaRequestDto) => void;
}) {
	const qcMutation = useCompleteQcMutation();
	const [serverError, setServerError] = useState<string | null>(null);
	const [qcUploads, setQcUploads] = useState<ImageUploadValue[]>([]);
	const [checklist, setChecklist] = useState<Record<QcChecklistKey, boolean>>({
		hangtagIntact: true,
		cleanCondition: true,
		sizeLabelMatch: true,
	});

	const isSizeExchange = rma.requestType === "size_exchange";

	const normalizePayload = (
		raw: QcRmaInspectionInput,
	): QcRmaInspectionInput => {
		const evidenceUrls = qcUploads.map((item) => item.url);
		return {
			qcResult: raw.qcResult,
			qcNotes: raw.qcNotes?.trim() ? raw.qcNotes.trim() : undefined,
			qcEvidenceUrls: evidenceUrls.length > 0 ? evidenceUrls : undefined,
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
	};

	const form = useAppForm({
		...qcInspectionFormOpts,
		validators: {
			onSubmit: ({ value }) => {
				const normalized = normalizePayload(value);
				const schemaErrors = validateWithZodSchema(
					qcRmaInspectionSchema,
					normalized,
					"Periksa kembali rincian hasil inspeksi QC.",
				);
				if (schemaErrors) {
					return schemaErrors;
				}
				if (
					normalized.qcResult === "qc_failed" &&
					(!normalized.qcEvidenceUrls || normalized.qcEvidenceUrls.length === 0)
				) {
					return {
						form: "Unggah minimal 1 foto bukti ketidaksesuaian kondisi fisik QC gudang.",
						fields: {},
					};
				}
				return undefined;
			},
		},
		onSubmit: async ({ value }) => {
			setServerError(null);
			try {
				const payload = qcRmaInspectionSchema.parse(normalizePayload(value));
				const res = await qcMutation.mutateAsync({
					returnId: rma.id,
					payload,
				});
				toastActions.success(
					`Inspeksi QC ${rma.rmaNumber} Tersimpan`,
					payload.qcResult === "qc_passed"
						? isSizeExchange
							? "QC lolos. Pengiriman varian pengganti telah dibuat dan email dikirim ke pelanggan."
							: "QC lolos. Tiket siap dilanjutkan ke proses pengembalian dana."
						: "QC ditolak. Reservasi stok pengganti dilepas dan notifikasi email dikirim ke pelanggan.",
				);
				onCompleted?.(res.returnRequest);
				onClose();
			} catch (err) {
				setServerError(
					err instanceof Error
						? err.message
						: "Gagal menyimpan hasil inspeksi QC gudang.",
				);
			}
		},
	});

	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				e.stopPropagation();
				void form.handleSubmit();
			}}
			className="space-y-5"
		>
			{/* Item & Return Context */}
			<div className="border border-border bg-secondary/25 p-4 space-y-2 text-xs">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<span className="font-mono font-semibold text-foreground">
						{rma.rmaNumber}
					</span>
					<span className="font-mono text-muted-foreground">
						Resi Balik: {rma.returnCourier?.toUpperCase() ?? "—"} ·{" "}
						{rma.returnAwb ?? "—"}
					</span>
				</div>
				{rma.orderItem && (
					<p className="text-foreground">
						{rma.orderItem.productNameSnapshot} ·{" "}
						<span className="font-mono">{rma.orderItem.skuSnapshot}</span> (
						{rma.orderItem.colorSnapshot} · Size {rma.orderItem.sizeSnapshot})
					</p>
				)}
				{isSizeExchange && rma.replacementVariant && (
					<p className="text-muted-foreground">
						Pengganti diminta:{" "}
						<span className="font-mono text-foreground">
							{rma.replacementVariant.sku}
						</span>{" "}
						({rma.replacementVariant.colorName} · Size{" "}
						{rma.replacementVariant.sizeLabel})
					</p>
				)}
			</div>

			{/* Physical Inspection Checklist */}
			<div className="border border-border p-4 space-y-3">
				<p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
					Daftar Periksa Fisik Pakaian
				</p>
				<div className="space-y-2.5">
					{QC_CHECKLIST_ITEMS.map((item) => {
						const checked = checklist[item.id];
						return (
							<label
								key={item.id}
								htmlFor={`qc-check-${item.id}`}
								className="flex items-start gap-2.5 text-xs cursor-pointer select-none"
							>
								<Checkbox
									id={`qc-check-${item.id}`}
									checked={checked}
									onCheckedChange={(next) => {
										const isChecked = next === true;
										setChecklist((prev) => ({
											...prev,
											[item.id]: isChecked,
										}));
									}}
									className="mt-0.5"
								/>
								<span
									className={cn(
										"leading-snug",
										checked
											? "text-foreground"
											: "text-amber-700 dark:text-amber-400",
									)}
								>
									{item.label}
								</span>
							</label>
						);
					})}
				</div>
			</div>

			{/* Outcome Selector */}
			<form.AppField name="qcResult">
				{(field) => {
					const isPassed = field.state.value === "qc_passed";
					return (
						<FormFieldShell label="Keputusan Hasil QC Gudang">
							<div className="grid grid-cols-2 gap-3">
								<button
									type="button"
									onClick={() => field.handleChange("qc_passed")}
									className={cn(
										"flex items-center gap-2 border p-3 text-left text-xs transition-colors",
										isPassed
											? "border-emerald-600 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 font-medium"
											: "border-border bg-card text-muted-foreground hover:text-foreground",
									)}
								>
									<CheckCircle2 className="h-4 w-4 shrink-0" />
									<div>
										<p className="font-semibold">Lolos QC (qc_passed)</p>
										<p className="text-[11px] opacity-80">
											{isSizeExchange
												? "Kirim ukuran pengganti"
												: "Lanjut ke proses refund"}
										</p>
									</div>
								</button>

								<button
									type="button"
									onClick={() => field.handleChange("qc_failed")}
									className={cn(
										"flex items-center gap-2 border p-3 text-left text-xs transition-colors",
										!isPassed
											? "border-destructive bg-destructive/10 text-destructive font-medium"
											: "border-border bg-card text-muted-foreground hover:text-foreground",
									)}
								>
									<XCircle className="h-4 w-4 shrink-0" />
									<div>
										<p className="font-semibold">Ditolak QC (qc_failed)</p>
										<p className="text-[11px] opacity-80">
											Hangtag rusak / tidak layak jual
										</p>
									</div>
								</button>
							</div>
						</FormFieldShell>
					);
				}}
			</form.AppField>

			<form.Subscribe selector={(state) => state.values.qcResult}>
				{(qcResult) => (
					<>
						{qcResult === "qc_passed" && (
							<div className="space-y-4 border border-border bg-muted/15 p-4">
								<form.AppField name="restockReturnedItem">
									{(field) => (
										<div className="flex items-start gap-2.5 text-xs">
											<Checkbox
												id="restockReturnedItem"
												checked={field.state.value}
												onCheckedChange={(checked) =>
													field.handleChange(checked === true)
												}
												className="mt-0.5"
											/>
											<div className="space-y-0.5">
												<Label
													htmlFor="restockReturnedItem"
													className="text-xs font-medium cursor-pointer"
												>
													Kembalikan unit lama ke stok katalog (
													<code className="font-mono">return_restock</code>)
												</Label>
												<p className="text-[11px] text-muted-foreground">
													Centang apabila pakaian retur masih layak jual kembali
													(+1 stok fisik SKU asal).
												</p>
											</div>
										</div>
									)}
								</form.AppField>

								{isSizeExchange && (
									<div className="space-y-3 border-t border-border pt-3">
										<p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
											Pengiriman Varian Pengganti (exchange_outbound)
										</p>
										<div className="grid gap-3 sm:grid-cols-2">
											<form.AppField name="exchangeCourierCode">
												{(field) => (
													<field.SelectField
														label="Kurir Pengganti"
														options={COURIER_SELECT_OPTIONS}
													/>
												)}
											</form.AppField>
											<form.AppField name="exchangeCourierService">
												{(field) => (
													<field.InputField
														label="Layanan Kurir"
														placeholder="Contoh: REG / YES"
													/>
												)}
											</form.AppField>
										</div>
										<form.AppField name="exchangeAwbNumber">
											{(field) => (
												<field.InputField
													label="Nomor Resi Pengganti (AWB)"
													placeholder="Opsional saat ini, contoh: JNE0099887766"
													inputClassName="font-mono uppercase"
													description="Isi nomor resi jika paket pengganti langsung diserahkan ke kurir."
												/>
											)}
										</form.AppField>
									</div>
								)}
							</div>
						)}

						<form.AppField name="qcNotes">
							{(field) => (
								<field.TextareaField
									label={
										qcResult === "qc_failed"
											? "Catatan Ketidaksesuaian Fisik (Wajib)"
											: "Catatan Inspeksi QC (Opsional)"
									}
									rows={3}
									placeholder={
										qcResult === "qc_failed"
											? "Contoh: Hangtag terlepas dan terdapat noda di bagian kerah."
											: "Contoh: Hangtag utuh, kondisi pakaian layak jual kembali."
									}
								/>
							)}
						</form.AppField>

						<div className="space-y-2">
							<Label className="text-xs font-medium">
								{qcResult === "qc_failed"
									? "Foto Bukti Ketidaksesuaian QC Gudang (Wajib via ImageKit)"
									: "Foto Dokumentasi QC Gudang (Opsional via ImageKit)"}
							</Label>
							<ImageUpload
								purpose="evidence"
								orderId={rma.orderId}
								maxFiles={4}
								value={qcUploads}
								onChange={setQcUploads}
								disabled={qcMutation.isPending}
							/>
						</div>
					</>
				)}
			</form.Subscribe>

			{serverError && (
				<div
					role="alert"
					className="flex items-start gap-2 border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive"
				>
					<AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
					<span>{serverError}</span>
				</div>
			)}

			<form.Subscribe selector={(state) => state.errorMap.onSubmit}>
				{(submitError) =>
					typeof submitError === "string" ? (
						<div
							role="alert"
							className="flex items-start gap-2 border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive"
						>
							<AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
							<span>{submitError}</span>
						</div>
					) : null
				}
			</form.Subscribe>

			<div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={onClose}
					disabled={qcMutation.isPending}
				>
					Batal
				</Button>
				<form.AppForm>
					<form.SubmitButton
						isPending={qcMutation.isPending}
						icon={<ClipboardCheck className="h-3.5 w-3.5" />}
					>
						Simpan Hasil QC
					</form.SubmitButton>
				</form.AppForm>
			</div>
		</form>
	);
}

export function QcInspectionDialog({
	open,
	onOpenChange,
	rma,
	onCompleted,
}: QcInspectionDialogProps) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<AnimatePresence>
				{open && rma ? (
					<DialogContent className="max-w-2xl p-6 gap-5">
						<div className="space-y-1 pr-10">
							<DialogTitle>Verifikasi QC Gudang (RMA)</DialogTitle>
							<DialogDescription className="text-xs">
								Periksa kondisi fisik pakaian retur sebelum menyetujui
								pengiriman pengganti, pengembalian dana, atau penolakan QC.
							</DialogDescription>
						</div>

						<QcInspectionForm
							key={rma.id}
							rma={rma}
							onClose={() => onOpenChange(false)}
							onCompleted={onCompleted}
						/>
					</DialogContent>
				) : null}
			</AnimatePresence>
		</Dialog>
	);
}
