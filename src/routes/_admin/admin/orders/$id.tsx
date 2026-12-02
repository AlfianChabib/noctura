import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouteContext } from "@tanstack/react-router";
import {
	AlertCircle,
	ArrowLeft,
	CheckCircle2,
	Eye,
	Loader2,
	Package,
	Printer,
	Scale,
	Truck,
} from "lucide-react";
import { useState } from "react";
import { InputAwbDialog } from "@/components/admin/input-awb-dialog";
import {
	PackingSlipPrint,
	type PackingSlipPrintFormat,
} from "@/components/admin/packing-slip-print";
import { OrderStatusBadge } from "@/components/orders/order-status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { formatIdr } from "@/lib/format";
import { buildFashionImageUrl } from "@/lib/imagekit";
import {
	adminOrderDetailQueryOptions,
	useStartOrderPackingMutation,
} from "@/lib/queries/admin-orders";
import { cn } from "@/lib/utils";
import { toastActions } from "@/store/toast.store";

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

export const Route = createFileRoute("/_admin/admin/orders/$id")({
	loader: async ({ context, params }) => {
		await context.queryClient.ensureQueryData(
			adminOrderDetailQueryOptions(params.id),
		);
	},
	component: AdminOrderFulfillmentDetailPage,
});

function AdminOrderFulfillmentDetailPage() {
	const { id } = Route.useParams();
	const { role } = useRouteContext({ from: "/_admin" });
	const canFulfillOrders = role === "admin" || role === "warehouse_staff";

	const orderQuery = useQuery(adminOrderDetailQueryOptions(id));
	const startPackingMutation = useStartOrderPackingMutation();

	const [pickedItemIds, setPickedItemIds] = useState<Record<string, boolean>>(
		{},
	);
	const [printFormat, setPrintFormat] = useState<PackingSlipPrintFormat>("a4");
	const [showPrintPreview, setShowPrintPreview] = useState(false);
	const [isAwbDialogOpen, setIsAwbDialogOpen] = useState(false);

	if (orderQuery.isLoading) {
		return (
			<div className="border border-border bg-card p-12 text-center space-y-3">
				<Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
				<p className="text-xs uppercase tracking-widest text-muted-foreground">
					Memuat rincian pesanan &amp; daftar pengambilan...
				</p>
			</div>
		);
	}

	if (orderQuery.isError || !orderQuery.data?.order) {
		return (
			<div className="mx-auto max-w-lg border border-border bg-card p-8 text-center space-y-4">
				<AlertCircle className="mx-auto h-6 w-6 text-destructive" />
				<h1 className="font-display text-lg font-semibold text-foreground">
					Pesanan Tidak Ditemukan
				</h1>
				<p className="text-xs text-muted-foreground">
					{orderQuery.error instanceof Error
						? orderQuery.error.message
						: "Data pesanan tidak tersedia."}
				</p>
				<Button asChild variant="outline" size="sm">
					<Link to="/admin/orders">Kembali ke Daftar Pesanan</Link>
				</Button>
			</div>
		);
	}

	const order = orderQuery.data.order;
	const address = order.shippingAddressSnapshot;
	const canStartPacking = canFulfillOrders && order.orderStatus === "paid";
	const canInputAwb =
		canFulfillOrders &&
		order.paymentStatus === "paid" &&
		(order.orderStatus === "paid" || order.orderStatus === "packing");
	const pickedCount = order.items.filter(
		(item) => pickedItemIds[item.id],
	).length;
	const allItemsPicked =
		order.items.length > 0 && pickedCount === order.items.length;

	const handleStartPacking = async () => {
		try {
			await startPackingMutation.mutateAsync(order.id);
			toastActions.success(
				`Pesanan ${order.orderNumber} Sedang Dikemas`,
				"Status diubah menjadi packing. Cetak slip pengepakan lalu masukkan resi AWB.",
			);
		} catch (err) {
			toastActions.error(
				"Gagal Memulai Pengemasan",
				err instanceof Error ? err.message : "Terjadi kesalahan.",
			);
		}
	};

	const handleTogglePickedItem = (itemId: string, checked: boolean) => {
		setPickedItemIds((prev) => ({ ...prev, [itemId]: checked }));
	};

	const handleMarkAllPicked = () => {
		const nextState: Record<string, boolean> = {};
		const targetValue = !allItemsPicked;
		for (const item of order.items) {
			nextState[item.id] = targetValue;
		}
		setPickedItemIds(nextState);
	};

	const handlePrintPackingSlip = () => {
		window.print();
	};

	return (
		<div className="space-y-6 print:space-y-0">
			{/* Top Action Bar (Hidden in Print) */}
			<div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between print:hidden">
				<div className="space-y-2">
					<Button
						asChild
						variant="ghost"
						size="sm"
						className="px-2 text-xs uppercase tracking-wider -ml-2"
					>
						<Link to="/admin/orders">
							<ArrowLeft className="h-3.5 w-3.5" />
							Kembali ke Daftar Pesanan
						</Link>
					</Button>
					<div className="flex flex-wrap items-center gap-3">
						<h1 className="font-display text-2xl font-semibold tracking-tight">
							{order.orderNumber}
						</h1>
						<OrderStatusBadge orderStatus={order.orderStatus} />
					</div>
					<p className="text-xs text-muted-foreground">
						Pembeli:{" "}
						<strong className="text-foreground">{order.customerName}</strong> (
						{order.customerEmailSnapshot}) · Dibayar:{" "}
						<span className="font-mono">
							{formatTimestamp(order.paidAt) ?? "Belum dibayar"}
						</span>
					</p>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					{canStartPacking && (
						<Button
							type="button"
							size="sm"
							disabled={startPackingMutation.isPending}
							onClick={() => void handleStartPacking()}
						>
							{startPackingMutation.isPending ? (
								<Loader2 className="h-3.5 w-3.5 animate-spin" />
							) : (
								<Package className="h-3.5 w-3.5" />
							)}
							Mulai Mengemas
						</Button>
					)}

					{canInputAwb && (
						<Button
							type="button"
							variant={order.orderStatus === "packing" ? "default" : "outline"}
							size="sm"
							onClick={() => setIsAwbDialogOpen(true)}
						>
							<Truck className="h-3.5 w-3.5" />
							Input Resi AWB &amp; Kirim
						</Button>
					)}

					<div className="flex items-center gap-1.5 border border-border bg-card px-2 h-9">
						<span className="text-[11px] uppercase tracking-wider text-muted-foreground">
							Format:
						</span>
						<Select
							value={printFormat}
							onValueChange={(value) =>
								setPrintFormat(value as PackingSlipPrintFormat)
							}
						>
							<SelectTrigger
								aria-label="Format cetak slip pengepakan"
								className="h-7 w-32 border-0 bg-transparent px-1 text-xs font-mono focus:ring-0"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="a4">A4 Standar</SelectItem>
								<SelectItem value="thermal">Thermal 100×150mm</SelectItem>
							</SelectContent>
						</Select>
					</div>

					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => setShowPrintPreview((prev) => !prev)}
					>
						<Eye className="h-3.5 w-3.5" />
						{showPrintPreview ? "Tutup Preview" : "Preview Slip"}
					</Button>

					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={handlePrintPackingSlip}
					>
						<Printer className="h-3.5 w-3.5" />
						Cetak Label Pengiriman / Slip Pengepakan
					</Button>
				</div>
			</div>

			{!canFulfillOrders && (
				<div className="border border-border bg-secondary/30 px-4 py-2.5 text-xs text-muted-foreground print:hidden">
					Mode hanya-baca untuk role{" "}
					<span className="font-mono text-foreground">{role}</span>. Tombol aksi
					pengemasan dan pengiriman hanya tersedia bagi{" "}
					<span className="font-mono">warehouse_staff</span> dan{" "}
					<span className="font-mono">admin</span>.
				</div>
			)}

			{/* Main Fulfillment Grid (Hidden in Print) */}
			<div className="grid gap-6 lg:grid-cols-3 print:hidden">
				{/* Left 2 Columns: Warehouse Picking List */}
				<section className="lg:col-span-2 border border-border bg-card">
					<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-border px-5 py-4">
						<div>
							<h2 className="text-sm font-semibold uppercase tracking-wider">
								Daftar Pengambilan Rak (Picking List)
							</h2>
							<p className="text-xs text-muted-foreground mt-0.5">
								Cocokkan SKU, warna, ukuran, dan kuantitas fisik sebelum
								mengemas paket.
							</p>
						</div>

						<div className="flex items-center gap-3 shrink-0">
							<span className="font-mono tabular-nums text-xs text-muted-foreground">
								{pickedCount}/{order.items.length} SKU diambil
							</span>
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={handleMarkAllPicked}
								className="h-8 text-xs"
							>
								<CheckCircle2 className="h-3.5 w-3.5" />
								{allItemsPicked ? "Reset Ceklist" : "Tandai Semua"}
							</Button>
						</div>
					</div>

					<div className="overflow-x-auto">
						<table className="w-full border-collapse text-left text-xs">
							<thead>
								<tr className="border-b border-border bg-muted/30 text-[11px] uppercase tracking-wider text-muted-foreground">
									<th scope="col" className="px-4 py-3 w-10">
										<span className="sr-only">Ceklist Ambil</span>
									</th>
									<th scope="col" className="px-4 py-3 font-medium">
										Produk &amp; SKU
									</th>
									<th scope="col" className="px-4 py-3 font-medium">
										Warna &amp; Ukuran
									</th>
									<th scope="col" className="px-4 py-3 font-medium">
										Berat / Dimensi
									</th>
									<th scope="col" className="px-4 py-3 text-right font-medium">
										Qty Ambil
									</th>
								</tr>
							</thead>
							<tbody className="divide-y divide-border">
								{order.items.map((item) => {
									const isPicked = Boolean(pickedItemIds[item.id]);
									const thumbUrl = item.imageUrl
										? buildFashionImageUrl(item.imageUrl, { width: 120 })
										: "";

									return (
										<tr
											key={item.id}
											className={cn(
												"transition-colors",
												isPicked ? "bg-emerald-500/5" : "hover:bg-muted/20",
											)}
										>
											<td className="px-4 py-3.5 align-middle">
												<Checkbox
													aria-label={`Tandai ${item.skuSnapshot} sudah diambil`}
													checked={isPicked}
													onCheckedChange={(checked) =>
														handleTogglePickedItem(item.id, checked === true)
													}
												/>
											</td>
											<td className="px-4 py-3.5 align-middle">
												<div className="flex items-center gap-3">
													<div className="h-14 w-11 shrink-0 border border-border bg-secondary overflow-hidden">
														{thumbUrl ? (
															<img
																src={thumbUrl}
																alt={item.productNameSnapshot}
																className="h-full w-full object-cover"
															/>
														) : (
															<div className="flex h-full w-full items-center justify-center text-muted-foreground">
																<Package className="h-4 w-4" />
															</div>
														)}
													</div>
													<div className="space-y-1 min-w-0">
														<p
															className={cn(
																"font-medium text-foreground truncate",
																isPicked &&
																	"line-through text-muted-foreground",
															)}
														>
															{item.productNameSnapshot}
														</p>
														<p className="font-mono text-xs font-semibold text-foreground">
															SKU: {item.skuSnapshot}
														</p>
													</div>
												</div>
											</td>
											<td className="px-4 py-3.5 align-middle whitespace-nowrap">
												<div className="inline-flex items-center gap-2">
													{item.colorHex ? (
														<span
															className="inline-block h-3.5 w-3.5 border border-border shrink-0"
															style={{ backgroundColor: item.colorHex }}
															aria-hidden="true"
														/>
													) : null}
													<span>{item.colorSnapshot}</span>
													<span className="text-muted-foreground">·</span>
													<span className="font-mono font-semibold uppercase">
														{item.sizeSnapshot}
													</span>
												</div>
											</td>
											<td className="px-4 py-3.5 align-middle font-mono tabular-nums text-[11px] text-muted-foreground whitespace-nowrap">
												<p>{item.weightGramsSnapshot} g</p>
												<p>
													{item.dimensionsCmSnapshot.lengthCm}×
													{item.dimensionsCmSnapshot.widthCm}×
													{item.dimensionsCmSnapshot.heightCm} cm
												</p>
											</td>
											<td className="px-4 py-3.5 align-middle text-right whitespace-nowrap">
												<span className="inline-flex min-w-10 items-center justify-center border border-border bg-background px-2.5 py-1 font-mono tabular-nums text-sm font-bold text-foreground">
													{item.quantity}
												</span>
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				</section>

				{/* Right Column: Destination, Courier & Financial Context */}
				<aside className="space-y-4">
					<section className="border border-border bg-card p-5 space-y-3 text-xs">
						<h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
							Alamat Tujuan Pengiriman
						</h2>
						<div className="space-y-1">
							<p className="text-sm font-semibold text-foreground">
								{address.recipientName}
							</p>
							<p className="font-mono text-muted-foreground">
								{address.recipientPhone}
							</p>
							<p className="leading-relaxed text-foreground/90 pt-1">
								{address.addressLine}
							</p>
							<p className="text-muted-foreground">
								{address.subdistrictName}, {address.districtName},{" "}
								{address.cityName}, {address.provinceName}{" "}
								<span className="font-mono text-foreground">
									{address.postalCode}
								</span>
							</p>
						</div>
						{order.customerNotes && (
							<div className="border-t border-border pt-3 space-y-1">
								<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
									Catatan Pelanggan
								</p>
								<p className="text-foreground">{order.customerNotes}</p>
							</div>
						)}
					</section>

					<section className="border border-border bg-card p-5 space-y-3 text-xs">
						<div className="flex items-center justify-between">
							<h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
								Ekspedisi &amp; Berat Paket
							</h2>
							<Scale className="h-3.5 w-3.5 text-muted-foreground" />
						</div>
						<div className="space-y-2">
							<div className="flex items-center justify-between">
								<span className="text-muted-foreground">Kurir</span>
								<span className="font-medium text-foreground">
									{order.shipment.courierCode.toUpperCase()} ·{" "}
									{order.shipment.courierService}
								</span>
							</div>
							<div className="flex items-center justify-between">
								<span className="text-muted-foreground">Status Pengiriman</span>
								<span className="font-mono uppercase text-foreground">
									{order.shipment.shipmentStatus}
								</span>
							</div>
							<div className="flex items-center justify-between">
								<span className="text-muted-foreground">Nomor Resi AWB</span>
								<span className="font-mono font-semibold text-foreground">
									{order.shipment.awbNumber ?? "Belum diinput"}
								</span>
							</div>
							{order.shipment.shippedAt && (
								<div className="flex items-center justify-between">
									<span className="text-muted-foreground">Waktu Kirim</span>
									<span className="font-mono text-foreground">
										{formatTimestamp(order.shipment.shippedAt)}
									</span>
								</div>
							)}
							<div className="border-t border-border pt-2 flex items-center justify-between font-mono tabular-nums">
								<span className="text-muted-foreground">
									Aktual / Volumetrik
								</span>
								<span>
									{order.shipment.actualWeightGrams}g /{" "}
									{order.shipment.volumetricWeightGrams}g
								</span>
							</div>
							<div className="flex items-center justify-between font-mono tabular-nums font-semibold">
								<span className="text-muted-foreground">Berat Tagih</span>
								<span>
									{(order.shipment.chargeableWeightGrams / 1000).toFixed(2)} kg
								</span>
							</div>
						</div>
					</section>

					<section className="border border-border bg-card p-5 space-y-2.5 text-xs">
						<h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
							Ringkasan Pembayaran (Internal)
						</h2>
						<div className="flex items-center justify-between">
							<span className="text-muted-foreground">Subtotal</span>
							<span className="font-mono tabular-nums">
								{formatIdr(order.subtotalIdr)}
							</span>
						</div>
						{order.discountIdr > 0 && (
							<div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400">
								<span>Diskon Voucher</span>
								<span className="font-mono tabular-nums">
									-{formatIdr(order.discountIdr)}
								</span>
							</div>
						)}
						<div className="flex items-center justify-between">
							<span className="text-muted-foreground">Ongkos Kirim</span>
							<span className="font-mono tabular-nums">
								{formatIdr(order.shippingCostIdr)}
							</span>
						</div>
						<div className="border-t border-border pt-2 flex items-center justify-between font-semibold">
							<span>Total Bayar</span>
							<span className="font-mono tabular-nums">
								{formatIdr(order.grandTotalIdr)}
							</span>
						</div>
						{order.payment?.midtransOrderId && (
							<p className="font-mono text-[10px] text-muted-foreground pt-1">
								Midtrans Ref: {order.payment.midtransOrderId}
							</p>
						)}
					</section>
				</aside>
			</div>

			{/* Always-Mounted Print Surface (and Optional Screen Preview) */}
			<section
				aria-label="Preview Slip Pengepakan"
				className={cn(
					"space-y-3",
					showPrintPreview ? "block" : "hidden print:block",
				)}
			>
				<div className="flex items-center justify-between border-b border-border pb-2 print:hidden">
					<p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
						Preview Cetak (
						{printFormat === "thermal" ? "Thermal 100×150mm" : "A4 Standar"} ·
						Gift Friendly)
					</p>
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={handlePrintPackingSlip}
					>
						<Printer className="h-3.5 w-3.5" />
						Cetak Sekarang
					</Button>
				</div>
				<PackingSlipPrint order={order} format={printFormat} />
			</section>

			<InputAwbDialog
				open={isAwbDialogOpen}
				onOpenChange={setIsAwbDialogOpen}
				order={order}
			/>
		</div>
	);
}
