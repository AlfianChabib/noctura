import { createFileRoute, Link } from "@tanstack/react-router";
import {
	AlertCircle,
	ArrowLeft,
	CheckCircle2,
	Clock,
	Loader2,
	Package,
	RefreshCw,
	ShieldCheck,
	Truck,
} from "lucide-react";
import { useState } from "react";
import { RmaRefundBankForm } from "@/components/orders/rma-refund-bank-form";
import { RmaRequestForm } from "@/components/orders/rma-request-form";
import { RmaShipBackForm } from "@/components/orders/rma-ship-back-form";
import {
	getRmaReasonCodeLabel,
	getRmaRequestTypeLabel,
	RmaStatusBadge,
} from "@/components/orders/rma-status-badge";
import { Button } from "@/components/ui/button";
import { formatIdr } from "@/lib/format";
import { buildFashionImageUrl } from "@/lib/imagekit";
import {
	orderDetailQueryOptions,
	useOrderDetailQuery,
} from "@/lib/queries/orders";
import {
	orderReturnsQueryOptions,
	ReturnApiError,
	useOrderReturnsQuery,
	useSwitchRmaToRefundMutation,
} from "@/lib/queries/returns";

export const Route = createFileRoute("/_authenticated/orders/$id/return")({
	loader: async ({ context, params }) => {
		await Promise.all([
			context.queryClient.ensureQueryData(orderDetailQueryOptions(params.id)),
			context.queryClient.ensureQueryData(orderReturnsQueryOptions(params.id)),
		]);
	},
	component: OrderReturnPage,
});

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	dateStyle: "medium",
	timeStyle: "short",
});

function OrderReturnPage() {
	const { id } = Route.useParams();
	const orderQuery = useOrderDetailQuery(id);
	const returnsQuery = useOrderReturnsQuery(id);
	const switchToRefundMutation = useSwitchRmaToRefundMutation(id);
	const [switchError, setSwitchError] = useState<string | null>(null);
	const [recentlyCreatedRmaNumber, setRecentlyCreatedRmaNumber] = useState<
		string | null
	>(null);

	if (orderQuery.isLoading || returnsQuery.isLoading) {
		return (
			<div className="mx-auto max-w-4xl border border-border bg-card p-12 text-center space-y-3">
				<Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
				<p className="text-xs uppercase tracking-widest text-muted-foreground">
					Memuat informasi retur dan tukar ukuran...
				</p>
			</div>
		);
	}

	if (
		orderQuery.isError ||
		returnsQuery.isError ||
		!orderQuery.data?.order ||
		!returnsQuery.data
	) {
		const errMsg =
			(orderQuery.error instanceof Error ? orderQuery.error.message : null) ??
			(returnsQuery.error instanceof Error
				? returnsQuery.error.message
				: null) ??
			"Pesanan tidak ditemukan atau tidak dimiliki oleh akun Anda.";

		return (
			<div className="mx-auto max-w-lg border border-border bg-card p-8 text-center space-y-4">
				<AlertCircle className="mx-auto h-6 w-6 text-destructive" />
				<h1 className="font-display text-lg font-semibold text-foreground">
					Halaman Retur Tidak Tersedia
				</h1>
				<p className="text-xs text-muted-foreground">{errMsg}</p>
				<Button
					asChild
					variant="outline"
					size="sm"
					className="rounded-none text-xs uppercase tracking-wider"
				>
					<Link to="/orders">Kembali ke Daftar Pesanan</Link>
				</Button>
			</div>
		);
	}

	const order = orderQuery.data.order;
	const returnsContext = returnsQuery.data;
	const {
		returnWindow,
		returns: rmaList,
		replacementOptionsByOrderItemId,
	} = returnsContext;

	const handleSwitchToRefund = async (returnId: string) => {
		setSwitchError(null);
		try {
			await switchToRefundMutation.mutateAsync(returnId);
		} catch (err) {
			setSwitchError(
				err instanceof ReturnApiError
					? err.message
					: "Gagal mengalihkan pengajuan ke jalur refund.",
			);
		}
	};

	return (
		<div className="mx-auto max-w-4xl space-y-6">
			{/* Top Navigation */}
			<div className="flex flex-wrap items-center justify-between gap-3">
				<Button
					asChild
					variant="ghost"
					size="sm"
					className="rounded-none text-xs uppercase tracking-wider px-2"
				>
					<Link to="/orders/$id" params={{ id: order.id }}>
						<ArrowLeft className="h-3.5 w-3.5 stroke-[1.5]" />
						<span>Kembali ke Rincian Pesanan</span>
					</Link>
				</Button>

				<span className="font-mono text-xs text-muted-foreground">
					Pesanan:{" "}
					<strong className="text-foreground">{order.orderNumber}</strong>
				</span>
			</div>

			{/* Page Header & Policy Status */}
			<section className="border border-border bg-card p-6 space-y-4">
				<div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between border-b border-border pb-4">
					<div className="space-y-1">
						<p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
							Garansi Purna Jual H+7 Noctura
						</p>
						<h1 className="font-display text-2xl font-semibold tracking-tight text-foreground">
							Tukar Ukuran &amp; Pengajuan Retur (RMA)
						</h1>
						<p className="text-xs leading-relaxed text-muted-foreground">
							Ajukan penukaran ukuran atau pengembalian dana dalam 7 hari
							kalender setelah paket diterima. Stok ukuran pengganti diamankan
							otomatis setelah disetujui CS.
						</p>
					</div>

					<div className="shrink-0">
						{returnWindow.eligible ? (
							<div className="inline-flex items-center gap-2 border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
								<ShieldCheck className="h-3.5 w-3.5" />
								<span>Aktif ({returnWindow.remainingDays} hari tersisa)</span>
							</div>
						) : (
							<div className="inline-flex items-center gap-2 border border-border bg-muted px-3 py-1.5 text-xs font-medium text-muted-foreground">
								<Clock className="h-3.5 w-3.5" />
								<span>Di Luar Jendela H+7</span>
							</div>
						)}
					</div>
				</div>

				<div className="grid gap-3 text-xs sm:grid-cols-3">
					<div className="border border-border bg-muted/15 p-3 space-y-1">
						<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
							Status Pesanan
						</p>
						<p className="font-mono font-medium text-foreground uppercase">
							{order.orderStatus}
						</p>
					</div>
					<div className="border border-border bg-muted/15 p-3 space-y-1">
						<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
							Tanggal Diterima
						</p>
						<p className="font-mono text-foreground">
							{order.shipment.deliveredAt
								? DATE_TIME_FORMATTER.format(
										new Date(order.shipment.deliveredAt),
									)
								: "Belum tercatat"}
						</p>
					</div>
					<div className="border border-border bg-muted/15 p-3 space-y-1">
						<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
							Batas Akhir Retur H+7
						</p>
						<p className="font-mono text-foreground">
							{returnWindow.deadlineAt
								? DATE_TIME_FORMATTER.format(new Date(returnWindow.deadlineAt))
								: "—"}
						</p>
					</div>
				</div>
			</section>

			{recentlyCreatedRmaNumber && (
				<div
					role="status"
					className="flex items-start gap-2.5 border border-emerald-500/40 bg-emerald-500/5 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-400"
				>
					<CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
					<span>
						Pengajuan RMA{" "}
						<strong className="font-mono">{recentlyCreatedRmaNumber}</strong>{" "}
						berhasil dikirim dan menunggu review Customer Service.
					</span>
				</div>
			)}

			{switchError && (
				<div
					role="alert"
					className="flex items-start gap-2.5 border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive"
				>
					<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
					<span>{switchError}</span>
				</div>
			)}

			{/* Existing RMA Tickets List */}
			{rmaList.length > 0 && (
				<section className="space-y-4">
					<h2 className="font-display text-lg font-semibold text-foreground">
						Tiket Retur pada Pesanan Ini ({rmaList.length})
					</h2>

					{rmaList.map((rma) => {
						const replacementOutOfStock =
							rma.status === "requested" &&
							rma.requestType === "size_exchange" &&
							rma.replacementVariant !== null &&
							!rma.replacementVariant.inStock;

						return (
							<article
								key={rma.id}
								className="border border-border bg-card p-5 sm:p-6 space-y-4"
							>
								<div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-start sm:justify-between">
									<div className="space-y-1">
										<div className="flex flex-wrap items-center gap-2 text-xs">
											<span className="font-mono font-semibold text-foreground">
												{rma.rmaNumber}
											</span>
											<span className="text-muted-foreground">·</span>
											<span className="font-medium text-foreground">
												{getRmaRequestTypeLabel(rma.requestType)}
											</span>
										</div>
										<p className="text-[11px] text-muted-foreground">
											Diajukan pada{" "}
											{DATE_TIME_FORMATTER.format(new Date(rma.createdAt))} ·
											Alasan: {getRmaReasonCodeLabel(rma.reasonCode)}
										</p>
									</div>

									<RmaStatusBadge status={rma.status} showDescription />
								</div>

								<div className="grid gap-4 text-xs md:grid-cols-2">
									{rma.orderItem && (
										<div className="border border-border bg-muted/15 p-3.5 space-y-1">
											<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
												Item yang Diretur
											</p>
											<p className="font-medium text-foreground">
												{rma.orderItem.productNameSnapshot}
											</p>
											<p className="text-muted-foreground">
												{rma.orderItem.colorSnapshot} · Size{" "}
												{rma.orderItem.sizeSnapshot} ·{" "}
												<span className="font-mono">
													{rma.orderItem.skuSnapshot}
												</span>
											</p>
										</div>
									)}

									{rma.requestType === "size_exchange" &&
									rma.replacementVariant ? (
										<div className="border border-border bg-muted/15 p-3.5 space-y-1">
											<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
												Varian Pengganti Diminta
											</p>
											<p className="font-medium text-foreground">
												{rma.replacementVariant.colorName} · Size{" "}
												{rma.replacementVariant.sizeLabel}
											</p>
											<p className="font-mono text-[11px] text-muted-foreground">
												SKU {rma.replacementVariant.sku} ·{" "}
												{rma.status === "approved" ||
												rma.status === "item_shipped_back"
													? "Stok diamankan (soft-reserved)"
													: rma.replacementVariant.inStock
														? `Tersedia (${rma.replacementVariant.availableQuantity})`
														: "Stok kosong"}
											</p>
										</div>
									) : (
										<div className="border border-border bg-muted/15 p-3.5 space-y-1">
											<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
												Estimasi Refund
											</p>
											<p className="font-mono font-semibold text-foreground">
												{rma.refundAmountIdr !== null
													? formatIdr(rma.refundAmountIdr)
													: "Mengacu pada nilai item"}
											</p>
										</div>
									)}
								</div>

								{rma.reasonDetail && (
									<div className="text-xs space-y-1">
										<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
											Detail Pelanggan
										</p>
										<p className="text-foreground">{rma.reasonDetail}</p>
									</div>
								)}

								{rma.qcNotes && (
									<div className="border border-border bg-muted/20 p-3 text-xs space-y-1">
										<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
											Catatan CS / QC Gudang
										</p>
										<p className="text-foreground">{rma.qcNotes}</p>
									</div>
								)}

								{rma.evidenceUrls.length > 0 && (
									<div className="space-y-1.5">
										<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
											Foto Bukti Hangtag &amp; Barang
										</p>
										<div className="flex flex-wrap gap-2.5">
											{rma.evidenceUrls.map((url, index) => (
												<a
													key={`${rma.id}-${url}`}
													href={url}
													target="_blank"
													rel="noreferrer"
													className="block h-20 w-16 overflow-hidden border border-border bg-secondary hover:border-foreground transition-colors"
												>
													<img
														src={buildFashionImageUrl(url, { width: 160 })}
														alt={`Bukti retur ${rma.rmaNumber} #${index + 1}`}
														className="h-full w-full object-cover"
													/>
												</a>
											))}
										</div>
									</div>
								)}

								{replacementOutOfStock && (
									<div className="flex flex-col gap-3 border border-amber-500/40 bg-amber-500/5 p-4 text-xs text-amber-800 dark:text-amber-300">
										<p>
											Stok varian pengganti yang diminta saat ini habis. Anda
											dapat mengalihkan pengajuan ini ke jalur pengembalian dana
											(Refund).
										</p>
										<div>
											<Button
												type="button"
												variant="outline"
												size="sm"
												disabled={switchToRefundMutation.isPending}
												onClick={() => void handleSwitchToRefund(rma.id)}
												className="rounded-none text-xs uppercase tracking-wider"
											>
												{switchToRefundMutation.isPending ? (
													<Loader2 className="h-3.5 w-3.5 animate-spin" />
												) : (
													<RefreshCw className="h-3.5 w-3.5" />
												)}
												<span>Alihkan ke Refund</span>
											</Button>
										</div>
									</div>
								)}

								{rma.requestType === "refund" && (
									<div className="space-y-3">
										{rma.refund && (
											<div className="border border-border bg-muted/20 p-4 text-xs space-y-2">
												<div className="flex flex-wrap items-center justify-between gap-2">
													<span className="font-mono font-semibold text-foreground">
														{rma.refund.refundKey}
													</span>
													<span className="font-mono text-[11px] uppercase tracking-wider text-foreground">
														{rma.refund.refundChannel === "midtrans_online"
															? "Midtrans Online API"
															: "Transfer Bank Manual"}
														{" · "}
														{rma.refund.status}
													</span>
												</div>
												{rma.refund.manualBankInfo && (
													<p className="text-muted-foreground">
														Rekening tujuan:{" "}
														<strong className="text-foreground">
															{rma.refund.manualBankInfo.bankName} ·{" "}
															<span className="font-mono">
																{rma.refund.manualBankInfo.accountNumber}
															</span>
														</strong>{" "}
														a.n. {rma.refund.manualBankInfo.accountHolderName}
													</p>
												)}
												{rma.refund.bankConfirmedAt && (
													<p className="text-emerald-700 dark:text-emerald-400">
														Dikonfirmasi bank pada{" "}
														{DATE_TIME_FORMATTER.format(
															new Date(rma.refund.bankConfirmedAt),
														)}
													</p>
												)}
												{rma.refund.manualBankInfo?.proofImageUrl && (
													<a
														href={rma.refund.manualBankInfo.proofImageUrl}
														target="_blank"
														rel="noreferrer"
														className="inline-block underline text-foreground"
													>
														Lihat Bukti Transfer Bank
													</a>
												)}
											</div>
										)}

										{rma.status !== "rejected" &&
											rma.status !== "qc_failed" &&
											rma.status !== "refunded" &&
											rma.status !== "completed" && (
												<RmaRefundBankForm
													orderId={order.id}
													returnId={rma.id}
													rmaNumber={rma.rmaNumber}
													existingRefund={rma.refund}
													requiresManualTransfer={
														returnsContext.refundChannelEvaluation?.channel ===
														"manual_bank_transfer"
													}
												/>
											)}
									</div>
								)}

								{rma.status === "approved" && (
									<RmaShipBackForm
										orderId={order.id}
										returnId={rma.id}
										rmaNumber={rma.rmaNumber}
									/>
								)}

								{rma.returnAwb && (
									<div className="flex items-center gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
										<Truck className="h-3.5 w-3.5 stroke-[1.5]" />
										<span>
											Resi Pengembalian Pembeli:{" "}
											<strong className="font-mono text-foreground">
												{rma.returnCourier?.toUpperCase()} · {rma.returnAwb}
											</strong>
										</span>
									</div>
								)}

								{rma.exchangeShipment && (
									<div className="flex flex-wrap items-center justify-between gap-2 border border-emerald-500/35 bg-emerald-500/5 px-4 py-3 text-xs">
										<div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
											<Package className="h-4 w-4 shrink-0" />
											<span>
												Pengiriman Pengganti (
												<span className="font-mono">
													{rma.exchangeShipment.direction}
												</span>
												):{" "}
												<strong className="font-mono">
													{rma.exchangeShipment.courierCode.toUpperCase()}{" "}
													{rma.exchangeShipment.courierService}
													{rma.exchangeShipment.awbNumber
														? ` · ${rma.exchangeShipment.awbNumber}`
														: " (Menunggu Resi)"}
												</strong>
											</span>
										</div>
										<span className="font-mono text-[11px] uppercase text-muted-foreground">
											{rma.exchangeShipment.shipmentStatus}
										</span>
									</div>
								)}
							</article>
						);
					})}
				</section>
			)}

			{/* Submission Form or Eligibility Message */}
			{returnWindow.eligible &&
			returnsContext.eligibleOrderItemIds.length > 0 ? (
				<RmaRequestForm
					orderId={order.id}
					orderItems={order.items}
					eligibleOrderItemIds={returnsContext.eligibleOrderItemIds}
					replacementOptionsByOrderItemId={replacementOptionsByOrderItemId}
					onSubmitted={(created) => {
						setRecentlyCreatedRmaNumber(created.rmaNumber);
					}}
				/>
			) : (
				<section className="border border-border bg-card p-6 text-xs text-muted-foreground space-y-2">
					<p className="font-medium text-foreground">
						{!returnWindow.eligible
							? "Pengajuan Baru Tidak Tersedia"
							: "Seluruh Item pada Pesanan Ini Sudah Memiliki Tiket Retur"}
					</p>
					<p className="leading-relaxed">
						{!returnWindow.eligible
							? order.orderStatus !== "delivered"
								? `Retur atau tukar ukuran hanya dapat diajukan setelah pesanan berstatus Paket Tiba (delivered).`
								: "Masa pengajuan garansi H+7 sejak paket diterima telah berakhir."
							: "Setiap item pakaian pada pesanan ini telah memiliki pengajuan RMA aktif atau terselesaikan."}
					</p>
				</section>
			)}
		</div>
	);
}
