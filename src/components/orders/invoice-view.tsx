import { Link } from "@tanstack/react-router";
import { Package } from "lucide-react";
import { OrderStatusBadge } from "@/components/orders/order-status-badge";
import { formatIdr } from "@/lib/format";
import { buildFashionImageUrl } from "@/lib/imagekit";
import type { CheckoutOrderResponse } from "@/shared/schemas/checkout";

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	dateStyle: "medium",
	timeStyle: "short",
});

function formatTimestamp(iso: string | null | undefined): string | null {
	if (!iso) return null;
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return null;
	return DATE_TIME_FORMATTER.format(parsed);
}

function formatPaymentStatusLabel(paymentStatus: string): string {
	switch (paymentStatus) {
		case "paid":
			return "Lunas";
		case "unpaid":
			return "Belum Dibayar";
		case "expired":
			return "Kedaluwarsa";
		case "failed":
			return "Gagal";
		case "partial_refunded":
			return "Refund Sebagian";
		case "refunded":
			return "Dana Dikembalikan";
		default:
			return paymentStatus.replace(/_/g, " ");
	}
}

function formatPaymentMethod(order: CheckoutOrderResponse): string {
	const payment = order.payment;
	if (!payment) return "—";
	const parts = [
		payment.paymentType?.replace(/_/g, " ").toUpperCase(),
		payment.acquiringBank?.toUpperCase(),
	].filter(Boolean);
	if (parts.length > 0) {
		return parts.join(" · ");
	}
	return "Midtrans Snap";
}

export interface InvoiceViewProps {
	order: CheckoutOrderResponse;
}

export function InvoiceView({ order }: InvoiceViewProps) {
	const address = order.shippingAddressSnapshot;
	const createdAtFormatted = formatTimestamp(order.createdAt) ?? "—";
	const paidTimestamp = formatTimestamp(
		order.paidAt ?? order.payment?.settledAt,
	);
	const shippedTimestamp = formatTimestamp(order.shipment.shippedAt);
	const deliveredTimestamp = formatTimestamp(order.shipment.deliveredAt);

	return (
		<article
			aria-label={`Faktur Elektronik ${order.orderNumber}`}
			className="invoice-sheet border border-border bg-card text-foreground print:border-neutral-300 print:bg-white print:text-black"
		>
			{/* Invoice Header */}
			<header className="flex flex-col gap-5 border-b border-border p-6 sm:flex-row sm:items-start sm:justify-between sm:p-8 print:border-neutral-300 print:p-6">
				<div className="space-y-2">
					<p className="font-display text-xl font-semibold tracking-[0.26em] uppercase text-foreground print:text-black">
						NOCTURA
					</p>
					<div className="space-y-0.5">
						<h1 className="font-display text-lg font-semibold tracking-tight text-foreground print:text-black">
							Faktur Penjualan Elektronik
						</h1>
						<p className="text-xs text-muted-foreground print:text-neutral-600">
							Dokumen bukti transaksi resmi · Noctura Atelier Indonesia
						</p>
					</div>
				</div>

				<div className="flex flex-col items-start gap-2.5 sm:items-end">
					<OrderStatusBadge
						orderStatus={order.orderStatus}
						className="print:border-neutral-400 print:bg-transparent print:text-black"
					/>
					<div className="space-y-1 text-left sm:text-right text-xs">
						<p className="text-[11px] uppercase tracking-wider text-muted-foreground print:text-neutral-600">
							Nomor Pesanan / Invoice
						</p>
						<p className="font-mono text-sm font-semibold tracking-wide text-foreground print:text-black">
							{order.orderNumber}
						</p>
					</div>
				</div>
			</header>

			{/* Key Timestamps & Payment Metadata */}
			<section className="grid gap-4 border-b border-border bg-muted/20 px-6 py-4 sm:grid-cols-4 sm:px-8 text-xs print:grid-cols-4 print:border-neutral-300 print:bg-neutral-50 print:px-6">
				<div className="space-y-1">
					<p className="text-[10px] uppercase tracking-wider text-muted-foreground print:text-neutral-600">
						Tanggal Pemesanan
					</p>
					<p className="font-medium text-foreground print:text-black">
						{createdAtFormatted}
					</p>
				</div>

				<div className="space-y-1">
					<p className="text-[10px] uppercase tracking-wider text-muted-foreground print:text-neutral-600">
						Waktu Pembayaran
					</p>
					<p className="font-medium text-foreground print:text-black">
						{paidTimestamp ?? "Belum dibayar"}
					</p>
				</div>

				<div className="space-y-1">
					<p className="text-[10px] uppercase tracking-wider text-muted-foreground print:text-neutral-600">
						Status Pembayaran
					</p>
					<p className="font-medium text-foreground print:text-black">
						{formatPaymentStatusLabel(order.paymentStatus)}
					</p>
				</div>

				<div className="space-y-1">
					<p className="text-[10px] uppercase tracking-wider text-muted-foreground print:text-neutral-600">
						Metode / Ref. Midtrans
					</p>
					<p className="font-medium text-foreground print:text-black">
						{formatPaymentMethod(order)}
					</p>
					{order.payment?.midtransOrderId && (
						<p className="font-mono text-[11px] text-muted-foreground print:text-neutral-600 truncate">
							{order.payment.midtransOrderId}
						</p>
					)}
				</div>
			</section>

			{/* Shipping Address & Logistics Snapshot */}
			<section className="grid gap-6 border-b border-border p-6 sm:grid-cols-2 sm:p-8 print:grid-cols-2 print:border-neutral-300 print:p-6">
				<div className="space-y-2.5 text-xs">
					<h2 className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground print:text-neutral-600">
						Alamat Pengiriman (Snapshot)
					</h2>
					<div className="space-y-1">
						<p className="font-medium text-sm text-foreground print:text-black">
							{address.recipientName}
						</p>
						<p className="font-mono text-muted-foreground print:text-neutral-700">
							{address.recipientPhone}
						</p>
						<p className="leading-relaxed text-foreground/90 print:text-black">
							{address.addressLine}
						</p>
						<p className="text-muted-foreground print:text-neutral-700">
							{address.subdistrictName}, {address.districtName},{" "}
							{address.cityName}, {address.provinceName}{" "}
							<span className="font-mono">{address.postalCode}</span>
						</p>
						<p className="text-[11px] text-muted-foreground print:text-neutral-600">
							Email: {order.customerEmailSnapshot}
						</p>
					</div>
				</div>

				<div className="space-y-2.5 text-xs">
					<h2 className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground print:text-neutral-600">
						Ekspedisi &amp; Nomor Resi (AWB)
					</h2>
					<div className="space-y-2 border border-border bg-muted/15 p-3.5 print:border-neutral-300 print:bg-transparent">
						<div className="flex items-center justify-between gap-2">
							<span className="text-muted-foreground print:text-neutral-600">
								Kurir &amp; Layanan
							</span>
							<span className="font-medium text-foreground print:text-black">
								{order.shipment.courierCode.toUpperCase()} ·{" "}
								{order.shipment.courierService}
							</span>
						</div>
						<div className="flex items-center justify-between gap-2">
							<span className="text-muted-foreground print:text-neutral-600">
								Estimasi &amp; Berat
							</span>
							<span className="font-mono text-foreground print:text-black">
								{order.shipment.etd || "2-4 hari"} ·{" "}
								{(order.shipment.chargeableWeightGrams / 1000).toFixed(2)} kg
							</span>
						</div>
						<div className="flex items-center justify-between gap-2 border-t border-border pt-2 print:border-neutral-300">
							<span className="text-muted-foreground print:text-neutral-600">
								Nomor Resi AWB
							</span>
							<span className="font-mono font-semibold text-foreground print:text-black">
								{order.shipment.awbNumber ?? "Belum diterbitkan"}
							</span>
						</div>
						{shippedTimestamp && (
							<div className="flex items-center justify-between gap-2">
								<span className="text-muted-foreground print:text-neutral-600">
									Dikirim Pada
								</span>
								<span className="text-foreground print:text-black">
									{shippedTimestamp}
								</span>
							</div>
						)}
						{deliveredTimestamp && (
							<div className="flex items-center justify-between gap-2">
								<span className="text-muted-foreground print:text-neutral-600">
									Diterima Pada
								</span>
								<span className="text-foreground print:text-black">
									{deliveredTimestamp}
								</span>
							</div>
						)}
					</div>
				</div>
			</section>

			{/* Line Items Table */}
			<section className="p-6 sm:p-8 print:p-6">
				<h2 className="mb-4 text-[11px] font-medium uppercase tracking-wider text-muted-foreground print:text-neutral-600">
					Rincian Item Pakaian
				</h2>

				<div className="overflow-x-auto">
					<table className="w-full border-collapse text-xs">
						<thead>
							<tr className="border-b border-border text-left text-[10px] uppercase tracking-wider text-muted-foreground print:border-neutral-300 print:text-neutral-600">
								<th scope="col" className="pb-3 pr-4 font-medium">
									Produk
								</th>
								<th scope="col" className="pb-3 px-3 font-medium">
									Varian
								</th>
								<th scope="col" className="pb-3 px-3 text-right font-medium">
									Harga Satuan
								</th>
								<th scope="col" className="pb-3 px-3 text-right font-medium">
									Qty
								</th>
								<th scope="col" className="pb-3 pl-3 text-right font-medium">
									Subtotal
								</th>
							</tr>
						</thead>
						<tbody className="divide-y divide-border print:divide-neutral-200">
							{order.items.map((item) => {
								const thumbUrl = item.imageUrl
									? buildFashionImageUrl(item.imageUrl, { width: 160 })
									: "";

								return (
									<tr key={item.id} className="break-inside-avoid">
										<td className="py-3.5 pr-4 align-top">
											<div className="flex items-start gap-3">
												<div className="h-16 w-12 shrink-0 overflow-hidden border border-border bg-secondary print:border-neutral-300 print:bg-neutral-100">
													{thumbUrl ? (
														<img
															src={thumbUrl}
															alt={item.productNameSnapshot}
															className="h-full w-full object-cover"
														/>
													) : (
														<div className="flex h-full w-full items-center justify-center text-muted-foreground">
															<Package className="h-4 w-4 stroke-[1.5]" />
														</div>
													)}
												</div>
												<div className="space-y-1 min-w-0">
													{item.productSlug ? (
														<Link
															to="/products/$slug"
															params={{ slug: item.productSlug }}
															className="font-medium text-foreground hover:underline print:no-underline print:text-black"
														>
															{item.productNameSnapshot}
														</Link>
													) : (
														<p className="font-medium text-foreground print:text-black">
															{item.productNameSnapshot}
														</p>
													)}
													<p className="font-mono text-[11px] text-muted-foreground print:text-neutral-600">
														SKU: {item.skuSnapshot}
													</p>
												</div>
											</div>
										</td>
										<td className="py-3.5 px-3 align-top whitespace-nowrap text-muted-foreground print:text-neutral-700">
											<span>{item.colorSnapshot}</span>
											<span className="mx-1.5">·</span>
											<span className="font-mono text-foreground print:text-black">
												Size {item.sizeSnapshot}
											</span>
										</td>
										<td className="py-3.5 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap text-foreground print:text-black">
											{formatIdr(item.unitPriceIdr)}
										</td>
										<td className="py-3.5 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap text-foreground print:text-black">
											{item.quantity}
										</td>
										<td className="py-3.5 pl-3 align-top text-right font-mono font-medium tabular-nums whitespace-nowrap text-foreground print:text-black">
											{formatIdr(item.subtotalIdr)}
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>

				{/* Financial Breakdown & Notes */}
				<div className="mt-6 grid gap-6 border-t border-border pt-6 sm:grid-cols-2 print:grid-cols-2 print:border-neutral-300">
					<div className="space-y-3 text-xs">
						{order.customerNotes && (
							<div className="space-y-1">
								<p className="text-[11px] uppercase tracking-wider text-muted-foreground print:text-neutral-600">
									Catatan Pembeli
								</p>
								<p className="text-foreground print:text-black">
									{order.customerNotes}
								</p>
							</div>
						)}
						{order.cancelReason && (
							<div className="space-y-1">
								<p className="text-[11px] uppercase tracking-wider text-destructive print:text-black">
									Alasan Pembatalan
								</p>
								<p className="text-foreground print:text-black">
									{order.cancelReason}
								</p>
							</div>
						)}
						{order.payment?.vaNumber && (
							<div className="space-y-1">
								<p className="text-[11px] uppercase tracking-wider text-muted-foreground print:text-neutral-600">
									Nomor Virtual Account
								</p>
								<p className="font-mono text-foreground print:text-black">
									{order.payment.vaNumber}
								</p>
							</div>
						)}
					</div>

					<div className="space-y-2.5 text-xs sm:ml-auto sm:w-full sm:max-w-xs">
						<div className="flex items-center justify-between text-muted-foreground print:text-neutral-700">
							<span>Subtotal Produk</span>
							<span className="font-mono tabular-nums text-foreground print:text-black">
								{formatIdr(order.subtotalIdr)}
							</span>
						</div>

						{order.discountIdr > 0 && (
							<div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400 print:text-black">
								<span>
									Diskon Voucher
									{order.voucherCodeSnapshot
										? ` (${order.voucherCodeSnapshot})`
										: ""}
								</span>
								<span className="font-mono tabular-nums">
									-{formatIdr(order.discountIdr)}
								</span>
							</div>
						)}

						<div className="flex items-center justify-between text-muted-foreground print:text-neutral-700">
							<span>Biaya Ongkos Kirim</span>
							<span className="font-mono tabular-nums text-foreground print:text-black">
								{formatIdr(order.shippingCostIdr)}
							</span>
						</div>

						<div className="flex items-center justify-between border-t border-border pt-3 font-display text-base font-semibold text-foreground print:border-neutral-400 print:text-black">
							<span>Grand Total</span>
							<span className="font-mono tabular-nums">
								{formatIdr(order.grandTotalIdr)}
							</span>
						</div>
					</div>
				</div>
			</section>

			{/* Invoice Footer */}
			<footer className="border-t border-border bg-muted/15 px-6 py-4 text-[11px] text-muted-foreground sm:px-8 print:border-neutral-300 print:bg-transparent print:px-6 print:text-neutral-600">
				<div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
					<span>
						Faktur elektronik ini diterbitkan secara otomatis oleh sistem
						NOCTURA dan sah tanpa tanda tangan basah.
					</span>
					<span className="font-mono">Ref: {order.orderNumber}</span>
				</div>
			</footer>
		</article>
	);
}
