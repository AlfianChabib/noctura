import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouteContext } from "@tanstack/react-router";
import {
	ArrowUpRight,
	Boxes,
	Clock,
	Headphones,
	type LucideIcon,
	Package,
	Plus,
	RefreshCw,
	ShieldCheck,
	Store,
	Truck,
} from "lucide-react";
import type { ReactNode } from "react";
import { getUserDisplayName } from "@/components/catalog/storefront-user-menu";
import { OrderStatusBadge } from "@/components/orders/order-status-badge";
import {
	getRmaRequestTypeLabel,
	RmaStatusBadge,
} from "@/components/orders/rma-status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import {
	formatDsrKpiSubtitle,
	formatDsrRemainingLabel,
	formatInventoryKpiSubtitle,
	formatOrdersProcessingSubtitle,
	formatReturnsKpiSubtitle,
	getDashboardKpiAccess,
	getDsrKpiTone,
	getInventoryKpiTone,
	getReturnsTargetTab,
	type KpiTone,
	selectPriorityStockAlerts,
} from "@/lib/admin/dashboard-kpi";
import { formatIdr } from "@/lib/format";
import { adminProductsQueryOptions } from "@/lib/queries/admin-catalog";
import { adminInventoryQueryOptions } from "@/lib/queries/admin-inventory";
import { adminOrdersQueryOptions } from "@/lib/queries/admin-orders";
import { adminReturnsQueryOptions } from "@/lib/queries/admin-refunds";
import { useAdminDsrQueueQuery } from "@/lib/queries/privacy";
import {
	getRoleDisplayLabel,
	getRoleNavigationConfig,
} from "@/lib/role-navigation";
import { cn } from "@/lib/utils";
import { getStockAvailabilityStatus } from "@/shared/utils/stock";

export const Route = createFileRoute("/_admin/admin/")({
	component: AdminDashboardPage,
});

function AdminDashboardPage() {
	const { user, role } = useRouteContext({ from: "/_admin" });
	const roleConfig = getRoleNavigationConfig(role);
	const activeRole = roleConfig.role;
	const staffAccessById = new Map(
		roleConfig.staffLinks.map((item) => [item.id, item.access]),
	);
	const kpiAccess = getDashboardKpiAccess(activeRole);
	const canMonitorDsr = kpiAccess.canMonitorDsr;
	const returnsTargetTab = getReturnsTargetTab(activeRole);

	const ordersQuery = useQuery({
		...adminOrdersQueryOptions({
			search: undefined,
			status: "all",
			page: 1,
			limit: 5,
			sort: "paid_asc",
		}),
		enabled: kpiAccess.canReadOrders,
	});
	const paidOrdersQuery = useQuery({
		...adminOrdersQueryOptions({
			search: undefined,
			status: "paid",
			page: 1,
			limit: 5,
			sort: "paid_asc",
		}),
		enabled: kpiAccess.canReadOrders,
	});
	const inventoryQuery = useQuery({
		...adminInventoryQueryOptions({
			page: 1,
			limit: 5,
			stockStatus: "all",
			sort: "available_asc",
		}),
		enabled: kpiAccess.canReadInventory,
	});
	const returnsQuery = useQuery({
		...adminReturnsQueryOptions({
			search: undefined,
			tab: "all",
			page: 1,
			limit: 5,
			sort: "created_desc",
		}),
		enabled: kpiAccess.canReadReturns,
	});
	const returnsQueueQuery = useQuery({
		...adminReturnsQueryOptions({
			search: undefined,
			tab: returnsTargetTab,
			page: 1,
			limit: 5,
			sort: "created_asc",
		}),
		enabled: kpiAccess.canReadReturns,
	});
	const dsrQueueQuery = useAdminDsrQueueQuery(
		{ status: "active", page: 1, limit: 5 },
		canMonitorDsr,
	);
	const publishedProductsQuery = useQuery({
		...adminProductsQueryOptions({
			page: 1,
			limit: 1,
			status: "published",
			sort: "updated_desc",
		}),
		enabled: kpiAccess.canReadPublishedProducts,
	});

	const ordersPaidCount = ordersQuery.data?.tabCounts.paid ?? 0;
	const ordersPackingCount = ordersQuery.data?.tabCounts.packing ?? 0;
	const ordersShippedCount = ordersQuery.data?.tabCounts.shipped ?? 0;

	const inventoryOutOfStockCount =
		inventoryQuery.data?.summary.outOfStockCount ?? 0;
	const inventoryLowStockCount =
		inventoryQuery.data?.summary.lowStockCount ?? 0;

	const returnsRequestedCount = returnsQuery.data?.tabCounts.requested ?? 0;
	const returnsShippedBackCount =
		returnsQuery.data?.tabCounts.item_shipped_back ?? 0;

	const dsrSummary = dsrQueueQuery.data?.summary;
	const paidOrders = paidOrdersQuery.data?.items ?? [];
	const priorityStockAlerts = selectPriorityStockAlerts(
		inventoryQuery.data?.items ?? [],
		5,
	);
	const actionableReturns = returnsQueueQuery.data?.items ?? [];
	const urgentDsrTickets = dsrQueueQuery.data?.items.slice(0, 3) ?? [];

	const kpiCards: KpiCardConfig[] = [
		{
			id: "orders-processing",
			label: "Pesanan Siap Diproses",
			icon: Package,
			value: ordersPaidCount + ordersPackingCount,
			subtitle: formatOrdersProcessingSubtitle(
				ordersPaidCount,
				ordersPackingCount,
			),
			tone: ordersPaidCount + ordersPackingCount > 0 ? "info" : "neutral",
			isLoading: ordersQuery.isLoading,
			isError: ordersQuery.isError,
			onRetry: () => void ordersQuery.refetch(),
			target: { to: "/admin/orders", search: { status: "paid" } },
		},
		{
			id: "inventory-alerts",
			label: "Peringatan Stok SKU",
			icon: Boxes,
			value: inventoryOutOfStockCount + inventoryLowStockCount,
			subtitle: formatInventoryKpiSubtitle(
				inventoryOutOfStockCount,
				inventoryLowStockCount,
			),
			tone: getInventoryKpiTone(
				inventoryOutOfStockCount,
				inventoryLowStockCount,
			),
			isLoading: inventoryQuery.isLoading,
			isError: inventoryQuery.isError,
			onRetry: () => void inventoryQuery.refetch(),
			target: { to: "/admin/inventory", search: { stockStatus: "low_stock" } },
		},
	];

	if (kpiAccess.canReadReturns) {
		kpiCards.push({
			id: "returns-qc",
			label: "Antrean Retur & QC",
			icon: Headphones,
			value: returnsRequestedCount + returnsShippedBackCount,
			subtitle: formatReturnsKpiSubtitle(
				returnsRequestedCount,
				returnsShippedBackCount,
			),
			tone:
				returnsRequestedCount + returnsShippedBackCount > 0
					? "warning"
					: "neutral",
			isLoading: returnsQuery.isLoading,
			isError: returnsQuery.isError,
			onRetry: () => void returnsQuery.refetch(),
			target: {
				to: "/admin/returns",
				search: { tab: getReturnsTargetTab(activeRole) },
			},
		});
	}

	if (canMonitorDsr) {
		kpiCards.push({
			id: "privacy-sla",
			label: "SLA Privasi UU PDP",
			icon: ShieldCheck,
			value: dsrSummary?.totalActive ?? 0,
			subtitle: dsrSummary
				? formatDsrKpiSubtitle(dsrSummary)
				: "Memantau SLA 72 jam kalender",
			tone: dsrSummary
				? getDsrKpiTone(dsrSummary.warning24hCount, dsrSummary.breachedCount)
				: "neutral",
			isLoading: dsrQueueQuery.isLoading,
			isError: dsrQueueQuery.isError,
			onRetry: () => void dsrQueueQuery.refetch(),
			target: { to: "/admin/privacy" },
		});
	} else if (kpiAccess.canReadPublishedProducts) {
		kpiCards.push({
			id: "published-catalog",
			label: "Katalog Produk Published",
			icon: Store,
			value: publishedProductsQuery.data?.pagination.total ?? 0,
			subtitle: "Produk aktif tayang di storefront",
			tone: "neutral",
			isLoading: publishedProductsQuery.isLoading,
			isError: publishedProductsQuery.isError,
			onRetry: () => void publishedProductsQuery.refetch(),
			target: { to: "/admin/products", search: { status: "published" } },
		});
	} else if (activeRole === "warehouse_staff") {
		kpiCards.push({
			id: "orders-shipped",
			label: "Pesanan Dalam Pengiriman",
			icon: Truck,
			value: ordersShippedCount,
			subtitle: "Paket dalam perjalanan ke pelanggan",
			tone: "neutral",
			isLoading: ordersQuery.isLoading,
			isError: ordersQuery.isError,
			onRetry: () => void ordersQuery.refetch(),
			target: { to: "/admin/orders", search: { status: "shipped" } },
		});
	}

	return (
		<div className="space-y-8">
			{/* Operational Header & Quick Actions */}
			<div className="space-y-4 border-b border-border pb-6">
				<div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
					<div>
						<h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
							Pusat Operasional Noctura
						</h1>
						<p className="text-sm text-muted-foreground mt-1">
							Ringkasan operasional harian katalog produk, pemantauan stok
							gudang, pemenuhan pesanan, dan layanan pelanggan.
						</p>
					</div>
					<div className="flex flex-wrap items-center gap-3 sm:justify-end">
						<div className="text-left sm:text-right">
							<p className="text-xs font-medium text-foreground">
								{getUserDisplayName(user)}
							</p>
							<p className="text-[11px] text-muted-foreground">{user.email}</p>
						</div>
						<Badge
							variant="default"
							className="text-xs uppercase tracking-wider font-mono"
						>
							{getRoleDisplayLabel(role)}
						</Badge>
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<span className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground mr-1">
						Aksi Cepat:
					</span>
					{staffAccessById.has("orders") && (
						<Button asChild variant="outline" size="sm">
							<Link to="/admin/orders" search={{ status: "paid" }}>
								<Package className="h-3.5 w-3.5" />
								<span>Pesanan Siap Kemas</span>
							</Link>
						</Button>
					)}
					{staffAccessById.has("inventory") && (
						<Button asChild variant="outline" size="sm">
							<Link to="/admin/inventory" search={{ stockStatus: "low_stock" }}>
								<Boxes className="h-3.5 w-3.5" />
								<span>Stok Menipis</span>
							</Link>
						</Button>
					)}
					{staffAccessById.get("returns") === "full" && (
						<Button asChild variant="outline" size="sm">
							<Link
								to="/admin/returns"
								search={{
									tab:
										role === "warehouse_staff"
											? "item_shipped_back"
											: "requested",
								}}
							>
								<Headphones className="h-3.5 w-3.5" />
								<span>Antrean Retur &amp; QC</span>
							</Link>
						</Button>
					)}
					{staffAccessById.get("products") === "full" && (
						<Button asChild variant="outline" size="sm">
							<Link to="/admin/products/new">
								<Plus className="h-3.5 w-3.5" />
								<span>Tambah Produk</span>
							</Link>
						</Button>
					)}
					{staffAccessById.has("privacy") && (
						<Button asChild variant="outline" size="sm">
							<Link to="/admin/privacy">
								<ShieldCheck className="h-3.5 w-3.5" />
								<span>Konsol Privasi DSR</span>
							</Link>
						</Button>
					)}
				</div>
			</div>

			{/* Live Role-Based Operational KPI Strip */}
			<section aria-label="Ringkasan KPI Operasional">
				<div
					className={cn(
						"grid grid-cols-1 sm:grid-cols-2 gap-4",
						kpiCards.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-4",
					)}
				>
					{kpiCards.map((card) => (
						<DashboardKpiCard key={card.id} card={card} />
					))}
				</div>
			</section>

			{/* Actionable Work Queues */}
			<section
				aria-label="Antrean Prioritas Harian"
				className="grid grid-cols-1 lg:grid-cols-2 gap-6"
			>
				{/* Panel 1: Orders Awaiting Packing */}
				<WorkQueueCard
					title="Pesanan Perlu Dikemas"
					description="Maks. 5 pesanan lunas terlama yang menunggu pengemasan gudang."
					headerAction={
						<Button asChild variant="outline" size="sm" className="h-8 px-3">
							<Link to="/admin/orders" search={{ status: "paid" }}>
								<span>Lihat Semua</span>
								<ArrowUpRight className="h-3.5 w-3.5" />
							</Link>
						</Button>
					}
					isLoading={paidOrdersQuery.isLoading}
					isError={paidOrdersQuery.isError}
					errorMessage="Gagal memuat antrean pesanan siap kemas."
					onRetry={() => void paidOrdersQuery.refetch()}
					isEmpty={paidOrders.length === 0}
					emptyState={
						<div className="space-y-2.5">
							<p className="text-xs text-muted-foreground">
								{ordersPackingCount > 0
									? `Tidak ada pesanan baru berstatus Paid. Saat ini ada ${ordersPackingCount} pesanan sedang dikemas.`
									: "Antrean kemas bersih. Semua pesanan lunas telah diproses."}
							</p>
							<Button
								asChild
								variant="outline"
								size="sm"
								className="h-8 px-3 text-xs"
							>
								<Link
									to="/admin/orders"
									search={{
										status: ordersPackingCount > 0 ? "packing" : "all",
									}}
								>
									<span>
										{ordersPackingCount > 0
											? "Lihat Pesanan Packing"
											: "Buka Daftar Pesanan"}
									</span>
								</Link>
							</Button>
						</div>
					}
				>
					<div className="border border-border divide-y divide-border">
						{paidOrders.map((order) => (
							<div
								key={order.id}
								className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
							>
								<div className="min-w-0 space-y-0.5">
									<div className="flex flex-wrap items-center gap-2">
										<span className="font-mono text-xs font-medium text-foreground">
											{order.orderNumber}
										</span>
										<span className="text-xs text-muted-foreground truncate">
											{order.customerName}
										</span>
									</div>
									<p className="text-[11px] text-muted-foreground tabular-nums">
										{order.totalUnits} unit · {formatIdr(order.grandTotalIdr)}
									</p>
								</div>
								<div className="flex items-center gap-2 shrink-0">
									<OrderStatusBadge orderStatus={order.orderStatus} size="sm" />
									<Button
										asChild
										variant="outline"
										size="sm"
										className="h-7 px-2.5 text-[11px]"
									>
										<Link to="/admin/orders/$id" params={{ id: order.id }}>
											Detail
										</Link>
									</Button>
								</div>
							</div>
						))}
					</div>
				</WorkQueueCard>

				{/* Panel 2: Out-of-Stock & Low-Stock SKU Alerts */}
				<WorkQueueCard
					title="Peringatan Stok Habis & Menipis"
					description="Maks. 5 SKU prioritas dengan stok siap jual terkecil (< 5 unit)."
					headerAction={
						<Button asChild variant="outline" size="sm" className="h-8 px-3">
							<Link to="/admin/inventory" search={{ stockStatus: "low_stock" }}>
								<span>Lihat Semua</span>
								<ArrowUpRight className="h-3.5 w-3.5" />
							</Link>
						</Button>
					}
					isLoading={inventoryQuery.isLoading}
					isError={inventoryQuery.isError}
					errorMessage="Gagal memuat peringatan stok SKU."
					onRetry={() => void inventoryQuery.refetch()}
					isEmpty={priorityStockAlerts.length === 0}
					emptyState={
						<p className="text-xs text-muted-foreground">
							Seluruh stok varian berada pada batas aman (≥ 5 unit siap jual).
						</p>
					}
				>
					<div className="border border-border divide-y divide-border">
						{priorityStockAlerts.map((item) => {
							const isOutOfStock =
								getStockAvailabilityStatus(item.availableQuantity) ===
								"out_of_stock";
							return (
								<div
									key={item.id}
									className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
								>
									<div className="min-w-0 space-y-0.5">
										<div className="flex flex-wrap items-center gap-2">
											<span className="font-mono text-xs font-medium text-foreground">
												{item.sku}
											</span>
											<span className="text-xs text-foreground truncate">
												{item.productName}
											</span>
										</div>
										<p className="text-[11px] text-muted-foreground tabular-nums">
											{item.colorName} · {item.sizeLabel} · Tersedia:{" "}
											{item.availableQuantity} · Reservasi:{" "}
											{item.reservedQuantity}
										</p>
									</div>
									<div className="flex items-center gap-2 shrink-0">
										<Badge
											variant={isOutOfStock ? "danger" : "warning"}
											size="sm"
										>
											{isOutOfStock ? "Habis" : "Menipis"}
										</Badge>
										<Button
											asChild
											variant="outline"
											size="sm"
											className="h-7 px-2.5 text-[11px]"
										>
											<Link
												to="/admin/inventory"
												search={{
													stockStatus: isOutOfStock
														? "out_of_stock"
														: "low_stock",
													search: item.sku,
												}}
											>
												Kelola Stok
											</Link>
										</Button>
									</div>
								</div>
							);
						})}
					</div>
				</WorkQueueCard>

				{/* Panel 3a: Active RMA Tickets (admin, cs_staff, warehouse_staff) */}
				{kpiAccess.canReadReturns && (
					<WorkQueueCard
						className={!canMonitorDsr ? "lg:col-span-2" : undefined}
						title={
							activeRole === "warehouse_staff"
								? "Antrean RMA Siap QC Gudang"
								: "Antrean Tiket RMA Aktif"
						}
						description={
							activeRole === "warehouse_staff"
								? "Maks. 5 paket retur yang telah tiba dan siap diperiksa tim gudang."
								: "Maks. 5 pengajuan retur terlama yang menunggu review tim CS."
						}
						headerAction={
							<Button asChild variant="outline" size="sm" className="h-8 px-3">
								<Link to="/admin/returns" search={{ tab: returnsTargetTab }}>
									<span>Lihat Semua</span>
									<ArrowUpRight className="h-3.5 w-3.5" />
								</Link>
							</Button>
						}
						isLoading={returnsQueueQuery.isLoading}
						isError={returnsQueueQuery.isError}
						errorMessage="Gagal memuat antrean tiket RMA."
						onRetry={() => void returnsQueueQuery.refetch()}
						isEmpty={actionableReturns.length === 0}
						emptyState={
							<div className="space-y-2.5">
								<p className="text-xs text-muted-foreground">
									{activeRole === "admin" && returnsShippedBackCount > 0
										? `Tidak ada tiket menunggu review CS. Terdapat ${returnsShippedBackCount} paket retur siap QC gudang.`
										: activeRole === "warehouse_staff"
											? "Antrean QC gudang bersih. Belum ada paket retur yang tiba untuk diperiksa."
											: "Antrean review retur CS bersih. Tidak ada pengajuan menunggu."}
								</p>
								{activeRole === "admin" && returnsShippedBackCount > 0 && (
									<Button
										asChild
										variant="outline"
										size="sm"
										className="h-8 px-3 text-xs"
									>
										<Link
											to="/admin/returns"
											search={{ tab: "item_shipped_back" }}
										>
											<span>Lihat Antrean QC Gudang</span>
										</Link>
									</Button>
								)}
							</div>
						}
					>
						<div className="border border-border divide-y divide-border">
							{actionableReturns.map((ticket) => (
								<div
									key={ticket.id}
									className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
								>
									<div className="min-w-0 space-y-0.5">
										<div className="flex flex-wrap items-center gap-2">
											<span className="font-mono text-xs font-medium text-foreground">
												{ticket.rmaNumber}
											</span>
											<span className="text-xs text-muted-foreground truncate">
												{ticket.orderNumber ?? "—"} ·{" "}
												{getRmaRequestTypeLabel(ticket.requestType)}
											</span>
										</div>
										<p className="text-[11px] text-muted-foreground truncate">
											{ticket.orderItem
												? `${ticket.orderItem.productNameSnapshot} (${ticket.orderItem.colorSnapshot} · ${ticket.orderItem.sizeSnapshot})`
												: "Detail item pengajuan retur"}
										</p>
									</div>
									<div className="flex items-center gap-2 shrink-0">
										<RmaStatusBadge
											status={ticket.status}
											className="px-1.5 py-0.5 text-[10px]"
										/>
										<Button
											asChild
											variant="outline"
											size="sm"
											className="h-7 px-2.5 text-[11px]"
										>
											<Link to="/admin/returns/$id" params={{ id: ticket.id }}>
												Detail
											</Link>
										</Button>
									</div>
								</div>
							))}
						</div>
					</WorkQueueCard>
				)}

				{/* Panel 3b: UU PDP 72-Hour SLA Summary (admin & cs_staff) */}
				{canMonitorDsr && (
					<WorkQueueCard
						title="Ringkasan SLA Privasi UU PDP (72 Jam)"
						description="Pantauan ringkas tiket DSR aktif dan batas waktu penyelesaian."
						headerAction={
							<Button asChild variant="outline" size="sm" className="h-8 px-3">
								<Link to="/admin/privacy">
									<ShieldCheck className="h-3.5 w-3.5" />
									<span>Buka Konsol DSR</span>
								</Link>
							</Button>
						}
						isLoading={dsrQueueQuery.isLoading}
						isError={dsrQueueQuery.isError}
						errorMessage="Gagal memuat ringkasan SLA DSR UU PDP."
						onRetry={() => void dsrQueueQuery.refetch()}
					>
						{dsrSummary && (
							<div className="space-y-3">
								<div className="grid grid-cols-3 divide-x divide-border border border-border bg-muted/20">
									<div className="p-3">
										<p className="text-[11px] uppercase tracking-wider text-muted-foreground">
											Aktif
										</p>
										<p className="font-mono tabular-nums text-lg font-semibold mt-0.5 text-foreground">
											{dsrSummary.totalActive}
										</p>
									</div>
									<div className="p-3">
										<p className="text-[11px] uppercase tracking-wider text-muted-foreground">
											Urgent H-24j
										</p>
										<p
											className={cn(
												"font-mono tabular-nums text-lg font-semibold mt-0.5",
												dsrSummary.warning24hCount > 0
													? "text-amber-700 dark:text-amber-400"
													: "text-foreground",
											)}
										>
											{dsrSummary.warning24hCount}
										</p>
									</div>
									<div className="p-3">
										<p className="text-[11px] uppercase tracking-wider text-muted-foreground">
											SLA Terlewati
										</p>
										<p
											className={cn(
												"font-mono tabular-nums text-lg font-semibold mt-0.5",
												dsrSummary.breachedCount > 0
													? "text-destructive"
													: "text-foreground",
											)}
										>
											{dsrSummary.breachedCount}
										</p>
									</div>
								</div>

								{urgentDsrTickets.length === 0 ? (
									<div className="border border-dashed border-border p-4 text-center">
										<p className="text-xs text-muted-foreground">
											Tidak ada tiket DSR aktif dalam antrean saat ini.
										</p>
									</div>
								) : (
									<div className="border border-border divide-y divide-border">
										{urgentDsrTickets.map((ticket) => (
											<div
												key={ticket.id}
												className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
											>
												<div className="min-w-0 space-y-0.5">
													<p className="text-xs font-medium text-foreground truncate">
														{ticket.requestType
															.replace(/_/g, " ")
															.toUpperCase()}{" "}
														·{" "}
														{ticket.userEmail ?? ticket.userId ?? "Anonymized"}
													</p>
													<p className="text-[11px] text-muted-foreground">
														Status: {ticket.status}
													</p>
												</div>
												<Badge
													variant={
														ticket.slaState === "breached"
															? "danger"
															: ticket.slaState === "warning_24h"
																? "warning"
																: "outline"
													}
													size="sm"
													className="font-mono tabular-nums gap-1 shrink-0 self-start sm:self-auto"
												>
													<Clock className="h-3 w-3 shrink-0" />
													<span>
														{formatDsrRemainingLabel(
															ticket.remainingHours,
															ticket.slaState,
														)}
													</span>
												</Badge>
											</div>
										))}
									</div>
								)}
							</div>
						)}
					</WorkQueueCard>
				)}
			</section>
		</div>
	);
}

type KpiLinkTarget =
	| { to: "/admin/orders"; search: { status: "paid" | "shipped" } }
	| { to: "/admin/inventory"; search: { stockStatus: "low_stock" } }
	| { to: "/admin/returns"; search: { tab: "requested" | "item_shipped_back" } }
	| { to: "/admin/privacy" }
	| { to: "/admin/products"; search: { status: "published" } };

interface KpiCardConfig {
	id: string;
	label: string;
	icon: LucideIcon;
	value: number;
	subtitle: string;
	tone: KpiTone;
	isLoading: boolean;
	isError: boolean;
	onRetry: () => void;
	target: KpiLinkTarget;
}

const KPI_TONE_STYLES: Record<
	KpiTone,
	{
		container: string;
		label: string;
		value: string;
		subtitle: string;
	}
> = {
	neutral: {
		container: "border-border bg-card hover:border-foreground/40",
		label: "text-muted-foreground",
		value: "text-foreground",
		subtitle: "text-muted-foreground",
	},
	info: {
		container: "border-blue-500/35 bg-blue-500/5 hover:border-blue-500/65",
		label: "text-blue-700 dark:text-blue-400",
		value: "text-blue-700 dark:text-blue-400",
		subtitle: "text-blue-700/80 dark:text-blue-400/80",
	},
	warning: {
		container: "border-amber-500/40 bg-amber-500/5 hover:border-amber-500/70",
		label: "text-amber-700 dark:text-amber-400",
		value: "text-amber-700 dark:text-amber-400",
		subtitle: "text-amber-700/80 dark:text-amber-400/80",
	},
	danger: {
		container:
			"border-destructive/45 bg-destructive/5 hover:border-destructive/75",
		label: "text-destructive",
		value: "text-destructive",
		subtitle: "text-destructive/85",
	},
};

function KpiCardLink({
	target,
	className,
	children,
}: {
	target: KpiLinkTarget;
	className: string;
	children: ReactNode;
}) {
	switch (target.to) {
		case "/admin/orders":
			return (
				<Link to="/admin/orders" search={target.search} className={className}>
					{children}
				</Link>
			);
		case "/admin/inventory":
			return (
				<Link
					to="/admin/inventory"
					search={target.search}
					className={className}
				>
					{children}
				</Link>
			);
		case "/admin/returns":
			return (
				<Link to="/admin/returns" search={target.search} className={className}>
					{children}
				</Link>
			);
		case "/admin/products":
			return (
				<Link to="/admin/products" search={target.search} className={className}>
					{children}
				</Link>
			);
		case "/admin/privacy":
			return (
				<Link to="/admin/privacy" className={className}>
					{children}
				</Link>
			);
	}
}

function DashboardKpiCard({ card }: { card: KpiCardConfig }) {
	const Icon = card.icon;
	const tone = KPI_TONE_STYLES[card.tone];

	if (card.isError) {
		return (
			<div className="border border-destructive/40 bg-destructive/5 p-4 min-h-31 flex flex-col justify-between gap-3">
				<div className="flex items-center justify-between gap-2 text-destructive">
					<span className="text-[11px] font-medium uppercase tracking-wider">
						{card.label}
					</span>
					<Icon className="h-3.5 w-3.5 shrink-0" />
				</div>
				<div className="space-y-2">
					<p className="text-xs text-destructive/90">
						Gagal memuat metrik live.
					</p>
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={card.onRetry}
						className="h-7 px-2.5 text-[11px]"
					>
						<RefreshCw className="h-3 w-3" />
						<span>Muat ulang</span>
					</Button>
				</div>
			</div>
		);
	}

	return (
		<KpiCardLink
			target={card.target}
			className={cn(
				"group border p-4 min-h-31 flex flex-col justify-between transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
				card.isLoading
					? "border-border bg-card hover:border-border"
					: tone.container,
			)}
		>
			<div
				className={cn(
					"flex items-center justify-between gap-2",
					card.isLoading ? "text-muted-foreground" : tone.label,
				)}
			>
				<span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider">
					<Icon className="h-3.5 w-3.5 shrink-0" />
					<span>{card.label}</span>
				</span>
				<ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-60 transition-transform duration-150 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
			</div>

			{card.isLoading ? (
				<div className="mt-3 space-y-2" aria-busy="true">
					<div className="h-8 w-16 bg-muted animate-pulse" />
					<div className="h-3.5 w-40 bg-muted animate-pulse" />
				</div>
			) : (
				<div className="mt-3">
					<p
						className={cn(
							"font-mono tabular-nums text-2xl sm:text-3xl font-semibold tracking-tight leading-none",
							tone.value,
						)}
					>
						{card.value}
					</p>
					<p className={cn("text-xs mt-2 leading-snug", tone.subtitle)}>
						{card.subtitle}
					</p>
				</div>
			)}
		</KpiCardLink>
	);
}

interface WorkQueueCardProps {
	title: string;
	description: string;
	headerAction: ReactNode;
	isLoading: boolean;
	isError: boolean;
	errorMessage: string;
	onRetry: () => void;
	isEmpty?: boolean;
	emptyState?: ReactNode;
	className?: string;
	children: ReactNode;
}

function WorkQueueCard({
	title,
	description,
	headerAction,
	isLoading,
	isError,
	errorMessage,
	onRetry,
	isEmpty = false,
	emptyState,
	className,
	children,
}: WorkQueueCardProps) {
	return (
		<Card className={cn("border border-border bg-card p-4 sm:p-5", className)}>
			<CardHeader className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
				<div className="space-y-1">
					<CardTitle className="text-base font-semibold tracking-tight">
						{title}
					</CardTitle>
					<CardDescription>{description}</CardDescription>
				</div>
				<div className="shrink-0 self-start">{headerAction}</div>
			</CardHeader>
			<CardContent className="pt-4">
				{isLoading ? (
					<div
						className="border border-border divide-y divide-border"
						aria-busy="true"
					>
						<div className="p-3 space-y-2">
							<div className="h-4 w-44 bg-muted animate-pulse" />
							<div className="h-3 w-64 bg-muted animate-pulse" />
						</div>
						<div className="p-3 space-y-2">
							<div className="h-4 w-40 bg-muted animate-pulse" />
							<div className="h-3 w-56 bg-muted animate-pulse" />
						</div>
						<div className="p-3 space-y-2">
							<div className="h-4 w-48 bg-muted animate-pulse" />
							<div className="h-3 w-52 bg-muted animate-pulse" />
						</div>
					</div>
				) : isError ? (
					<div className="border border-destructive/40 bg-destructive/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
						<p className="text-xs text-destructive/90">{errorMessage}</p>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={onRetry}
							className="h-7 px-2.5 text-[11px] shrink-0 self-start sm:self-auto"
						>
							<RefreshCw className="h-3 w-3" />
							<span>Muat ulang</span>
						</Button>
					</div>
				) : isEmpty ? (
					<div className="border border-dashed border-border p-5 text-center">
						{emptyState}
					</div>
				) : (
					children
				)}
			</CardContent>
		</Card>
	);
}
