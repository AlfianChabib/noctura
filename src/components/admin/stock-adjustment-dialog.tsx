import { formOptions } from "@tanstack/react-form";
import { AnimatePresence } from "framer-motion";
import { AlertCircle, ArrowDown, ArrowUp, PackagePlus } from "lucide-react";
import { useState } from "react";
import {
	FormFieldShell,
	formatFieldErrors,
	useAppForm,
	validateWithZodSchema,
} from "@/components/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
	type AdminInventoryRow,
	useAdjustStockMutation,
} from "@/lib/queries/admin-inventory";
import { cn } from "@/lib/utils";
import {
	type AdminStockAdjustmentType,
	type StockAdjustmentFormInput,
	type StockAdjustmentInput,
	stockAdjustmentSchema,
} from "@/shared/schemas/inventory";
import {
	computeAvailableStock,
	getStockAvailabilityStatus,
} from "@/shared/utils/stock";
import { toastActions } from "@/store/toast.store";

export interface StockAdjustmentDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	variant: AdminInventoryRow | null;
}

const MOVEMENT_TYPE_OPTIONS: ReadonlyArray<{
	value: AdminStockAdjustmentType;
	label: string;
}> = [
	{ value: "restock", label: "Restock — Tambah Stok Masuk" },
	{ value: "manual_adjust", label: "Koreksi Fisik — Stock Opname (+/-)" },
	{ value: "return_restock", label: "Return Restock — Retur Layak Jual" },
];

const REFERENCE_TYPE_OPTIONS = [
	{ value: "manual", label: "Manual / Opname Gudang" },
	{ value: "return_request", label: "Tiket Retur (RMA)" },
] as const;

function createDefaultAdjustmentValues(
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

function normalizeAdjustmentSubmission(
	raw: StockAdjustmentFormInput,
): StockAdjustmentInput {
	return stockAdjustmentSchema.parse({
		...raw,
		referenceId: raw.referenceId?.trim() ? raw.referenceId.trim() : null,
	});
}

function validateAdjustmentForm(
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

const stockAdjustmentFormOpts = formOptions({
	defaultValues: createDefaultAdjustmentValues(""),
});

function StockAdjustmentForm({
	variant,
	onClose,
}: {
	variant: AdminInventoryRow;
	onClose: () => void;
}) {
	const adjustMutation = useAdjustStockMutation();
	const [serverError, setServerError] = useState<string | null>(null);
	const [magnitudeText, setMagnitudeText] = useState("1");

	const form = useAppForm({
		...stockAdjustmentFormOpts,
		defaultValues: createDefaultAdjustmentValues(variant.id),
		validators: {
			onSubmit: ({ value }) => validateAdjustmentForm(value, variant),
		},
		onSubmit: async ({ value }) => {
			setServerError(null);
			try {
				const payload = normalizeAdjustmentSubmission(value);
				const result = await adjustMutation.mutateAsync(payload);
				toastActions.success(
					`Stok ${variant.sku} Diperbarui`,
					`Stok fisik kini ${result.variant.stockQuantity} pcs (${result.variant.availableQuantity} siap jual).`,
				);
				onClose();
			} catch (err) {
				setServerError(
					err instanceof Error
						? err.message
						: "Terjadi kesalahan saat menyimpan penyesuaian stok.",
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
			{/* Variant Context Summary */}
			<div className="border border-border bg-secondary/25 p-4 space-y-3">
				<div className="flex flex-wrap items-start justify-between gap-2">
					<div>
						<p className="text-sm font-medium text-foreground">
							{variant.productName}
						</p>
						<div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
							<span className="font-mono text-foreground">{variant.sku}</span>
							<span>·</span>
							<span className="inline-flex items-center gap-1.5">
								<span
									className="inline-block h-3 w-3 border border-border shrink-0"
									style={{ backgroundColor: variant.colorHex }}
									aria-hidden="true"
								/>
								{variant.colorName}
							</span>
							<span>·</span>
							<span>Ukuran {variant.sizeLabel}</span>
							<span>·</span>
							<span className="font-mono tabular-nums">
								{variant.weightGrams} g
							</span>
						</div>
					</div>
					<Badge variant="outline" size="sm" className="font-mono">
						{variant.isActive ? "SKU AKTIF" : "NONAKTIF"}
					</Badge>
				</div>

				<div className="grid grid-cols-3 gap-2 pt-2 border-t border-border text-xs">
					<div>
						<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
							Stok Fisik
						</p>
						<p className="font-mono tabular-nums text-sm font-semibold mt-0.5">
							{variant.stockQuantity}
						</p>
					</div>
					<div>
						<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
							Tereservasi
						</p>
						<p className="font-mono tabular-nums text-sm font-semibold mt-0.5">
							{variant.reservedQuantity}
						</p>
					</div>
					<div>
						<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
							Siap Jual
						</p>
						<p className="font-mono tabular-nums text-sm font-semibold mt-0.5">
							{variant.availableQuantity}
						</p>
					</div>
				</div>
			</div>

			{serverError && (
				<div
					role="alert"
					className="flex items-start gap-2.5 border border-destructive/50 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive"
				>
					<AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
					<span>{serverError}</span>
				</div>
			)}

			<div className="grid gap-4 sm:grid-cols-2">
				<form.AppField
					name="movementType"
					listeners={{
						onChange: ({ value: nextType }) => {
							const currentDelta = form.getFieldValue("quantityDelta");
							if (nextType !== "manual_adjust" && currentDelta < 0) {
								form.setFieldValue("quantityDelta", Math.abs(currentDelta));
							}
							if (nextType === "return_restock") {
								form.setFieldValue("referenceType", "return_request");
							} else if (
								form.getFieldValue("referenceType") === "return_request"
							) {
								form.setFieldValue("referenceType", "manual");
								form.setFieldValue("referenceId", null);
							}
						},
					}}
				>
					{(field) => (
						<field.SelectField
							label="Jenis Penyesuaian"
							options={MOVEMENT_TYPE_OPTIONS}
							description="Pilih restock, koreksi opname fisik, atau pengembalian retur."
						/>
					)}
				</form.AppField>

				<form.AppField name="referenceType">
					{(field) => (
						<field.SelectField
							label="Tipe Referensi"
							options={REFERENCE_TYPE_OPTIONS}
							description="Sumber dokumen pencatatan ledger."
						/>
					)}
				</form.AppField>
			</div>

			{/* Signed Delta Quantity Field */}
			<form.Subscribe
				selector={(state) => ({
					movementType: state.values.movementType,
					referenceType: state.values.referenceType,
					quantityDelta: state.values.quantityDelta,
				})}
			>
				{({ movementType, referenceType, quantityDelta }) => {
					const allowsNegative = movementType === "manual_adjust";
					const isNegative = allowsNegative && quantityDelta < 0;
					const nextPhysical = variant.stockQuantity + quantityDelta;
					const nextAvailable = computeAvailableStock(
						nextPhysical,
						variant.reservedQuantity,
					);
					const exceedsReserved = nextPhysical < variant.reservedQuantity;
					const nextStatus = getStockAvailabilityStatus(nextAvailable);

					return (
						<div className="space-y-4">
							<form.Field
								name="quantityDelta"
								validators={{
									onChange: ({ value }) => {
										if (!Number.isInteger(value) || value === 0) {
											return "Delta kuantitas harus bilangan bulat selain 0.";
										}
										if (
											(movementType === "restock" ||
												movementType === "return_restock") &&
											value <= 0
										) {
											return `Delta kuantitas harus bernilai positif untuk ${movementType}.`;
										}
										if (
											variant.stockQuantity + value <
											variant.reservedQuantity
										) {
											return `Stok fisik tidak boleh kurang dari stok tereservasi (${variant.reservedQuantity}).`;
										}
										return undefined;
									},
								}}
							>
								{(field) => {
									const fieldError = formatFieldErrors(field.state.meta.errors);
									return (
										<FormFieldShell
											label="Jumlah Penyesuaian (Delta)"
											htmlFor="stock-delta-input"
											description={
												allowsNegative
													? "Gunakan + untuk penambahan atau - untuk pengurangan stok fisik."
													: "Hanya mendukung nilai penambahan positif (> 0)."
											}
											error={fieldError}
										>
											<div className="flex items-stretch gap-2">
												{allowsNegative ? (
													<div className="inline-flex border border-input shrink-0">
														<button
															type="button"
															onClick={() => {
																const abs = Math.max(
																	1,
																	Math.abs(field.state.value || 1),
																);
																field.handleChange(abs);
																setMagnitudeText(String(abs));
															}}
															className={cn(
																"px-3 h-10 text-xs font-mono inline-flex items-center gap-1 transition-colors",
																!isNegative
																	? "bg-primary text-primary-foreground"
																	: "bg-background text-muted-foreground hover:text-foreground",
															)}
														>
															<ArrowUp className="h-3.5 w-3.5" />
															Tambah
														</button>
														<button
															type="button"
															onClick={() => {
																const abs = Math.max(
																	1,
																	Math.abs(field.state.value || 1),
																);
																field.handleChange(-abs);
																setMagnitudeText(String(abs));
															}}
															className={cn(
																"px-3 h-10 text-xs font-mono inline-flex items-center gap-1 border-l border-input transition-colors",
																isNegative
																	? "bg-destructive text-destructive-foreground"
																	: "bg-background text-muted-foreground hover:text-foreground",
															)}
														>
															<ArrowDown className="h-3.5 w-3.5" />
															Kurangi
														</button>
													</div>
												) : (
													<div className="inline-flex items-center px-3 h-10 border border-input bg-secondary/40 text-xs font-mono text-emerald-700 dark:text-emerald-400 shrink-0">
														+ TAMBAH
													</div>
												)}

												<Input
													id="stock-delta-input"
													type="number"
													min={1}
													step={1}
													inputMode="numeric"
													value={magnitudeText}
													onBlur={field.handleBlur}
													onChange={(e) => {
														const raw = e.target.value;
														setMagnitudeText(raw);
														const parsed = Number.parseInt(raw, 10);
														if (Number.isNaN(parsed) || parsed === 0) {
															field.handleChange(0);
															return;
														}
														const abs = Math.abs(parsed);
														field.handleChange(isNegative ? -abs : abs);
													}}
													className={cn(
														"font-mono tabular-nums",
														fieldError && "border-destructive",
													)}
												/>
											</div>
										</FormFieldShell>
									);
								}}
							</form.Field>

							{/* Live Stock Projection */}
							<div
								className={cn(
									"border p-3 text-xs flex flex-wrap items-center justify-between gap-2",
									exceedsReserved
										? "border-destructive/50 bg-destructive/5 text-destructive"
										: "border-border bg-card",
								)}
							>
								<span className="text-muted-foreground">
									Proyeksi setelah simpan:
								</span>
								<div className="flex items-center gap-3 font-mono tabular-nums">
									<span>
										Fisik:{" "}
										<strong className="text-foreground">
											{variant.stockQuantity} → {nextPhysical}
										</strong>
									</span>
									<span>·</span>
									<span>
										Siap Jual:{" "}
										<strong
											className={cn(
												nextStatus === "out_of_stock"
													? "text-destructive"
													: nextStatus === "low_stock"
														? "text-amber-700 dark:text-amber-400"
														: "text-emerald-700 dark:text-emerald-400",
											)}
										>
											{nextAvailable}
										</strong>
									</span>
								</div>
							</div>

							{referenceType === "return_request" && (
								<form.AppField name="referenceId">
									{(field) => (
										<field.InputField
											label="ID Tiket Retur / RMA (Opsional)"
											placeholder="UUID tiket retur (mis. 550e8400-e29b-41d4-a716-446655440000)"
											inputClassName="font-mono text-xs"
											description="Kosongkan jika belum menautkan ke UUID tiket RMA tertentu."
										/>
									)}
								</form.AppField>
							)}
						</div>
					);
				}}
			</form.Subscribe>

			<form.AppField
				name="notes"
				validators={{
					onBlur: ({ value }) => {
						if (!value || value.trim().length < 3) {
							return "Alasan penyesuaian wajib diisi minimal 3 karakter.";
						}
						return undefined;
					},
				}}
			>
				{(field) => (
					<field.TextareaField
						label="Alasan / Catatan Penyesuaian"
						rows={3}
						placeholder="Contoh: Restock PO batch #14 dari konveksi atau koreksi stock opname rak B2."
						description="Wajib diisi sebagai catatan audit imutabel di stock_movements."
					/>
				)}
			</form.AppField>

			<div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={onClose}
					disabled={adjustMutation.isPending}
				>
					Batal
				</Button>
				<form.AppForm>
					<form.SubmitButton
						isPending={adjustMutation.isPending}
						icon={<PackagePlus className="h-3.5 w-3.5" />}
					>
						Simpan Penyesuaian
					</form.SubmitButton>
				</form.AppForm>
			</div>
		</form>
	);
}

export function StockAdjustmentDialog({
	open,
	onOpenChange,
	variant,
}: StockAdjustmentDialogProps) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<AnimatePresence>
				{open && variant ? (
					<DialogContent className="max-w-xl p-6 gap-5">
						<div className="space-y-1 pr-10">
							<DialogTitle>Penyesuaian Stok SKU</DialogTitle>
							<DialogDescription className="text-xs">
								Setiap perubahan stok fisik dicatat secara atomik ke ledger
								audit{" "}
								<code className="font-mono text-foreground">
									stock_movements
								</code>
								.
							</DialogDescription>
						</div>

						<StockAdjustmentForm
							key={variant.id}
							variant={variant}
							onClose={() => onOpenChange(false)}
						/>
					</DialogContent>
				) : null}
			</AnimatePresence>
		</Dialog>
	);
}
