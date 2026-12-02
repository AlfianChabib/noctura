import { AlertCircle, ArrowLeftRight, Info } from "lucide-react";
import { useMemo, useState } from "react";
import {
	ImageUpload,
	type ImageUploadValue,
} from "@/components/common/image-upload";
import { Button } from "@/components/ui/button";
import { formatIdr } from "@/lib/format";
import { ReturnApiError, useCreateRmaMutation } from "@/lib/queries/returns";
import type { CheckoutOrderItemResponse } from "@/shared/schemas/checkout";
import {
	MAX_EVIDENCE_URLS,
	type ReplacementVariantOption,
	RMA_REASON_CODES,
	RMA_REQUEST_TYPES,
	type RmaRequestDto,
} from "@/shared/schemas/returns";
import {
	createEmptyRmaFormValues,
	formatFieldErrors,
	rmaFormOpts,
	useRmaAppForm,
	validateRmaWithZod,
} from "./rma-form-config";
import {
	getRmaReasonCodeLabel,
	getRmaRequestTypeLabel,
} from "./rma-status-badge";

export interface RmaRequestFormProps {
	orderId: string;
	orderItems: readonly CheckoutOrderItemResponse[];
	eligibleOrderItemIds: readonly string[];
	replacementOptionsByOrderItemId: Record<string, ReplacementVariantOption[]>;
	onSubmitted?: (created: RmaRequestDto) => void;
}

const REQUEST_TYPE_OPTIONS = RMA_REQUEST_TYPES.map((value) => ({
	value,
	label: getRmaRequestTypeLabel(value),
}));

const REASON_CODE_OPTIONS = RMA_REASON_CODES.map((value) => ({
	value,
	label: getRmaReasonCodeLabel(value),
}));

export function RmaRequestForm({
	orderId,
	orderItems,
	eligibleOrderItemIds,
	replacementOptionsByOrderItemId,
	onSubmitted,
}: RmaRequestFormProps) {
	const createRmaMutation = useCreateRmaMutation(orderId);
	const [evidenceItems, setEvidenceItems] = useState<ImageUploadValue[]>([]);
	const [serverError, setServerError] = useState<string | null>(null);
	const [offerRefundSwitch, setOfferRefundSwitch] = useState(false);

	const eligibleItems = useMemo(() => {
		const eligibleSet = new Set(eligibleOrderItemIds);
		return orderItems.filter((item) => eligibleSet.has(item.id));
	}, [orderItems, eligibleOrderItemIds]);

	const itemOptions = useMemo(
		() =>
			eligibleItems.map((item) => ({
				value: item.id,
				label: `${item.productNameSnapshot} — ${item.colorSnapshot} · Size ${item.sizeSnapshot} (${item.quantity} pcs · ${formatIdr(item.subtotalIdr)})`,
			})),
		[eligibleItems],
	);

	const defaultOrderItemId = eligibleItems[0]?.id ?? "";

	const form = useRmaAppForm({
		...rmaFormOpts,
		defaultValues: createEmptyRmaFormValues(defaultOrderItemId),
		validators: {
			onSubmit: ({ value }) => validateRmaWithZod(value),
		},
		onSubmit: async ({ value }) => {
			setServerError(null);
			setOfferRefundSwitch(false);
			try {
				const result = await createRmaMutation.mutateAsync({
					...value,
					reasonDetail: value.reasonDetail?.trim() || undefined,
					replacementVariantId:
						value.requestType === "size_exchange"
							? value.replacementVariantId
							: null,
				});
				setEvidenceItems([]);
				form.reset();
				onSubmitted?.(result.returnRequest);
			} catch (err) {
				if (err instanceof ReturnApiError) {
					setServerError(err.message);
					if (err.code === "REPLACEMENT_OUT_OF_STOCK") {
						setOfferRefundSwitch(true);
					}
				} else {
					setServerError(
						err instanceof Error
							? err.message
							: "Terjadi kesalahan saat mengirim pengajuan retur.",
					);
				}
			}
		},
	});

	if (eligibleItems.length === 0) {
		return null;
	}

	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				e.stopPropagation();
				void form.handleSubmit();
			}}
			className="space-y-6 border border-border bg-card p-6 sm:p-7"
		>
			<div className="space-y-1 border-b border-border pb-4">
				<p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
					Formulir RMA &amp; Tukar Ukuran
				</p>
				<h2 className="font-display text-xl font-semibold tracking-tight text-foreground">
					Ajukan Retur atau Penukaran Ukuran
				</h2>
				<p className="text-xs leading-relaxed text-muted-foreground">
					Pastikan pakaian belum dicuci/dipakai di luar ruangan dan hangtag
					masih terpasang utuh. Stok ukuran pengganti akan diamankan begitu tim
					CS menyetujui pengajuan Anda.
				</p>
			</div>

			{serverError && (
				<div
					role="alert"
					className="flex flex-col gap-3 border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive"
				>
					<div className="flex items-start gap-2.5">
						<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
						<span>{serverError}</span>
					</div>
					{offerRefundSwitch && (
						<div>
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => {
									form.setFieldValue("requestType", "refund");
									form.setFieldValue("replacementVariantId", null);
									setOfferRefundSwitch(false);
									setServerError(null);
								}}
								className="rounded-none text-xs uppercase tracking-wider"
							>
								Alihkan ke Pengajuan Refund
							</Button>
						</div>
					)}
				</div>
			)}

			<div className="grid gap-5 md:grid-cols-2">
				<form.AppField
					name="orderItemId"
					listeners={{
						onChange: () => {
							form.setFieldValue("replacementVariantId", null);
						},
					}}
				>
					{(field) => (
						<field.SelectField
							label="Item Pakaian yang Diajukan"
							options={itemOptions}
							placeholder="Pilih item pesanan..."
							className="md:col-span-2"
						/>
					)}
				</form.AppField>

				<form.AppField
					name="requestType"
					listeners={{
						onChange: ({ value }) => {
							if (value === "refund") {
								form.setFieldValue("replacementVariantId", null);
							}
						},
					}}
				>
					{(field) => (
						<field.SelectField
							label="Jenis Resolusi RMA"
							options={REQUEST_TYPE_OPTIONS}
							description="Pilih Tukar Ukuran untuk menukar ke ukuran/varian lain, atau Refund untuk pengembalian dana."
						/>
					)}
				</form.AppField>

				<form.AppField name="reasonCode">
					{(field) => (
						<field.SelectField
							label="Alasan Pengajuan"
							options={REASON_CODE_OPTIONS}
						/>
					)}
				</form.AppField>
			</div>

			<form.Subscribe
				selector={(state) => ({
					orderItemId: state.values.orderItemId,
					requestType: state.values.requestType,
					replacementVariantId: state.values.replacementVariantId,
				})}
			>
				{({ orderItemId, requestType, replacementVariantId }) => {
					if (requestType !== "size_exchange") {
						const selectedItem = eligibleItems.find(
							(item) => item.id === orderItemId,
						);
						return (
							<div className="flex items-start gap-2.5 border border-border bg-muted/20 px-4 py-3 text-xs text-muted-foreground">
								<Info className="mt-0.5 h-4 w-4 shrink-0 text-foreground" />
								<div className="space-y-0.5">
									<p className="font-medium text-foreground">
										Estimasi Pengembalian Dana (Refund)
									</p>
									<p>
										Nilai item:{" "}
										<span className="font-mono font-medium text-foreground">
											{selectedItem ? formatIdr(selectedItem.subtotalIdr) : "—"}
										</span>
										. Dana diproses setelah barang lolos inspeksi QC di gudang.
									</p>
								</div>
							</div>
						);
					}

					const rawOptions = replacementOptionsByOrderItemId[orderItemId] ?? [];
					const inStockOptions = rawOptions.filter((opt) => opt.inStock);
					const replacementSelectOptions = rawOptions.map((opt) => ({
						value: opt.variantId,
						label: `${opt.colorName} · Size ${opt.sizeLabel} — ${
							opt.inStock
								? `Tersedia (${opt.availableQuantity} unit)`
								: "Stok Habis"
						}`,
					}));
					const selectedReplacement = rawOptions.find(
						(opt) => opt.variantId === replacementVariantId,
					);
					const noReplacementAvailable =
						rawOptions.length === 0 || inStockOptions.length === 0;
					const selectedIsOutOfStock =
						selectedReplacement !== undefined && !selectedReplacement.inStock;

					return (
						<div className="space-y-3">
							<form.AppField name="replacementVariantId">
								{(field) => (
									<field.SelectField
										label="Pilih Ukuran / Varian Pengganti"
										options={replacementSelectOptions}
										nullable
										emptyLabel="Pilih varian pengganti..."
										placeholder="Pilih ukuran pengganti..."
										description="Varian pengganti akan di-soft-reserve saat pengajuan disetujui CS."
									/>
								)}
							</form.AppField>

							{(noReplacementAvailable || selectedIsOutOfStock) && (
								<div className="flex flex-col gap-2.5 border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
									<p>
										{noReplacementAvailable
											? "Semua ukuran pengganti untuk produk ini sedang kosong. Anda dapat beralih ke pengajuan Refund."
											: `Stok untuk ${selectedReplacement?.colorName} Size ${selectedReplacement?.sizeLabel} saat ini kosong. Pilih ukuran lain yang tersedia atau alihkan ke Refund.`}
									</p>
									<div>
										<Button
											type="button"
											variant="outline"
											size="sm"
											onClick={() => {
												form.setFieldValue("requestType", "refund");
												form.setFieldValue("replacementVariantId", null);
											}}
											className="rounded-none text-xs uppercase tracking-wider"
										>
											Beralih ke Refund
										</Button>
									</div>
								</div>
							)}
						</div>
					);
				}}
			</form.Subscribe>

			<form.AppField name="reasonDetail">
				{(field) => (
					<field.TextareaField
						label="Penjelasan Detail Kondisi / Ukuran"
						rows={3}
						placeholder="Contoh: Bagian bahu dan dada terasa terlalu sempit, ingin tukar ke size L. Hangtag masih utuh."
						description="Wajib diisi minimal 10 karakter apabila memilih alasan Lainnya."
					/>
				)}
			</form.AppField>

			<form.Field name="evidenceUrls">
				{(field) => {
					const error = formatFieldErrors(field.state.meta.errors);
					return (
						<div className="space-y-2">
							<div className="space-y-1">
								<p className="text-xs font-medium uppercase tracking-wider text-foreground">
									Foto Bukti Kondisi Pakaian &amp; Hangtag Utuh
								</p>
								<p className="text-[11px] text-muted-foreground">
									Unggah 1–{MAX_EVIDENCE_URLS} foto yang memperlihatkan kondisi
									pakaian dan label/hangtag masih terpasang.
								</p>
							</div>
							<ImageUpload
								purpose="evidence"
								orderId={orderId}
								maxFiles={MAX_EVIDENCE_URLS}
								value={evidenceItems}
								onChange={(items) => {
									setEvidenceItems(items);
									field.handleChange(items.map((item) => item.url));
									field.handleBlur();
								}}
							/>
							{error && <p className="text-xs text-destructive">{error}</p>}
						</div>
					);
				}}
			</form.Field>

			<div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
				<form.AppForm>
					<form.SubmitButton
						isPending={createRmaMutation.isPending}
						icon={<ArrowLeftRight className="h-3.5 w-3.5" />}
						className="rounded-none text-xs uppercase tracking-widest"
					>
						Kirim Pengajuan Retur
					</form.SubmitButton>
				</form.AppForm>
			</div>
		</form>
	);
}
