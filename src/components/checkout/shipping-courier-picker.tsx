import {
	AlertCircle,
	Box,
	Clock,
	PackageCheck,
	RefreshCw,
	Truck,
} from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { FormFieldShell } from "@/components/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { formatIdr } from "@/lib/format";
import { useShippingQuoteMutation } from "@/lib/queries/shipping";
import { cn } from "@/lib/utils";
import type {
	ShippingQuoteItem,
	ShippingQuoteResponse,
	ShippingRateOption,
} from "@/shared/schemas/shipping";
import {
	checkoutFormOpts,
	formatFieldErrors,
	withCheckoutForm,
} from "./checkout-form-config";

interface CourierBrandVisual {
	shortCode: string;
	displayName: string;
	accentClass: string;
}

const COURIER_BRAND_META: Record<string, CourierBrandVisual> = {
	jne: {
		shortCode: "JNE",
		displayName: "JNE Express",
		accentClass:
			"border-blue-600/35 bg-blue-600/10 text-blue-700 dark:text-blue-300",
	},
	jnt: {
		shortCode: "J&T",
		displayName: "J&T Express",
		accentClass:
			"border-red-600/35 bg-red-600/10 text-red-700 dark:text-red-300",
	},
	sicepat: {
		shortCode: "SiCepat",
		displayName: "SiCepat Ekspres",
		accentClass:
			"border-rose-600/35 bg-rose-600/10 text-rose-700 dark:text-rose-300",
	},
	lion: {
		shortCode: "LION",
		displayName: "Lion Parcel",
		accentClass:
			"border-amber-600/35 bg-amber-600/10 text-amber-800 dark:text-amber-300",
	},
	pos: {
		shortCode: "POS",
		displayName: "POS Indonesia",
		accentClass:
			"border-orange-600/35 bg-orange-600/10 text-orange-800 dark:text-orange-300",
	},
};

function getCourierVisual(
	courierCode: string,
	fallbackName: string,
): CourierBrandVisual {
	const key = courierCode.trim().toLowerCase();
	return (
		COURIER_BRAND_META[key] ?? {
			shortCode: courierCode.toUpperCase(),
			displayName: fallbackName || courierCode.toUpperCase(),
			accentClass: "border-border bg-secondary text-foreground",
		}
	);
}

function formatWeightKg(grams: number): string {
	const kg = grams / 1000;
	return `${grams.toLocaleString("id-ID")} g (${kg.toFixed(kg >= 1 ? 1 : 2)} kg)`;
}

function rateIdentity(courierCode: string, courierService: string): string {
	return `${courierCode.trim().toLowerCase()}::${courierService.trim().toUpperCase()}`;
}

export const ShippingCourierPicker = withCheckoutForm({
	...checkoutFormOpts,
	props: {
		destinationSubdistrictId: 0,
		items: [] as readonly ShippingQuoteItem[],
		onRateSelect: (_rate: ShippingRateOption | null) => {},
		onQuoteLoaded: (_quote: ShippingQuoteResponse | null) => {},
	},
	render: function ShippingCourierPickerRender({
		form,
		destinationSubdistrictId,
		items,
		onRateSelect,
		onQuoteLoaded,
	}) {
		const quoteMutation = useShippingQuoteMutation();
		const lastFetchKeyRef = useRef<string>("");

		const itemsSignature = useMemo(
			() =>
				items
					.map((item) => `${item.variantId}:${item.quantity}`)
					.sort()
					.join("|"),
			[items],
		);

		const fetchSignature =
			destinationSubdistrictId > 0 && items.length > 0
				? `${destinationSubdistrictId}::${itemsSignature}`
				: "";

		const triggerQuoteFetch = (force = false) => {
			if (!fetchSignature) {
				lastFetchKeyRef.current = "";
				onQuoteLoaded(null);
				onRateSelect(null);
				return;
			}
			if (!force && lastFetchKeyRef.current === fetchSignature) {
				return;
			}
			lastFetchKeyRef.current = fetchSignature;

			quoteMutation.mutate(
				{
					destinationSubdistrictId,
					items: [...items],
				},
				{
					onSuccess: (response) => {
						onQuoteLoaded(response);
						const currentCode = form.state.values.courierCode;
						const currentService = form.state.values.courierService;
						const matched = response.rates.find(
							(rate) =>
								rateIdentity(rate.courierCode, rate.service) ===
								rateIdentity(currentCode, currentService),
						);

						if (matched) {
							onRateSelect(matched);
						} else if (response.rates.length > 0) {
							// Auto-select lowest cost rate for smooth single-pass UX
							const cheapest = response.rates[0];
							form.setFieldValue("courierCode", cheapest.courierCode);
							form.setFieldValue("courierService", cheapest.service);
							onRateSelect(cheapest);
						} else {
							form.setFieldValue("courierCode", "");
							form.setFieldValue("courierService", "");
							onRateSelect(null);
						}
					},
					onError: () => {
						onQuoteLoaded(null);
						onRateSelect(null);
					},
				},
			);
		};

		// Fetch live shipping quotes whenever destination or cart items change
		// biome-ignore lint/correctness/useExhaustiveDependencies: keyed intentionally by fetchSignature to avoid refetch loops
		useEffect(() => {
			triggerQuoteFetch(false);
		}, [fetchSignature]);

		const quoteData = fetchSignature ? quoteMutation.data : undefined;
		const rates = quoteData?.rates ?? [];
		const weightSummary = quoteData?.weightSummary ?? null;

		return (
			<section
				aria-labelledby="checkout-shipping-heading"
				className="border border-border bg-card p-5 sm:p-6 space-y-5"
			>
				<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-border pb-4">
					<div className="space-y-1">
						<h2
							id="checkout-shipping-heading"
							className="font-display text-base font-medium tracking-tight text-foreground"
						>
							Metode Pengiriman
						</h2>
						<p className="text-xs text-muted-foreground">
							Tarif resmi RajaOngkir V2 dengan kalkulasi berat aktual &amp;
							volumetrik paket fashion.
						</p>
					</div>

					{fetchSignature && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={quoteMutation.isPending}
							onClick={() => triggerQuoteFetch(true)}
							className="rounded-none text-xs uppercase tracking-wider shrink-0"
						>
							<RefreshCw
								className={cn(
									"h-3.5 w-3.5 stroke-[1.5]",
									quoteMutation.isPending && "animate-spin",
								)}
							/>
							<span>Perbarui Tarif</span>
						</Button>
					)}
				</div>

				{!fetchSignature ? (
					<div className="flex items-start gap-3 border border-dashed border-border bg-secondary/20 px-4 py-5 text-xs text-muted-foreground">
						<Truck className="mt-0.5 h-4 w-4 shrink-0 stroke-[1.5]" />
						<span>
							Pilih atau lengkapi kelurahan tujuan pengiriman terlebih dahulu
							untuk menampilkan opsi kurir dan estimasi biaya ongkir.
						</span>
					</div>
				) : quoteMutation.isPending ? (
					<div className="space-y-3" aria-busy="true">
						<div className="h-12 w-full animate-pulse border border-border bg-muted/40" />
						<div className="h-20 w-full animate-pulse border border-border bg-muted/40" />
						<div className="h-20 w-full animate-pulse border border-border bg-muted/40" />
					</div>
				) : quoteMutation.isError ? (
					<div
						role="alert"
						className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive"
					>
						<div className="flex items-start gap-2.5">
							<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
							<span>
								{quoteMutation.error instanceof Error
									? quoteMutation.error.message
									: "Gagal mengambil tarif ekspedisi dari RajaOngkir."}
							</span>
						</div>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => triggerQuoteFetch(true)}
							className="rounded-none text-xs shrink-0"
						>
							Coba Lagi
						</Button>
					</div>
				) : (
					<div className="space-y-4">
						{quoteData?.fallbackUsed && (
							<div
								role="status"
								data-testid="shipping-fallback-banner"
								className="flex items-start gap-2.5 border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200"
							>
								<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
								<div className="space-y-0.5">
									<p className="font-medium">
										Mode Tarif Cadangan Aktif (Layanan RajaOngkir Latensi
										Tinggi)
									</p>
									<p className="text-[11px] opacity-90">
										{quoteData.fallbackSource === "stale_cache"
											? "Menampilkan tarif resmi RajaOngkir terakhir dari cache agar proses checkout tetap berjalan lancar."
											: "Menampilkan estimasi tarif kurir standar berdasarkan berat tertagih paket Anda agar checkout tetap dapat dilanjutkan."}
									</p>
								</div>
							</div>
						)}

						{weightSummary && (
							<div className="grid gap-2 sm:grid-cols-3 border border-border bg-secondary/30 px-3.5 py-3 text-xs">
								<div className="flex items-center gap-2">
									<Box className="h-3.5 w-3.5 shrink-0 stroke-[1.5] text-muted-foreground" />
									<div>
										<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
											Berat Aktual (+Kemasan)
										</p>
										<p className="font-mono text-foreground tabular-nums">
											{formatWeightKg(weightSummary.actualWeightGrams)}
										</p>
									</div>
								</div>
								<div>
									<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
										Dimensi Paket
									</p>
									<p className="font-mono text-foreground tabular-nums">
										{weightSummary.parcelDimensionsCm.lengthCm} ×{" "}
										{weightSummary.parcelDimensionsCm.widthCm} ×{" "}
										{weightSummary.parcelDimensionsCm.heightCm} cm
									</p>
								</div>
								<div>
									<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
										Berat Tertagih (Volumetrik)
									</p>
									<p className="font-mono font-medium text-foreground tabular-nums">
										{formatWeightKg(weightSummary.chargeableWeightGrams)}
									</p>
								</div>
							</div>
						)}

						<form.Field name="courierCode">
							{(courierCodeField) => (
								<form.Field name="courierService">
									{(courierServiceField) => {
										const error =
											formatFieldErrors(courierCodeField.state.meta.errors) ||
											formatFieldErrors(courierServiceField.state.meta.errors);

										const selectedValue =
											courierCodeField.state.value &&
											courierServiceField.state.value
												? rateIdentity(
														courierCodeField.state.value,
														courierServiceField.state.value,
													)
												: "";

										return (
											<FormFieldShell
												label="Pilih Layanan Ekspedisi *"
												error={error}
												labelClassName="text-xs uppercase tracking-wider text-muted-foreground"
											>
												{rates.length === 0 ? (
													<div className="border border-border bg-secondary/20 px-4 py-4 text-xs text-muted-foreground">
														Belum ada layanan kurir domestik yang tersedia untuk
														rute tujuan ini.
													</div>
												) : (
													<RadioGroup
														value={selectedValue}
														onValueChange={(nextIdentity) => {
															const matched = rates.find(
																(rate) =>
																	rateIdentity(
																		rate.courierCode,
																		rate.service,
																	) === nextIdentity,
															);
															if (!matched) return;
															courierCodeField.handleChange(
																matched.courierCode,
															);
															courierServiceField.handleChange(matched.service);
															onRateSelect(matched);
														}}
														className="grid gap-2.5"
													>
														{rates.map((rate) => {
															const id = rateIdentity(
																rate.courierCode,
																rate.service,
															);
															const isSelected = selectedValue === id;
															const visual = getCourierVisual(
																rate.courierCode,
																rate.courierName,
															);

															return (
																<label
																	key={id}
																	htmlFor={`courier-rate-${id}`}
																	className={cn(
																		"flex cursor-pointer items-center justify-between gap-3 border p-3.5 transition-colors",
																		isSelected
																			? "border-foreground bg-secondary/40"
																			: "border-border bg-background hover:border-foreground/40",
																	)}
																>
																	<div className="flex items-start gap-3 min-w-0">
																		<RadioGroupItem
																			id={`courier-rate-${id}`}
																			value={id}
																			className="mt-1"
																		/>

																		<div
																			className={cn(
																				"inline-flex h-8 min-w-14 items-center justify-center border px-2 font-mono text-[11px] font-semibold tracking-wider shrink-0",
																				visual.accentClass,
																			)}
																		>
																			{visual.shortCode}
																		</div>

																		<div className="min-w-0 space-y-0.5">
																			<div className="flex flex-wrap items-center gap-2">
																				<span className="text-xs font-medium text-foreground">
																					{visual.displayName}
																				</span>
																				<Badge
																					variant="outline"
																					size="sm"
																					className="font-mono text-[10px]"
																				>
																					{rate.service}
																				</Badge>
																				{rate.isFallback && (
																					<Badge
																						variant="warning"
																						size="sm"
																						className="font-mono text-[9px] uppercase"
																					>
																						Cadangan
																					</Badge>
																				)}
																			</div>
																			<p className="text-[11px] text-muted-foreground line-clamp-1">
																				{rate.description || "Layanan reguler"}
																			</p>
																			<div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px] text-muted-foreground">
																				<span className="inline-flex items-center gap-1">
																					<Clock className="h-3 w-3 stroke-[1.5]" />
																					<span>
																						Estimasi {rate.etd || "2-4 hari"}
																					</span>
																				</span>
																				<span className="inline-flex items-center gap-1 font-mono">
																					<PackageCheck className="h-3 w-3 stroke-[1.5]" />
																					<span>
																						{formatWeightKg(
																							rate.chargeableWeightGrams,
																						)}
																					</span>
																				</span>
																			</div>
																		</div>
																	</div>

																	<span className="font-mono text-xs sm:text-sm font-medium tabular-nums text-foreground shrink-0">
																		{formatIdr(rate.costIdr)}
																	</span>
																</label>
															);
														})}
													</RadioGroup>
												)}
											</FormFieldShell>
										);
									}}
								</form.Field>
							)}
						</form.Field>
					</div>
				)}
			</section>
		);
	},
});
