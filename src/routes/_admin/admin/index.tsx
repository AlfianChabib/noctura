import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouteContext } from "@tanstack/react-router";
import {
	AlertTriangle,
	ArrowUpRight,
	Boxes,
	Clock,
	Headphones,
	type LucideIcon,
	Package,
	Plus,
	RefreshCw,
	ShieldAlert,
	ShieldCheck,
	Store,
	Truck,
	UserX,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { getUserDisplayName } from "@/components/catalog/storefront-user-menu";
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
	formatInventoryKpiSubtitle,
	formatOrdersProcessingSubtitle,
	formatReturnsKpiSubtitle,
	getDashboardKpiAccess,
	getDsrKpiTone,
	getInventoryKpiTone,
	getReturnsTargetTab,
	type KpiTone,
} from "@/lib/admin/dashboard-kpi";
import { adminProductsQueryOptions } from "@/lib/queries/admin-catalog";
import { adminInventoryQueryOptions } from "@/lib/queries/admin-inventory";
import { adminOrdersQueryOptions } from "@/lib/queries/admin-orders";
import { adminReturnsQueryOptions } from "@/lib/queries/admin-refunds";
import {
	useAdminDsrQueueQuery,
	useAnonymizeByDsrMutation,
	useCheckDsrEscalationsMutation,
	useMaskExpiredOrdersMutation,
	useUpdateAdminDsrStatusMutation,
} from "@/lib/queries/privacy";
import {
	getRoleDisplayLabel,
	getRoleNavigationConfig,
} from "@/lib/role-navigation";
import { cn } from "@/lib/utils";
import { toastActions } from "@/store/toast.store";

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
	const inventoryQuery = useQuery({
		...adminInventoryQueryOptions({
			page: 1,
			limit: 5,
			stockStatus: "low_stock",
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
	const escalationMutation = useCheckDsrEscalationsMutation();
	const updateDsrMutation = useUpdateAdminDsrStatusMutation();
	const anonymizeByDsrMutation = useAnonymizeByDsrMutation();
	const maskExpiredOrdersMutation = useMaskExpiredOrdersMutation();
	const [confirmAnonymizeId, setConfirmAnonymizeId] = useState<string | null>(
		null,
	);

	const handleRunEscalationSweep = async () => {
		try {
			const res = await escalationMutation.mutateAsync();
			toastActions.success(
				"Pemeriksaan SLA H-24 Jam Selesai",
				`${res.eligibleCount} tiket dalam jendela eskalasi (${res.escalatedCount} notifikasi dikirim).`,
			);
		} catch (err) {
			toastActions.error(
				"Gagal Memeriksa Eskalasi DSR",
				err instanceof Error ? err.message : "Terjadi kesalahan.",
			);
		}
	};

	const handleRunMaskExpiredSweep = async () => {
		try {
			const res = await maskExpiredOrdersMutation.mutateAsync({
				dryRun: false,
			});
			toastActions.success(
				"Masking Pesanan Pasca-H+7 Selesai",
				`${res.maskedCount} dari ${res.scannedCount} pesanan unlinked telah di-masking.`,
			);
		} catch (err) {
			toastActions.error(
				"Gagal Masking Pesanan Historis",
				err instanceof Error ? err.message : "Terjadi kesalahan.",
			);
		}
	};

	const handleUpdateDsrStatus = async (
		dsrId: string,
		status: "in_progress" | "completed" | "rejected",
	) => {
		try {
			await updateDsrMutation.mutateAsync({
				dsrId,
				payload: { status },
			});
			toastActions.success(
				"Status Tiket DSR Diperbarui",
				`Tiket berhasil diubah ke status ${status}.`,
			);
		} catch (err) {
			toastActions.error(
				"Gagal Memperbarui Status DSR",
				err instanceof Error ? err.message : "Terjadi kesalahan.",
			);
		}
	};

	const handleConfirmAnonymize = async (dsrId: string) => {
		try {
			const res = await anonymizeByDsrMutation.mutateAsync({ dsrId });
			setConfirmAnonymizeId(null);
			toastActions.success(
				"Anonimisasi Akun Selesai (UU PDP & UU KUP)",
				`Akun dipseudonimisasi ke ${res.anonymizedEmail}. ${res.audit.unlinkedOrdersCount} pesanan diputus tautan (${res.audit.maskedOrdersCount} di-masking pasca-H+7).`,
			);
		} catch (err) {
			toastActions.error(
				"Gagal Mengeksekusi Anonimisasi Akun",
				err instanceof Error ? err.message : "Terjadi kesalahan.",
			);
		}
	};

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

			{canMonitorDsr && (
				<Card className="rounded-none border-border">
					<CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
						<div>
							<CardTitle className="text-base uppercase tracking-wider font-sans">
								Antrean Hak Subjek Data (SLA 72 Jam Kalender)
							</CardTitle>
							<CardDescription className="text-xs">
								Pemantauan tiket DSR aktif &amp; peringatan eskalasi H-24 jam
							</CardDescription>
						</div>
						<div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
							<Button
								asChild
								variant="outline"
								size="sm"
								className="rounded-none text-xs uppercase tracking-wider"
							>
								<Link to="/admin/privacy">
									<ShieldCheck className="h-3.5 w-3.5 mr-1.5" />
									<span>Buka Konsol DSR Lengkap</span>
								</Link>
							</Button>
							{role === "admin" && (
								<>
									<Button
										type="button"
										variant="outline"
										size="sm"
										disabled={maskExpiredOrdersMutation.isPending}
										onClick={() => void handleRunMaskExpiredSweep()}
										className="rounded-none text-xs uppercase tracking-wider"
									>
										<ShieldAlert className="h-3.5 w-3.5 mr-1.5" />
										<span>Masking Order Pasca-H+7</span>
									</Button>
									<Button
										type="button"
										variant="outline"
										size="sm"
										disabled={escalationMutation.isPending}
										onClick={() => void handleRunEscalationSweep()}
										className="rounded-none text-xs uppercase tracking-wider"
									>
										<AlertTriangle className="h-3.5 w-3.5 mr-1.5" />
										<span>Cek Eskalasi H-24j</span>
									</Button>
								</>
							)}
						</div>
					</CardHeader>
					<CardContent className="space-y-4 text-xs">
						{dsrQueueQuery.isLoading ? (
							<p className="text-muted-foreground">Memuat antrean DSR...</p>
						) : dsrQueueQuery.data ? (
							<>
								<div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
									<div className="border border-border p-3">
										<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
											Aktif
										</p>
										<p className="font-mono text-lg font-semibold mt-1">
											{dsrQueueQuery.data.summary.totalActive}
										</p>
									</div>
									<div className="border border-border p-3">
										<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
											Aman (&gt;24j)
										</p>
										<p className="font-mono text-lg font-semibold mt-1">
											{dsrQueueQuery.data.summary.healthyCount}
										</p>
									</div>
									<div className="border border-amber-500/40 bg-amber-500/5 p-3">
										<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
											Urgent (H-24j)
										</p>
										<p className="font-mono text-lg font-semibold mt-1 text-amber-600 dark:text-amber-400">
											{dsrQueueQuery.data.summary.warning24hCount}
										</p>
									</div>
									<div className="border border-destructive/40 bg-destructive/5 p-3">
										<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
											SLA Terlewati
										</p>
										<p className="font-mono text-lg font-semibold mt-1 text-destructive">
											{dsrQueueQuery.data.summary.breachedCount}
										</p>
									</div>
								</div>

								{dsrQueueQuery.data.items.length === 0 ? (
									<p className="text-muted-foreground border border-dashed border-border p-4 text-center">
										Tidak ada tiket DSR aktif dalam antrean saat ini.
									</p>
								) : (
									<div className="border border-border divide-y divide-border">
										{dsrQueueQuery.data.items.map((ticket) => (
											<div
												key={ticket.id}
												className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
											>
												<div className="space-y-0.5">
													<p className="font-medium text-foreground">
														{ticket.requestType.toUpperCase()} ·{" "}
														{ticket.userEmail ?? ticket.userId ?? "Anonymized"}
													</p>
													<p className="font-mono text-[10px] text-muted-foreground">
														Status: {ticket.status} · Batas:{" "}
														{new Date(ticket.deadlineAt).toLocaleString(
															"id-ID",
														)}
													</p>
												</div>
												<div className="flex flex-wrap items-center gap-2">
													<Badge
														variant={
															ticket.slaState === "breached"
																? "danger"
																: ticket.slaState === "warning_24h"
																	? "warning"
																	: "outline"
														}
														className="font-mono text-[10px] uppercase gap-1"
													>
														<Clock className="h-3 w-3" />
														<span>Sisa {ticket.remainingHours} jam</span>
													</Badge>

													{ticket.status === "submitted" && (
														<Button
															type="button"
															variant="outline"
															size="sm"
															disabled={updateDsrMutation.isPending}
															onClick={() =>
																void handleUpdateDsrStatus(
																	ticket.id,
																	"in_progress",
																)
															}
															className="rounded-none h-7 text-[10px] uppercase tracking-wider"
														>
															Proses
														</Button>
													)}

													{ticket.requestType !== "erasure" && (
														<Button
															type="button"
															variant="outline"
															size="sm"
															disabled={updateDsrMutation.isPending}
															onClick={() =>
																void handleUpdateDsrStatus(
																	ticket.id,
																	"completed",
																)
															}
															className="rounded-none h-7 text-[10px] uppercase tracking-wider"
														>
															Selesaikan
														</Button>
													)}

													{role === "admin" &&
														ticket.requestType === "erasure" &&
														ticket.userId &&
														(confirmAnonymizeId === ticket.id ? (
															<div className="flex items-center gap-1.5">
																<Button
																	type="button"
																	variant="outline"
																	size="sm"
																	disabled={anonymizeByDsrMutation.isPending}
																	onClick={() =>
																		void handleConfirmAnonymize(ticket.id)
																	}
																	className="rounded-none h-7 text-[10px] uppercase tracking-wider border-destructive bg-destructive text-destructive-foreground hover:bg-destructive/90"
																>
																	<UserX className="h-3 w-3 mr-1" />
																	<span>Konfirmasi Anonimisasi</span>
																</Button>
																<Button
																	type="button"
																	variant="ghost"
																	size="sm"
																	onClick={() => setConfirmAnonymizeId(null)}
																	className="rounded-none h-7 text-[10px] uppercase tracking-wider"
																>
																	Batal
																</Button>
															</div>
														) : (
															<Button
																type="button"
																variant="outline"
																size="sm"
																onClick={() => setConfirmAnonymizeId(ticket.id)}
																className="rounded-none h-7 text-[10px] uppercase tracking-wider border-destructive/50 text-destructive hover:bg-destructive hover:text-destructive-foreground"
															>
																<UserX className="h-3 w-3 mr-1" />
																<span>Anonimkan Akun</span>
															</Button>
														))}
												</div>
											</div>
										))}
									</div>
								)}
							</>
						) : null}
					</CardContent>
				</Card>
			)}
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
