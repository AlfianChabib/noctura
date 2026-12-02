import type { AdminOrderRow } from "@/lib/queries/admin-orders";
import { cn } from "@/lib/utils";

export type PackingSlipPrintFormat = "a4" | "thermal";

export interface PackingSlipPrintProps {
	order: AdminOrderRow;
	format?: PackingSlipPrintFormat;
	className?: string;
}

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	dateStyle: "medium",
	timeStyle: "short",
});

function formatDate(iso: string | null | undefined): string {
	if (!iso) return "—";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "—";
	return DATE_TIME_FORMATTER.format(parsed);
}

/**
 * Gift-friendly shipping label & warehouse packing slip.
 * Intentionally excludes all product prices and payment totals.
 */
export function PackingSlipPrint({
	order,
	format = "a4",
	className,
}: PackingSlipPrintProps) {
	const address = order.shippingAddressSnapshot;
	const isThermal = format === "thermal";
	const paidOrCreatedAt = formatDate(order.paidAt ?? order.createdAt);

	return (
		<article
			aria-label={`Slip Pengepakan ${order.orderNumber}`}
			data-format={format}
			className={cn(
				"packing-slip-sheet border border-border bg-white text-black mx-auto print:border-black print:shadow-none",
				isThermal
					? "w-full max-w-[380px] p-4 text-[11px] print:w-[92mm] print:max-w-[92mm] print:p-2 print:text-[10px]"
					: "w-full p-6 sm:p-8 text-xs print:p-4",
				className,
			)}
		>
			{isThermal && (
				<style>{`@media print { @page { size: 100mm 150mm; margin: 4mm; } }`}</style>
			)}

			{/* Brand & Document Header */}
			<header
				className={cn(
					"flex items-start justify-between gap-3 border-b border-black pb-3",
					isThermal ? "flex-col" : "flex-col sm:flex-row",
				)}
			>
				<div>
					<p
						className={cn(
							"font-display font-bold tracking-[0.24em] uppercase text-black",
							isThermal ? "text-base" : "text-lg",
						)}
					>
						NOCTURA ATELIER
					</p>
					<p className="text-[10px] uppercase tracking-[0.14em] text-neutral-700 mt-0.5">
						Shipping Label &amp; Packing Slip · Gift Friendly
					</p>
				</div>

				<div className={cn(isThermal ? "w-full" : "text-left sm:text-right")}>
					<p className="text-[10px] uppercase tracking-wider text-neutral-600">
						Nomor Pesanan
					</p>
					<p
						className={cn(
							"font-mono font-bold tracking-wider text-black",
							isThermal ? "text-sm" : "text-base",
						)}
					>
						{order.orderNumber}
					</p>
					<p className="text-[10px] text-neutral-600 mt-0.5">
						Tanggal: {paidOrCreatedAt}
					</p>
				</div>
			</header>

			{/* Courier & Weight Strip */}
			<section className="grid grid-cols-2 gap-3 border-b border-neutral-300 py-3">
				<div>
					<p className="text-[10px] uppercase tracking-wider text-neutral-600">
						Kurir &amp; Layanan
					</p>
					<p className="font-mono font-bold text-black mt-0.5">
						{order.shipment.courierCode.toUpperCase()} ·{" "}
						{order.shipment.courierService}
					</p>
					<p className="text-[10px] text-neutral-700 mt-0.5">
						Estimasi: {order.shipment.etd || "Reguler"} · Berat:{" "}
						<span className="font-mono">
							{(order.shipment.chargeableWeightGrams / 1000).toFixed(2)} kg
						</span>
					</p>
				</div>

				<div className="text-right">
					<p className="text-[10px] uppercase tracking-wider text-neutral-600">
						Nomor Resi (AWB)
					</p>
					<p className="font-mono font-bold text-black mt-0.5 break-all">
						{order.shipment.awbNumber ?? "Menunggu Input Resi"}
					</p>
					<p className="text-[10px] font-mono text-neutral-700 mt-0.5">
						Total: {order.totalUnits} pcs ({order.items.length} SKU)
					</p>
				</div>
			</section>

			{/* Origin & Destination Addresses */}
			<section
				className={cn(
					"grid gap-4 border-b border-black py-3",
					isThermal ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2",
				)}
			>
				<div className="space-y-1">
					<p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-600">
						Kepada (Penerima)
					</p>
					<p className="font-semibold text-sm text-black">
						{address.recipientName}
					</p>
					<p className="font-mono text-neutral-800">{address.recipientPhone}</p>
					<p className="leading-snug text-neutral-900">{address.addressLine}</p>
					<p className="text-neutral-700">
						{address.subdistrictName}, {address.districtName},{" "}
						{address.cityName}, {address.provinceName}{" "}
						<span className="font-mono font-semibold">
							{address.postalCode}
						</span>
					</p>
				</div>

				<div className="space-y-1">
					<p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-600">
						Pengirim
					</p>
					<p className="font-semibold text-black">Noctura Atelier Warehouse</p>
					<p className="text-neutral-700">
						Fulfillment Center Indonesia · Origin ID #
						<span className="font-mono">
							{order.shipment.originSubdistrictId}
						</span>
					</p>
					{order.customerNotes && (
						<div className="mt-2 border border-neutral-300 bg-neutral-50 p-2">
							<p className="text-[10px] uppercase tracking-wider text-neutral-600">
								Catatan Pembeli
							</p>
							<p className="text-black mt-0.5">{order.customerNotes}</p>
						</div>
					)}
				</div>
			</section>

			{/* Gift-Friendly Packing Items Table (No Prices) */}
			<section className="py-3">
				<p className="text-[10px] font-semibold uppercase tracking-wider text-neutral-600 mb-2">
					Daftar SKU Pengepakan (Tanpa Nominal Harga)
				</p>
				<table className="w-full border-collapse">
					<thead>
						<tr className="border-b border-black text-left text-[10px] uppercase tracking-wider text-neutral-700">
							<th scope="col" className="py-1.5 pr-2 font-semibold">
								SKU
							</th>
							<th scope="col" className="py-1.5 px-2 font-semibold">
								Produk &amp; Varian
							</th>
							<th scope="col" className="py-1.5 px-2 text-right font-semibold">
								Qty
							</th>
							<th
								scope="col"
								className="py-1.5 pl-2 text-center font-semibold w-10"
							>
								Cek
							</th>
						</tr>
					</thead>
					<tbody className="divide-y divide-neutral-300">
						{order.items.map((item) => (
							<tr key={item.id} className="break-inside-avoid">
								<td className="py-2 pr-2 align-top font-mono font-medium text-black whitespace-nowrap">
									{item.skuSnapshot}
								</td>
								<td className="py-2 px-2 align-top text-black">
									<p className="font-medium leading-snug">
										{item.productNameSnapshot}
									</p>
									<p className="text-[10px] text-neutral-700">
										{item.colorSnapshot} · Size{" "}
										<span className="font-mono font-semibold text-black">
											{item.sizeSnapshot}
										</span>
									</p>
								</td>
								<td className="py-2 px-2 align-top text-right font-mono font-bold tabular-nums text-black whitespace-nowrap">
									{item.quantity}
								</td>
								<td className="py-2 pl-2 align-top text-center">
									<span
										aria-hidden="true"
										className="inline-block h-3.5 w-3.5 border border-black"
									/>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</section>

			{/* Footer */}
			<footer className="border-t border-neutral-300 pt-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-[10px] text-neutral-600">
				<span>
					Slip pengepakan ini bersifat gift-friendly dan tidak mencantumkan
					nominal harga.
				</span>
				<span className="font-mono">REF: {order.orderNumber}</span>
			</footer>
		</article>
	);
}
