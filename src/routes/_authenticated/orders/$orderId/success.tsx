import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	AlertCircle,
	ArrowRight,
	CheckCircle2,
	Clock,
	CreditCard,
	Loader2,
	MapPin,
	Package,
	RefreshCw,
	Truck,
} from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useMidtransSnap } from "@/hooks/use-midtrans-snap";
import { formatIdr } from "@/lib/format";
import { useRetryPaymentMutation } from "@/lib/queries/checkout";
import {
	orderDetailQueryOptions,
	orderKeys,
	useOrderDetailQuery,
} from "@/lib/queries/orders";

interface OrderSuccessSearch {
	status?: "success" | "pending";
}

export const Route = createFileRoute("/_authenticated/orders/$orderId/success")(
	{
		validateSearch: (search: Record<string, unknown>): OrderSuccessSearch => ({
			status:
				search.status === "pending" || search.status === "success"
					? search.status
					: undefined,
		}),
		loader: async ({ context, params }) => {
			await context.queryClient.ensureQueryData(
				orderDetailQueryOptions(params.orderId),
			);
		},
		component: OrderSuccessPage,
	},
);

function resolveOrderStatusBadgeVariant(orderStatus: string) {
	switch (orderStatus) {
		case "paid":
		case "packing":
		case "shipped":
		case "delivered":
		case "completed":
		case "cancelled":
		case "returned":
		case "pending_payment":
			return orderStatus;
		default:
			return "outline" as const;
	}
}

function formatOrderStatusLabel(orderStatus: string, paymentStatus: string) {
	if (orderStatus === "paid" || paymentStatus === "paid") {
		return "Pembayaran Lunas";
	}
	if (orderStatus === "pending_payment") {
		return "Menunggu Pembayaran";
	}
	if (orderStatus === "cancelled") {
		return "Dibatalkan";
	}
	return orderStatus.replace(/_/g, " ");
}

function OrderSuccessPage() {
	const { orderId } = Route.useParams();
	const { status: searchStatus } = Route.useSearch();
	const queryClient = useQueryClient();

	const orderQuery = useOrderDetailQuery(orderId);
	const retryMutation = useRetryPaymentMutation();
	const midtransSnap = useMidtransSnap({ preload: true });
	const [paymentError, setPaymentError] = useState<string | null>(null);

	if (orderQuery.isLoading) {
		return (
			<div className="mx-auto max-w-3xl border border-border bg-card p-10 text-center space-y-3">
				<Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
				<p className="text-xs uppercase tracking-widest text-muted-foreground">
					Memuat nota pesanan...
				</p>
			</div>
		);
	}

	if (orderQuery.isError || !orderQuery.data?.order) {
		return (
			<div className="mx-auto max-w-lg border border-border bg-card p-8 text-center space-y-4">
				<AlertCircle className="mx-auto h-6 w-6 text-destructive" />
				<h1 className="font-display text-lg font-semibold">
					Nota Pesanan Tidak Ditemukan
				</h1>
				<p className="text-xs text-muted-foreground">
					{orderQuery.error instanceof Error
						? orderQuery.error.message
						: "Pesanan tidak tersedia atau tidak dimiliki oleh akun ini."}
				</p>
				<Button asChild variant="outline" size="sm">
					<Link to="/products" search={{}}>
						Kembali ke Katalog
					</Link>
				</Button>
			</div>
		);
	}

	const order = orderQuery.data.order;
	const isPaid =
		order.orderStatus === "paid" ||
		order.paymentStatus === "paid" ||
		searchStatus === "success";
	const isPendingPayment = order.orderStatus === "pending_payment" && !isPaid;
	const address = order.shippingAddressSnapshot;

	const handlePayWithToken = async (snapToken: string) => {
		setPaymentError(null);
		try {
			await midtransSnap.pay(snapToken, {
				onSuccess: () => {
					void queryClient.invalidateQueries({
						queryKey: orderKeys.detail(order.id),
					});
				},
				onPending: () => {
					void queryClient.invalidateQueries({
						queryKey: orderKeys.detail(order.id),
					});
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

	const handleRetryPayment = async () => {
		setPaymentError(null);
		try {
			const retried = await retryMutation.mutateAsync(order.id);
			await queryClient.invalidateQueries({
				queryKey: orderKeys.detail(order.id),
			});
			if (retried.payment?.snapToken) {
				await handlePayWithToken(retried.payment.snapToken);
			}
		} catch (err) {
			setPaymentError(
				err instanceof Error
					? err.message
					: "Gagal membuat ulang token pembayaran.",
			);
		}
	};

	return (
		<div className="mx-auto max-w-4xl space-y-6">
			{/* Status Header */}
			<section className="border border-border bg-card p-6 sm:p-8 space-y-5">
				<div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-border pb-5">
					<div className="flex items-start gap-3.5">
						{isPaid ? (
							<CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600 dark:text-emerald-400 stroke-[1.75]" />
						) : (
							<Clock className="mt-0.5 h-6 w-6 shrink-0 text-amber-600 dark:text-amber-400 stroke-[1.75]" />
						)}
						<div className="space-y-1">
							<h1 className="font-display text-2xl font-semibold tracking-tight text-foreground">
								{isPaid
									? "Terima Kasih, Pesanan Anda Dikonfirmasi"
									: "Pesanan Menunggu Pembayaran"}
							</h1>
							<p className="text-xs leading-relaxed text-muted-foreground">
								{isPaid
									? "Pembayaran telah diterima. Tim gudang Noctura sedang menyiapkan paket Anda."
									: "Stok pesanan Anda ditahan sementara. Selesaikan pembayaran sebelum batas reservasi berakhir."}
							</p>
						</div>
					</div>

					<Badge
						variant={resolveOrderStatusBadgeVariant(
							isPaid && order.orderStatus === "pending_payment"
								? "paid"
								: order.orderStatus,
						)}
					>
						{formatOrderStatusLabel(
							isPaid && order.orderStatus === "pending_payment"
								? "paid"
								: order.orderStatus,
							isPaid ? "paid" : order.paymentStatus,
						)}
					</Badge>
				</div>

				<div className="grid gap-4 sm:grid-cols-3 text-xs">
					<div className="space-y-1">
						<p className="text-[11px] uppercase tracking-wider text-muted-foreground">
							Nomor Pesanan
						</p>
						<p className="font-mono font-medium text-foreground">
							{order.orderNumber}
						</p>
					</div>
					<div className="space-y-1">
						<p className="text-[11px] uppercase tracking-wider text-muted-foreground">
							Tanggal Pemesanan
						</p>
						<p className="text-foreground">
							{new Date(order.createdAt).toLocaleString("id-ID", {
								dateStyle: "medium",
								timeStyle: "short",
							})}
						</p>
					</div>
					<div className="space-y-1">
						<p className="text-[11px] uppercase tracking-wider text-muted-foreground">
							ID Transaksi Midtrans
						</p>
						<p className="font-mono text-foreground">
							{order.payment?.midtransOrderId ?? "—"}
						</p>
					</div>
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

				{isPendingPayment && (
					<div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
						{order.payment?.snapToken && (
							<Button
								type="button"
								disabled={midtransSnap.isPaying || retryMutation.isPending}
								onClick={() =>
									void handlePayWithToken(order.payment?.snapToken ?? "")
								}
								className="rounded-none text-xs uppercase tracking-wider"
							>
								{midtransSnap.isPaying ? (
									<Loader2 className="h-3.5 w-3.5 animate-spin" />
								) : (
									<CreditCard className="h-3.5 w-3.5 stroke-[1.5]" />
								)}
								<span>Bayar Sekarang</span>
							</Button>
						)}

						<Button
							type="button"
							variant="outline"
							disabled={retryMutation.isPending || midtransSnap.isPaying}
							onClick={() => void handleRetryPayment()}
							className="rounded-none text-xs uppercase tracking-wider"
						>
							{retryMutation.isPending ? (
								<Loader2 className="h-3.5 w-3.5 animate-spin" />
							) : (
								<RefreshCw className="h-3.5 w-3.5 stroke-[1.5]" />
							)}
							<span>Buat Token Baru</span>
						</Button>

						<Button
							type="button"
							variant="ghost"
							onClick={() => void orderQuery.refetch()}
							className="rounded-none text-xs uppercase tracking-wider"
						>
							Periksa Status
						</Button>
					</div>
				)}
			</section>

			{/* Address & Shipping Snapshot + Financial Summary */}
			<div className="grid gap-6 md:grid-cols-2">
				<section className="border border-border bg-card p-6 space-y-4">
					<div className="flex items-center gap-2 border-b border-border pb-3">
						<MapPin className="h-4 w-4 stroke-[1.5] text-muted-foreground" />
						<h2 className="text-xs font-medium uppercase tracking-wider text-foreground">
							Alamat &amp; Pengiriman
						</h2>
					</div>

					<div className="space-y-1.5 text-xs">
						<p className="font-medium text-foreground">
							{address.recipientName} ({address.recipientPhone})
						</p>
						<p className="leading-relaxed text-muted-foreground">
							{address.addressLine}
						</p>
						<p className="text-muted-foreground">
							{address.subdistrictName}, {address.districtName},{" "}
							{address.cityName}, {address.provinceName}{" "}
							<span className="font-mono">{address.postalCode}</span>
						</p>
					</div>

					<div className="flex items-center justify-between border-t border-border pt-3 text-xs">
						<span className="inline-flex items-center gap-1.5 text-muted-foreground">
							<Truck className="h-3.5 w-3.5 stroke-[1.5]" />
							<span>
								{order.shipment.courierCode.toUpperCase()}{" "}
								{order.shipment.courierService}
							</span>
						</span>
						<span className="font-mono text-muted-foreground">
							ETD {order.shipment.etd || "2-4 hari"} ·{" "}
							{(order.shipment.chargeableWeightGrams / 1000).toFixed(2)} kg
						</span>
					</div>

					{order.customerNotes && (
						<div className="border-t border-border pt-3 text-xs">
							<p className="text-[11px] uppercase tracking-wider text-muted-foreground mb-1">
								Catatan Pembeli
							</p>
							<p className="text-foreground">{order.customerNotes}</p>
						</div>
					)}
				</section>

				<section className="border border-border bg-card p-6 space-y-4">
					<div className="flex items-center gap-2 border-b border-border pb-3">
						<Package className="h-4 w-4 stroke-[1.5] text-muted-foreground" />
						<h2 className="text-xs font-medium uppercase tracking-wider text-foreground">
							Rincian Item &amp; Pembayaran
						</h2>
					</div>

					<ul className="divide-y divide-border text-xs">
						{order.items.map((item) => (
							<li
								key={item.id}
								className="flex items-start justify-between gap-3 py-2.5 first:pt-0"
							>
								<div className="space-y-0.5 min-w-0">
									<p className="font-medium text-foreground">
										{item.productNameSnapshot}
									</p>
									<p className="text-[11px] text-muted-foreground">
										{item.colorSnapshot} · Size {item.sizeSnapshot} ·{" "}
										{item.quantity} pcs
									</p>
								</div>
								<span className="font-mono tabular-nums text-foreground shrink-0">
									{formatIdr(item.subtotalIdr)}
								</span>
							</li>
						))}
					</ul>

					<div className="space-y-2 border-t border-border pt-3 text-xs">
						<div className="flex justify-between text-muted-foreground">
							<span>Subtotal</span>
							<span className="font-mono tabular-nums text-foreground">
								{formatIdr(order.subtotalIdr)}
							</span>
						</div>
						<div className="flex justify-between text-muted-foreground">
							<span>Ongkos Kirim</span>
							<span className="font-mono tabular-nums text-foreground">
								{formatIdr(order.shippingCostIdr)}
							</span>
						</div>
						{order.discountIdr > 0 && (
							<div className="flex justify-between text-emerald-700 dark:text-emerald-400">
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
						<div className="flex justify-between border-t border-border pt-2.5 font-display text-sm font-semibold text-foreground">
							<span>Total Pembayaran</span>
							<span className="font-mono tabular-nums">
								{formatIdr(order.grandTotalIdr)}
							</span>
						</div>
					</div>
				</section>
			</div>

			<div className="flex flex-wrap items-center justify-between gap-3 pt-2">
				<Button
					asChild
					variant="outline"
					className="rounded-none text-xs uppercase tracking-wider"
				>
					<Link to="/account">Kembali ke Akun</Link>
				</Button>

				<Button
					asChild
					className="rounded-none text-xs uppercase tracking-widest"
				>
					<Link to="/products" search={{}}>
						<span>Lanjutkan Belanja</span>
						<ArrowRight className="h-3.5 w-3.5 stroke-[1.75]" />
					</Link>
				</Button>
			</div>
		</div>
	);
}
