import { createFileRoute, Link } from "@tanstack/react-router";
import {
	AlertCircle,
	ArrowRight,
	ChevronLeft,
	ChevronRight,
	CreditCard,
	FileText,
	Loader2,
	Package,
	ShoppingBag,
	Truck,
} from "lucide-react";
import { useQueryStates } from "nuqs";
import { useEffect } from "react";
import {
	ORDER_STATUS_TAB_OPTIONS,
	OrderStatusBadge,
} from "@/components/orders/order-status-badge";
import { Button } from "@/components/ui/button";
import { formatIdr } from "@/lib/format";
import { buildFashionImageUrl } from "@/lib/imagekit";
import {
	ordersSearchParsers,
	toOrdersListFilter,
	validateOrdersSearch,
} from "@/lib/params/orders";
import {
	ordersListQueryOptions,
	useOrderPrefetchers,
	useOrdersListQuery,
} from "@/lib/queries/orders";
import { cn } from "@/lib/utils";
import {
	DEFAULT_ORDERS_LIMIT,
	type OrderStatusTab,
} from "@/shared/schemas/orders";

const ORDER_DATE_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	dateStyle: "medium",
	timeStyle: "short",
});

export const Route = createFileRoute("/_authenticated/orders/")({
	validateSearch: validateOrdersSearch,
	loaderDeps: ({ search }) => ({
		filter: toOrdersListFilter(search),
	}),
	loader: async ({ context, deps }) => {
		await context.queryClient.ensureQueryData(
			ordersListQueryOptions(deps.filter),
		);
	},
	component: OrdersHistoryPage,
});

function OrdersHistoryPage() {
	const { filter } = Route.useLoaderDeps();
	const [, setSearchParams] = useQueryStates(ordersSearchParsers, {
		history: "push",
	});
	const ordersQuery = useOrdersListQuery(filter);
	const { prefetchOrdersPage, prefetchOrderDetail } = useOrderPrefetchers();

	const items = ordersQuery.data?.items ?? [];
	const pagination = ordersQuery.data?.pagination;
	const tabCounts = ordersQuery.data?.tabCounts;

	useEffect(() => {
		if (pagination?.hasNextPage) {
			prefetchOrdersPage({
				...filter,
				page: filter.page + 1,
			});
		}
	}, [filter, pagination?.hasNextPage, prefetchOrdersPage]);

	const handleSelectStatusTab = (nextStatus: OrderStatusTab) => {
		void setSearchParams({
			status: nextStatus === "all" ? null : nextStatus,
			page: null,
			limit: filter.limit === DEFAULT_ORDERS_LIMIT ? null : filter.limit,
		});
	};

	const handlePageChange = (nextPage: number) => {
		if (nextPage < 1) return;
		if (
			pagination &&
			nextPage > pagination.totalPages &&
			pagination.totalPages > 0
		) {
			return;
		}
		void setSearchParams({
			status: filter.status === "all" ? null : filter.status,
			page: nextPage <= 1 ? null : nextPage,
			limit: filter.limit === DEFAULT_ORDERS_LIMIT ? null : filter.limit,
		});
	};

	return (
		<div className="mx-auto max-w-5xl space-y-6">
			{/* Page Heading */}
			<div className="flex flex-col gap-3 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
				<div className="space-y-1">
					<p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
						Client Portal · Riwayat Transaksi
					</p>
					<h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
						Daftar Pesanan Saya
					</h1>
					<p className="text-xs text-muted-foreground">
						Pantau status pembayaran, pengiriman resi AWB, dan unduh faktur
						invoice elektronik untuk arsip pribadi.
					</p>
				</div>

				<Button
					asChild
					variant="outline"
					size="sm"
					className="rounded-none text-xs uppercase tracking-wider self-start sm:self-auto"
				>
					<Link to="/products" search={{}}>
						<ShoppingBag className="h-3.5 w-3.5 stroke-[1.5]" />
						<span>Belanja Koleksi</span>
					</Link>
				</Button>
			</div>

			{/* Status Filter Tabs */}
			<div
				role="tablist"
				aria-label="Filter status pesanan"
				className="flex flex-wrap gap-1.5 border-b border-border pb-4"
			>
				{ORDER_STATUS_TAB_OPTIONS.map((tab) => {
					const isActive = filter.status === tab.value;
					const count = tabCounts?.[tab.value];
					return (
						<button
							key={tab.value}
							type="button"
							role="tab"
							aria-selected={isActive}
							onMouseEnter={() => {
								if (!isActive) {
									prefetchOrdersPage({
										status: tab.value,
										page: 1,
										limit: filter.limit,
									});
								}
							}}
							onClick={() => handleSelectStatusTab(tab.value)}
							className={cn(
								"inline-flex items-center gap-2 border px-3.5 py-2 text-xs font-medium tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
								isActive
									? "border-foreground bg-foreground text-background"
									: "border-border bg-card text-muted-foreground hover:border-foreground/50 hover:text-foreground",
							)}
						>
							<span>{tab.label}</span>
							{typeof count === "number" && (
								<span
									className={cn(
										"font-mono text-[10px] tabular-nums",
										isActive ? "text-background/80" : "text-muted-foreground",
									)}
								>
									({count})
								</span>
							)}
						</button>
					);
				})}
			</div>

			{/* Content Area */}
			{ordersQuery.isLoading ? (
				<div className="border border-border bg-card p-12 text-center space-y-3">
					<Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
					<p className="text-xs uppercase tracking-widest text-muted-foreground">
						Memuat riwayat pesanan...
					</p>
				</div>
			) : ordersQuery.isError ? (
				<div
					role="alert"
					className="border border-destructive/40 bg-destructive/5 p-6 text-center space-y-3"
				>
					<AlertCircle className="mx-auto h-5 w-5 text-destructive" />
					<p className="text-sm font-medium text-foreground">
						Gagal Memuat Riwayat Pesanan
					</p>
					<p className="text-xs text-muted-foreground">
						{ordersQuery.error instanceof Error
							? ordersQuery.error.message
							: "Terjadi kesalahan saat mengambil data pesanan."}
					</p>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => void ordersQuery.refetch()}
						className="rounded-none text-xs uppercase tracking-wider"
					>
						Coba Lagi
					</Button>
				</div>
			) : items.length === 0 ? (
				<div className="border border-border bg-card p-12 text-center space-y-4">
					<Package className="mx-auto h-8 w-8 stroke-[1.25] text-muted-foreground" />
					<div className="space-y-1">
						<h2 className="font-display text-lg font-medium text-foreground">
							Belum Ada Pesanan
						</h2>
						<p className="text-xs text-muted-foreground max-w-md mx-auto">
							{filter.status === "all"
								? "Anda belum memiliki riwayat pesanan. Jelajahi koleksi terbaru Noctura untuk memulai pesanan pertama Anda."
								: "Tidak ada pesanan dengan status yang dipilih saat ini."}
						</p>
					</div>
					<div className="flex flex-wrap items-center justify-center gap-3 pt-1">
						{filter.status !== "all" && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => handleSelectStatusTab("all")}
								className="rounded-none text-xs uppercase tracking-wider"
							>
								Lihat Semua Status
							</Button>
						)}
						<Button
							asChild
							size="sm"
							className="rounded-none text-xs uppercase tracking-wider"
						>
							<Link to="/products" search={{}}>
								<span>Eksplorasi Katalog</span>
								<ArrowRight className="h-3.5 w-3.5 stroke-[1.5]" />
							</Link>
						</Button>
					</div>
				</div>
			) : (
				<div
					className={cn(
						"space-y-4 transition-opacity",
						ordersQuery.isPlaceholderData && "opacity-70",
					)}
				>
					{items.map((order) => {
						const leadItem = order.items[0];
						const extraItemCount = Math.max(0, order.items.length - 1);
						const totalUnits = order.items.reduce(
							(sum, item) => sum + item.quantity,
							0,
						);
						const leadImageUrl = leadItem?.imageUrl
							? buildFashionImageUrl(leadItem.imageUrl, { width: 160 })
							: "";

						return (
							<article
								key={order.id}
								onMouseEnter={() => prefetchOrderDetail(order.id)}
								onFocus={() => prefetchOrderDetail(order.id)}
								className="border border-border bg-card transition-colors hover:border-foreground/40"
							>
								{/* Card Header */}
								<div className="flex flex-col gap-3 border-b border-border bg-muted/15 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
									<div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
										<span className="font-mono font-semibold text-foreground">
											{order.orderNumber}
										</span>
										<span className="text-muted-foreground">
											{ORDER_DATE_FORMATTER.format(new Date(order.createdAt))}
										</span>
										{order.shipment.awbNumber && (
											<span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-foreground">
												<Truck className="h-3.5 w-3.5 stroke-[1.5] text-muted-foreground" />
												<span>
													{order.shipment.courierCode.toUpperCase()} ·{" "}
													{order.shipment.awbNumber}
												</span>
											</span>
										)}
									</div>

									<OrderStatusBadge orderStatus={order.orderStatus} />
								</div>

								{/* Card Body */}
								<div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:justify-between">
									<div className="flex items-start gap-4 min-w-0">
										<div className="h-20 w-16 shrink-0 overflow-hidden border border-border bg-secondary">
											{leadImageUrl ? (
												<img
													src={leadImageUrl}
													alt={
														leadItem?.productNameSnapshot ?? "Produk pesanan"
													}
													className="h-full w-full object-cover"
												/>
											) : (
												<div className="flex h-full w-full items-center justify-center text-muted-foreground">
													<Package className="h-5 w-5 stroke-[1.5]" />
												</div>
											)}
										</div>

										<div className="space-y-1.5 min-w-0">
											<p className="font-medium text-sm text-foreground truncate">
												{leadItem
													? leadItem.productNameSnapshot
													: `Pesanan ${order.orderNumber}`}
											</p>
											{leadItem && (
												<p className="text-xs text-muted-foreground">
													{leadItem.colorSnapshot} · Size{" "}
													{leadItem.sizeSnapshot} · {leadItem.quantity} pcs
													{extraItemCount > 0
														? ` (+${extraItemCount} item lainnya)`
														: ""}
												</p>
											)}
											<p className="text-[11px] text-muted-foreground">
												Total {totalUnits} pcs · Kurir{" "}
												{order.shipment.courierCode.toUpperCase()}{" "}
												{order.shipment.courierService}
											</p>
											<OrderStatusBadge
												orderStatus={order.orderStatus}
												showNextStep
												className="pt-1"
												descriptionClassName="text-[11px]"
											/>
										</div>
									</div>

									<div className="flex flex-col items-start gap-3 border-t border-border pt-4 sm:items-end sm:border-t-0 sm:pt-0 shrink-0">
										<div className="text-left sm:text-right">
											<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
												Grand Total
											</p>
											<p className="font-mono text-base font-semibold tabular-nums text-foreground">
												{formatIdr(order.grandTotalIdr)}
											</p>
										</div>

										<div className="flex flex-wrap items-center gap-2">
											{order.orderStatus === "pending_payment" && (
												<Button
													asChild
													size="sm"
													className="rounded-none text-xs uppercase tracking-wider"
												>
													<Link to="/orders/$id" params={{ id: order.id }}>
														<CreditCard className="h-3.5 w-3.5 stroke-[1.5]" />
														<span>Bayar Sekarang</span>
													</Link>
												</Button>
											)}
											<Button
												asChild
												variant={
													order.orderStatus === "pending_payment"
														? "outline"
														: "default"
												}
												size="sm"
												className="rounded-none text-xs uppercase tracking-wider"
											>
												<Link to="/orders/$id" params={{ id: order.id }}>
													<FileText className="h-3.5 w-3.5 stroke-[1.5]" />
													<span>Rincian &amp; Invoice</span>
												</Link>
											</Button>
										</div>
									</div>
								</div>
							</article>
						);
					})}

					{/* Pagination Controls */}
					{pagination && pagination.totalPages > 1 && (
						<div className="flex flex-col items-center justify-between gap-4 border-t border-border pt-5 sm:flex-row">
							<p className="font-mono text-xs text-muted-foreground tabular-nums">
								Halaman {pagination.page} dari {pagination.totalPages} ·{" "}
								{pagination.total} pesanan
							</p>

							<nav
								aria-label="Navigasi halaman pesanan"
								className="flex items-center gap-1.5"
							>
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={!pagination.hasPrevPage}
									onMouseEnter={() => {
										if (pagination.hasPrevPage) {
											prefetchOrdersPage({
												...filter,
												page: pagination.page - 1,
											});
										}
									}}
									onClick={() => handlePageChange(pagination.page - 1)}
									className="rounded-none text-xs"
								>
									<ChevronLeft className="h-3.5 w-3.5 stroke-[1.5]" />
									<span>Sebelumnya</span>
								</Button>

								{Array.from(
									{ length: pagination.totalPages },
									(_, idx) => idx + 1,
								).map((pageNum) => {
									const isCurrent = pageNum === pagination.page;
									return (
										<Button
											key={pageNum}
											type="button"
											variant={isCurrent ? "default" : "outline"}
											size="sm"
											aria-current={isCurrent ? "page" : undefined}
											onMouseEnter={() => {
												if (!isCurrent) {
													prefetchOrdersPage({ ...filter, page: pageNum });
												}
											}}
											onClick={() => handlePageChange(pageNum)}
											className="rounded-none font-mono text-xs min-w-9"
										>
											{pageNum}
										</Button>
									);
								})}

								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={!pagination.hasNextPage}
									onMouseEnter={() => {
										if (pagination.hasNextPage) {
											prefetchOrdersPage({
												...filter,
												page: pagination.page + 1,
											});
										}
									}}
									onClick={() => handlePageChange(pagination.page + 1)}
									className="rounded-none text-xs"
								>
									<span>Berikutnya</span>
									<ChevronRight className="h-3.5 w-3.5 stroke-[1.5]" />
								</Button>
							</nav>
						</div>
					)}
				</div>
			)}
		</div>
	);
}
