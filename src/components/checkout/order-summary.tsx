import { AlertTriangle, Lock, ShieldCheck } from "lucide-react";
import { withForm } from "@/components/form";
import { ConsentCheckboxes } from "@/components/privacy/consent-checkboxes";
import { Badge } from "@/components/ui/badge";
import { formatIdr } from "@/lib/format";
import { checkoutFormOpts } from "@/lib/forms/checkout";
import { buildFashionImageUrl } from "@/lib/imagekit";
import {
	type ConsentValuesState,
	createInitialConsentValues,
} from "@/lib/privacy/consents";
import { cn } from "@/lib/utils";
import type { UserCartItemDetail } from "@/shared/schemas/cart";
import type { InsufficientStockVariant } from "@/shared/schemas/checkout";
import type { ConsentType } from "@/shared/schemas/privacy";
import type {
	ShippingRateOption,
	ShippingWeightSummary,
} from "@/shared/schemas/shipping";
import type { VoucherValidateResponse } from "@/shared/schemas/voucher";

export const OrderSummary = withForm({
	...checkoutFormOpts,
	props: {
		items: [] as readonly UserCartItemDetail[],
		subtotalIdr: 0,
		selectedRate: null as ShippingRateOption | null,
		weightSummary: null as ShippingWeightSummary | null,
		appliedVoucher: null as VoucherValidateResponse | null,
		insufficientVariants: [] as readonly InsufficientStockVariant[],
		isPendingSubmit: false,
		consents: createInitialConsentValues() as ConsentValuesState,
		onConsentsChange: undefined as
			| ((next: ConsentValuesState) => void)
			| undefined,
		consentErrors: {} as Partial<Record<ConsentType, string>>,
	},
	render: function OrderSummaryRender({
		form,
		items,
		subtotalIdr,
		selectedRate,
		weightSummary,
		appliedVoucher,
		insufficientVariants,
		isPendingSubmit,
		consents,
		onConsentsChange,
		consentErrors,
	}) {
		const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
		const shippingCostIdr = selectedRate?.costIdr ?? 0;
		const discountIdr = appliedVoucher?.discountIdr ?? 0;
		const grandTotalIdr = Math.max(
			0,
			subtotalIdr - discountIdr + shippingCostIdr,
		);
		const chargeableWeightGrams =
			selectedRate?.chargeableWeightGrams ??
			weightSummary?.chargeableWeightGrams ??
			null;

		const conflictByVariantId = new Map(
			insufficientVariants.map((variant) => [variant.variantId, variant]),
		);

		return (
			<aside
				aria-labelledby="checkout-summary-heading"
				className="border border-border bg-card p-5 sm:p-6 space-y-5 lg:sticky lg:top-24"
			>
				<div className="flex items-center justify-between border-b border-border pb-4">
					<h2
						id="checkout-summary-heading"
						className="font-display text-base font-medium tracking-tight text-foreground"
					>
						Ringkasan Belanja
					</h2>
					<span className="font-mono text-xs text-muted-foreground tabular-nums">
						{totalQuantity} item
					</span>
				</div>

				{/* Itemized Cart List */}
				<ul className="divide-y divide-border max-h-80 overflow-y-auto pr-1">
					{items.map((item) => {
						const conflict = conflictByVariantId.get(item.variantId);
						const thumbUrl = item.imageUrl
							? buildFashionImageUrl(item.imageUrl, { width: 240 })
							: "";

						return (
							<li
								key={item.variantId}
								className={cn(
									"flex gap-3 py-3 first:pt-0 last:pb-0",
									conflict && "bg-destructive/5 px-2 -mx-2",
								)}
							>
								<div className="aspect-3/4 w-14 shrink-0 overflow-hidden bg-studio">
									{thumbUrl ? (
										<img
											src={thumbUrl}
											width={240}
											height={320}
											alt={item.productName}
											loading="lazy"
											decoding="async"
											referrerPolicy="no-referrer"
											className="h-full w-full object-cover object-top"
										/>
									) : (
										<div className="flex h-full w-full items-center justify-center border border-border font-mono text-[9px] uppercase text-muted-foreground">
											No Img
										</div>
									)}
								</div>

								<div className="flex flex-1 flex-col justify-between min-w-0">
									<div className="space-y-0.5">
										<p className="text-xs font-medium text-foreground leading-snug truncate">
											{item.productName}
										</p>
										<p className="text-[11px] text-muted-foreground">
											{item.colorName} · Size {item.sizeLabel}
										</p>
										<p className="font-mono text-[10px] text-muted-foreground">
											{item.sku} · Qty {item.quantity}
										</p>
									</div>

									{conflict ? (
										<p className="flex items-center gap-1 pt-1 text-[11px] text-destructive">
											<AlertTriangle className="h-3 w-3 shrink-0" />
											<span>
												{conflict.availableQuantity <= 0
													? "Stok habis"
													: `Tersisa ${conflict.availableQuantity} pcs`}
											</span>
										</p>
									) : (
										<div className="flex items-center justify-between pt-1 text-xs">
											<span className="text-[11px] text-muted-foreground tabular-nums">
												{formatIdr(item.priceIdr)} × {item.quantity}
											</span>
											<span className="font-mono font-medium tabular-nums text-foreground">
												{formatIdr(item.priceIdr * item.quantity)}
											</span>
										</div>
									)}
								</div>
							</li>
						);
					})}
				</ul>

				{/* Price Breakdown */}
				<div className="space-y-2.5 border-t border-border pt-4 text-xs">
					<div className="flex items-center justify-between text-muted-foreground">
						<span>Subtotal Produk</span>
						<span className="font-mono tabular-nums text-foreground">
							{formatIdr(subtotalIdr)}
						</span>
					</div>

					{chargeableWeightGrams !== null && (
						<div className="flex items-center justify-between text-muted-foreground">
							<span>Berat Tertagih</span>
							<span className="font-mono tabular-nums">
								{(chargeableWeightGrams / 1000).toFixed(2)} kg
							</span>
						</div>
					)}

					<div className="flex items-center justify-between text-muted-foreground">
						<span>
							Ongkos Kirim
							{selectedRate
								? ` (${selectedRate.courierCode.toUpperCase()} ${selectedRate.service})`
								: ""}
						</span>
						<span className="font-mono tabular-nums text-foreground">
							{selectedRate ? formatIdr(shippingCostIdr) : "Pilih kurir"}
						</span>
					</div>

					{appliedVoucher && (
						<div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400">
							<span className="flex items-center gap-1.5">
								<span>Diskon Voucher</span>
								<Badge
									variant="secondary"
									size="sm"
									className="font-mono text-[10px]"
								>
									{appliedVoucher.code}
								</Badge>
							</span>
							<span className="font-mono font-medium tabular-nums">
								-{formatIdr(discountIdr)}
							</span>
						</div>
					)}

					<div className="flex items-baseline justify-between border-t border-border pt-3">
						<span className="font-display text-sm font-semibold text-foreground">
							Total Pembayaran
						</span>
						<span className="font-mono text-base font-semibold tabular-nums text-foreground">
							{formatIdr(grandTotalIdr)}
						</span>
					</div>
				</div>

				{/* UU PDP Checkout Consent */}
				{onConsentsChange && (
					<ConsentCheckboxes
						mode="checkout"
						idPrefix="checkout-consents"
						values={consents}
						onChange={onConsentsChange}
						errors={consentErrors}
						disabled={isPendingSubmit}
					/>
				)}

				{/* Submit CTA */}
				<div className="space-y-3 pt-1">
					<form.AppForm>
						<form.Subscribe
							selector={(s) => ({
								isSubmitting: s.isSubmitting,
								errors: s.errors,
							})}
						>
							{({ isSubmitting, errors }) => (
								<div className="space-y-2">
									{errors.length > 0 && (
										<p role="alert" className="text-xs text-destructive">
											Periksa kembali alamat pengiriman atau metode kurir di
											atas.
										</p>
									)}
									<form.SubmitButton
										isPending={isPendingSubmit}
										disabled={items.length === 0 || !selectedRate}
										icon={<Lock className="h-3.5 w-3.5 stroke-[1.75]" />}
										className="h-12 w-full rounded-none text-xs uppercase tracking-[0.1em]"
									>
										{isSubmitting || isPendingSubmit
											? "Memproses Pesanan..."
											: "Bayar Sekarang"}
									</form.SubmitButton>
								</div>
							)}
						</form.Subscribe>
					</form.AppForm>

					<div className="flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
						<ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 stroke-[1.5]" />
						<span>
							Stok dikunci atomik selama 24 jam setelah tombol ditekan.
							Pembayaran diproses aman melalui popup Midtrans Snap (QRIS, VA,
							E-Wallet, Kartu, Gerai Ritel).
						</span>
					</div>
				</div>
			</aside>
		);
	},
});
