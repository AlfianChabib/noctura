import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	AlertCircle,
	ArrowLeft,
	ArrowRight,
	CreditCard,
	Loader2,
	Printer,
	RefreshCw,
	RotateCcw,
} from "lucide-react";
import { useState } from "react";
import { InvoiceView } from "@/components/orders/invoice-view";
import { OrderStatusBadge } from "@/components/orders/order-status-badge";
import { RmaStatusBadge } from "@/components/orders/rma-status-badge";
import { WaybillTracker } from "@/components/orders/waybill-tracker";
import { Button } from "@/components/ui/button";
import { useMidtransSnap } from "@/hooks/use-midtrans-snap";
import { formatDateMediumId } from "@/lib/format";
import { getRmaRequestTypeLabel } from "@/lib/orders/rma";
import { useRetryPaymentMutation } from "@/lib/queries/checkout";
import {
	orderDetailQueryOptions,
	orderKeys,
	useOrderDetailQuery,
} from "@/lib/queries/orders";
import { useOrderReturnsQuery } from "@/lib/queries/returns";
import { evaluateReturnWindow } from "@/shared/schemas/orders";

export const Route = createFileRoute("/_authenticated/orders/$id/")({
	loader: async ({ context, params }) => {
		await context.queryClient.query(orderDetailQueryOptions(params.id));
	},
	component: OrderDetailAndInvoicePage,
});

function OrderDetailAndInvoicePage() {
	const { id } = Route.useParams();
	const queryClient = useQueryClient();
	const orderQuery = useOrderDetailQuery(id);
	const retryMutation = useRetryPaymentMutation();
	const midtransSnap = useMidtransSnap({ preload: true });

	const [paymentError, setPaymentError] = useState<string | null>(null);

	const shouldLoadReturns =
		orderQuery.data?.order?.orderStatus === "delivered" ||
		orderQuery.data?.order?.orderStatus === "completed" ||
		orderQuery.data?.order?.orderStatus === "returned";
	const returnsQuery = useOrderReturnsQuery(id, shouldLoadReturns);

	if (orderQuery.isLoading) {
		return (
			<div className="mx-auto max-w-4xl border border-border bg-card p-12 text-center space-y-3">
				<Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
				<p className="text-xs uppercase tracking-widest text-muted-foreground">
					Memuat rincian pesanan dan faktur...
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
						: "Pesanan tidak tersedia atau tidak dimiliki oleh akun Anda."}
				</p>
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
	const isPendingPayment = order.orderStatus === "pending_payment";
	const returnWindow = evaluateReturnWindow(
		order.orderStatus,
		order.shipment.deliveredAt,
	);
	const existingReturns = returnsQuery.data?.returns ?? [];

	const invalidateOrderQueries = async () => {
		await Promise.all([
			queryClient.invalidateQueries({ queryKey: orderKeys.detail(order.id) }),
			queryClient.invalidateQueries({ queryKey: orderKeys.lists() }),
		]);
	};

	const openSnapPopup = async (snapToken: string) => {
		setPaymentError(null);
		try {
			await midtransSnap.pay(snapToken, {
				onSuccess: () => {
					void invalidateOrderQueries();
				},
				onPending: () => {
					void invalidateOrderQueries();
				},
				onError: (result) => {
					setPaymentError(
						result?.status_message ||
							"Pembayaran gagal diproses. Silakan coba buat token baru.",
					);
				},
			});
		} catch (err) {
			setPaymentError(
				err instanceof Error ? err.message : "Gagal membuka popup pembayaran.",
			);
		}
	};

	const handlePayNow = async () => {
		if (order.payment?.snapToken) {
			const expiresAtMs = new Date(order.payment.expiresAt).getTime();
			if (Number.isFinite(expiresAtMs) && expiresAtMs > Date.now()) {
				await openSnapPopup(order.payment.snapToken);
				return;
			}
		}
		await handleRefreshPaymentToken();
	};

	const handleRefreshPaymentToken = async () => {
		setPaymentError(null);
		try {
			const retried = await retryMutation.mutateAsync(order.id);
			await invalidateOrderQueries();
			if (retried.payment?.snapToken) {
				await openSnapPopup(retried.payment.snapToken);
			}
		} catch (err) {
			setPaymentError(
				err instanceof Error
					? err.message
					: "Gagal membuat ulang token pembayaran.",
			);
		}
	};

	const handlePrintInvoice = () => {
		window.print();
	};

	return (
		<div className="mx-auto max-w-4xl space-y-6 print:max-w-none print:space-y-0">
			{/* Top Non-Printable Action Bar */}
			<div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between print:hidden">
				<Button
					asChild
					variant="ghost"
					size="sm"
					className="rounded-none text-xs uppercase tracking-wider px-2 self-start"
				>
					<Link to="/orders">
						<ArrowLeft className="h-3.5 w-3.5 stroke-[1.5]" />
						<span>Kembali ke Daftar Pesanan</span>
					</Link>
				</Button>

				<div className="flex flex-wrap items-center gap-2.5">
					{isPendingPayment && (
						<>
							<Button
								type="button"
								size="sm"
								disabled={midtransSnap.isPaying || retryMutation.isPending}
								onClick={() => void handlePayNow()}
								className="rounded-none text-xs uppercase tracking-wider"
							>
								{midtransSnap.isPaying ? (
									<Loader2 className="h-3.5 w-3.5 animate-spin" />
								) : (
									<CreditCard className="h-3.5 w-3.5 stroke-[1.5]" />
								)}
								<span>Bayar Sekarang</span>
							</Button>

							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={retryMutation.isPending || midtransSnap.isPaying}
								onClick={() => void handleRefreshPaymentToken()}
								className="rounded-none text-xs uppercase tracking-wider"
							>
								{retryMutation.isPending ? (
									<Loader2 className="h-3.5 w-3.5 animate-spin" />
								) : (
									<RefreshCw className="h-3.5 w-3.5 stroke-[1.5]" />
								)}
								<span>Token Baru</span>
							</Button>
						</>
					)}

					{(returnWindow.eligible || existingReturns.length > 0) && (
						<Button
							asChild
							variant="outline"
							size="sm"
							className="rounded-none text-xs uppercase tracking-wider"
						>
							<Link to="/orders/$id/return" params={{ id: order.id }}>
								<RotateCcw className="h-3.5 w-3.5 stroke-[1.5]" />
								<span>
									{returnWindow.eligible
										? "Ajukan Tukar Ukuran / Retur"
										: `Lihat Tiket Retur (${existingReturns.length})`}
								</span>
							</Link>
						</Button>
					)}

					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={handlePrintInvoice}
						className="rounded-none text-xs uppercase tracking-wider"
					>
						<Printer className="h-3.5 w-3.5 stroke-[1.5]" />
						<span>Cetak Invoice</span>
					</Button>
				</div>
			</div>

			{/* Non-Printable Status Banner & Payment Errors */}
			<section className="border border-border bg-card p-5 space-y-3 print:hidden">
				<div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
					<OrderStatusBadge orderStatus={order.orderStatus} showNextStep />
					{returnWindow.eligible && returnWindow.deadlineAt && (
						<p className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400 shrink-0">
							Jendela retur H+7 aktif s.d.{" "}
							{formatDateMediumId(returnWindow.deadlineAt)} (
							{returnWindow.remainingDays} hari tersisa)
						</p>
					)}
				</div>

				{paymentError && (
					<div
						role="alert"
						className="flex items-start gap-2.5 border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive"
					>
						<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
						<span>{paymentError}</span>
					</div>
				)}
			</section>

			{/* Active RMA Summary Card (Non-Printable) */}
			{existingReturns.length > 0 && (
				<section className="border border-border bg-card p-5 space-y-3 print:hidden">
					<div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-border pb-3">
						<div>
							<p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
								Layanan Purnajual · RMA
							</p>
							<h2 className="font-display text-sm font-semibold text-foreground">
								Riwayat Pengajuan Tukar Ukuran &amp; Retur
							</h2>
						</div>
						<Button
							asChild
							variant="outline"
							size="sm"
							className="rounded-none text-xs uppercase tracking-wider self-start sm:self-auto"
						>
							<Link to="/orders/$id/return" params={{ id: order.id }}>
								<span>Kelola Tiket Retur</span>
								<ArrowRight className="h-3.5 w-3.5 stroke-[1.5]" />
							</Link>
						</Button>
					</div>

					<ul className="divide-y divide-border text-xs">
						{existingReturns.map((rma) => (
							<li
								key={rma.id}
								className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
							>
								<div className="space-y-0.5">
									<p className="font-mono font-semibold text-foreground">
										{rma.rmaNumber} · {getRmaRequestTypeLabel(rma.requestType)}
									</p>
									{rma.orderItem && (
										<p className="text-muted-foreground">
											{rma.orderItem.productNameSnapshot} (
											{rma.orderItem.colorSnapshot} · Size{" "}
											{rma.orderItem.sizeSnapshot})
											{rma.replacementVariant
												? ` → Size ${rma.replacementVariant.sizeLabel} (${rma.replacementVariant.colorName})`
												: ""}
										</p>
									)}
									{rma.exchangeShipment?.awbNumber && (
										<p className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
											Resi Pengganti:{" "}
											{rma.exchangeShipment.courierCode.toUpperCase()} ·{" "}
											{rma.exchangeShipment.awbNumber}
										</p>
									)}
								</div>

								<RmaStatusBadge status={rma.status} />
							</li>
						))}
					</ul>
				</section>
			)}

			{/* Live AWB Waybill Tracking (Non-Printable) */}
			<WaybillTracker
				order={order}
				onDeliveredDetected={() => void invalidateOrderQueries()}
			/>

			{/* Printable A4 Digital Invoice */}
			<InvoiceView order={order} />
		</div>
	);
}
