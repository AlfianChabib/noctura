import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouteContext } from "@tanstack/react-router";
import {
	createColumnHelper,
	flexRender,
	type PaginationState,
	rowPaginationFeature,
	rowSortingFeature,
	type SortingState,
	tableFeatures,
	useTable,
} from "@tanstack/react-table";
import {
	ArrowUpDown,
	Boxes,
	ChevronLeft,
	ChevronRight,
	Eye,
	Package,
	PackageCheck,
	RefreshCw,
	Search,
	Truck,
} from "lucide-react";
import { debounce, useQueryStates } from "nuqs";
import { useCallback, useMemo, useState } from "react";
import { InputAwbDialog } from "@/components/admin/input-awb-dialog";
import { OrderStatusBadge } from "@/components/orders/order-status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { formatIdr } from "@/lib/format";
import {
	adminOrdersSearchParsers,
	toAdminOrdersFilter,
	validateAdminOrdersSearch,
} from "@/lib/params/admin-orders";
import {
	type AdminOrderRow,
	adminOrdersQueryOptions,
	useStartOrderPackingMutation,
} from "@/lib/queries/admin-orders";
import { cn } from "@/lib/utils";
import {
	ADMIN_ORDER_STATUS_TABS,
	type AdminOrderSortOption,
	type AdminOrderStatusTab,
} from "@/shared/schemas/orders";
import { toastActions } from "@/store/toast.store";

const adminOrdersTableFeatures = tableFeatures({
	rowSortingFeature,
	rowPaginationFeature,
});

const columnHelper = createColumnHelper<
	typeof adminOrdersTableFeatures,
	AdminOrderRow
>();

const ADMIN_ORDER_TAB_LABELS: Record<AdminOrderStatusTab, string> = {
	all: "Semua",
	paid: "Perlu Dikemas (Paid)",
	packing: "Sedang Dikemas (Packing)",
	shipped: "Dalam Pengiriman (Shipped)",
	completed: "Selesai",
	cancelled: "Dibatalkan",
};

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	dateStyle: "medium",
	timeStyle: "short",
});

function formatTimestamp(iso: string | null | undefined): string {
	if (!iso) return "—";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "—";
	return DATE_TIME_FORMATTER.format(parsed);
}

function sortToTableSorting(sort: AdminOrderSortOption): SortingState {
	switch (sort) {
		case "created_asc":
			return [{ id: "createdAt", desc: false }];
		case "paid_desc":
			return [{ id: "paidAt", desc: true }];
		case "paid_asc":
			return [{ id: "paidAt", desc: false }];
		case "grand_total_desc":
			return [{ id: "grandTotalIdr", desc: true }];
		case "grand_total_asc":
			return [{ id: "grandTotalIdr", desc: false }];
		case "order_number_asc":
			return [{ id: "orderNumber", desc: false }];
		case "order_number_desc":
			return [{ id: "orderNumber", desc: true }];
		default:
			return [{ id: "createdAt", desc: true }];
	}
}

function tableSortingToApiSort(sorting: SortingState): AdminOrderSortOption {
	const first = sorting[0];
	if (!first) return "created_desc";
	if (first.id === "orderNumber") {
		return first.desc ? "order_number_desc" : "order_number_asc";
	}
	if (first.id === "paidAt") {
		return first.desc ? "paid_desc" : "paid_asc";
	}
	if (first.id === "grandTotalIdr") {
		return first.desc ? "grand_total_desc" : "grand_total_asc";
	}
	return first.desc ? "created_desc" : "created_asc";
}

export const Route = createFileRoute("/_admin/admin/orders/")({
	validateSearch: validateAdminOrdersSearch,
	loaderDeps: ({ search }) => ({ filter: toAdminOrdersFilter(search) }),
	loader: async ({ context, deps }) => {
		await context.queryClient.ensureQueryData(
			adminOrdersQueryOptions(deps.filter),
		);
	},
	component: AdminOrdersPage,
});

function AdminOrdersPage() {
	const { role } = useRouteContext({ from: "/_admin" });
	const { filter } = Route.useLoaderDeps();
	const canFulfillOrders = role === "admin" || role === "warehouse_staff";

	const [params, setParams] = useQueryStates(adminOrdersSearchParsers, {
		history: "replace",
	});

	const [shipTarget, setShipTarget] = useState<AdminOrderRow | null>(null);
	const [packingOrderId, setPackingOrderId] = useState<string | null>(null);
	const startPackingMutation = useStartOrderPackingMutation();

	const ordersQuery = useQuery({
		...adminOrdersQueryOptions(filter),
		placeholderData: keepPreviousData,
	});

	const data = useMemo(
		() => ordersQuery.data?.items ?? [],
		[ordersQuery.data?.items],
	);

	const tabCounts = ordersQuery.data?.tabCounts ?? {
		all: 0,
		paid: 0,
		packing: 0,
		shipped: 0,
		completed: 0,
		cancelled: 0,
	};

	const paginationMeta = ordersQuery.data?.pagination ?? {
		page: filter.page,
		limit: filter.limit,
		total: 0,
		totalPages: 1,
		hasNextPage: false,
		hasPrevPage: false,
	};

	const sortingState = useMemo(
		() => sortToTableSorting(filter.sort),
		[filter.sort],
	);

	const paginationState = useMemo<PaginationState>(
		() => ({
			pageIndex: Math.max(0, filter.page - 1),
			pageSize: filter.limit,
		}),
		[filter.page, filter.limit],
	);

	const handleStartPacking = useCallback(
		async (order: AdminOrderRow) => {
			setPackingOrderId(order.id);
			try {
				await startPackingMutation.mutateAsync(order.id);
				toastActions.success(
					`Pesanan ${order.orderNumber} Sedang Dikemas`,
					"Status diperbarui ke packing. Siap dicetak slip pengepakan dan diinput resi AWB.",
				);
			} catch (err) {
				toastActions.error(
					"Gagal Memulai Pengemasan",
					err instanceof Error ? err.message : "Terjadi kesalahan.",
				);
			} finally {
				setPackingOrderId(null);
			}
		},
		[startPackingMutation],
	);

	const columns = useMemo(
		() =>
			columnHelper.columns([
				columnHelper.accessor("orderNumber", {
					id: "orderNumber",
					header: "Nomor Pesanan",
					enableSorting: true,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="space-y-0.5 whitespace-nowrap">
								<Link
									to="/admin/orders/$id"
									params={{ id: item.id }}
									className="font-mono text-xs font-semibold text-foreground hover:underline"
								>
									{item.orderNumber}
								</Link>
								<p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
									Bayar: {item.paymentStatus}
								</p>
							</div>
						);
					},
				}),
				columnHelper.accessor("paidAt", {
					id: "paidAt",
					header: "Tanggal Pembayaran",
					enableSorting: true,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="space-y-0.5 whitespace-nowrap text-xs">
								<p className="font-mono tabular-nums text-foreground">
									{item.paidAt ? formatTimestamp(item.paidAt) : "Belum dibayar"}
								</p>
								<p className="font-mono tabular-nums text-[10px] text-muted-foreground">
									Order: {formatTimestamp(item.createdAt)}
								</p>
							</div>
						);
					},
				}),
				columnHelper.accessor("customerName", {
					id: "customerName",
					header: "Nama Pembeli",
					enableSorting: false,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="min-w-40 max-w-56">
								<p className="text-xs font-medium text-foreground truncate">
									{item.customerName}
								</p>
								<p className="text-[11px] text-muted-foreground truncate">
									{item.shippingAddressSnapshot.cityName} ·{" "}
									{item.customerEmailSnapshot}
								</p>
							</div>
						);
					},
				}),
				columnHelper.accessor("totalUnits", {
					id: "totalUnits",
					header: "Total Item",
					enableSorting: false,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="whitespace-nowrap font-mono tabular-nums text-xs">
								<span className="font-medium text-foreground">
									{item.totalUnits} pcs
								</span>
								<span className="text-muted-foreground">
									{" "}
									({item.items.length} SKU)
								</span>
							</div>
						);
					},
				}),
				columnHelper.display({
					id: "courier",
					header: "Kurir & Layanan",
					cell: ({ row }) => {
						const shipment = row.original.shipment;
						return (
							<div className="space-y-0.5 whitespace-nowrap text-xs">
								<p className="font-medium text-foreground">
									{shipment.courierCode.toUpperCase()} ·{" "}
									{shipment.courierService}
								</p>
								{shipment.awbNumber ? (
									<p className="font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
										AWB: {shipment.awbNumber}
									</p>
								) : (
									<p className="font-mono text-[10px] text-muted-foreground">
										{(shipment.chargeableWeightGrams / 1000).toFixed(2)} kg
									</p>
								)}
							</div>
						);
					},
				}),
				columnHelper.accessor("grandTotalIdr", {
					id: "grandTotalIdr",
					header: "Total Bayar",
					enableSorting: true,
					cell: ({ row }) => (
						<span className="font-mono tabular-nums text-xs font-semibold text-foreground whitespace-nowrap">
							{formatIdr(row.original.grandTotalIdr)}
						</span>
					),
				}),
				columnHelper.accessor("orderStatus", {
					id: "orderStatus",
					header: "Status",
					enableSorting: false,
					cell: ({ row }) => (
						<OrderStatusBadge
							orderStatus={row.original.orderStatus}
							size="sm"
						/>
					),
				}),
				columnHelper.display({
					id: "actions",
					header: () => <span className="sr-only">Aksi</span>,
					cell: ({ row }) => {
						const item = row.original;
						const isPackingThis =
							packingOrderId === item.id && startPackingMutation.isPending;

						return (
							<div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
								{canFulfillOrders && item.orderStatus === "paid" && (
									<Button
										type="button"
										variant="default"
										size="sm"
										disabled={isPackingThis}
										onClick={() => void handleStartPacking(item)}
										className="h-8 px-2.5 text-xs"
									>
										<Package className="h-3.5 w-3.5" />
										{isPackingThis ? "Memproses..." : "Mulai Kemas"}
									</Button>
								)}

								{canFulfillOrders && item.orderStatus === "packing" && (
									<Button
										type="button"
										variant="default"
										size="sm"
										onClick={() => setShipTarget(item)}
										className="h-8 px-2.5 text-xs"
									>
										<Truck className="h-3.5 w-3.5" />
										Input Resi
									</Button>
								)}

								<Button
									asChild
									type="button"
									variant="outline"
									size="sm"
									className="h-8 px-2.5 text-xs"
								>
									<Link to="/admin/orders/$id" params={{ id: item.id }}>
										<Eye className="h-3.5 w-3.5" />
										Rincian
									</Link>
								</Button>
							</div>
						);
					},
				}),
			]),
		[
			canFulfillOrders,
			handleStartPacking,
			packingOrderId,
			startPackingMutation.isPending,
		],
	);

	const table = useTable({
		features: adminOrdersTableFeatures,
		data,
		columns,
		getRowId: (row) => row.id,
		manualSorting: true,
		manualPagination: true,
		pageCount: paginationMeta.totalPages,
		rowCount: paginationMeta.total,
		state: {
			sorting: sortingState,
			pagination: paginationState,
		},
		onSortingChange: (updater) => {
			const nextSorting =
				typeof updater === "function" ? updater(sortingState) : updater;
			void setParams({
				sort: tableSortingToApiSort(nextSorting),
				page: 1,
			});
		},
		onPaginationChange: (updater) => {
			const nextPagination =
				typeof updater === "function" ? updater(paginationState) : updater;
			void setParams({
				page: nextPagination.pageIndex + 1,
				limit: nextPagination.pageSize,
			});
		},
	});

	return (
		<div className="space-y-6">
			{/* Page Header */}
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
				<div>
					<h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
						Order Management &amp; Warehouse Fulfillment
					</h1>
					<p className="text-sm text-muted-foreground mt-1">
						Antrean pengemasan gudang, pencetakan slip pengepakan, dan input
						nomor resi AWB pengiriman pelanggan.
					</p>
				</div>
				<div className="flex items-center gap-2">
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => void ordersQuery.refetch()}
						disabled={ordersQuery.isFetching}
					>
						<RefreshCw
							className={cn(
								"h-3.5 w-3.5",
								ordersQuery.isFetching && "animate-spin",
							)}
						/>
						Muat Ulang
					</Button>
					<Button size="sm" variant="outline" asChild>
						<Link to="/admin/inventory">
							<Boxes className="h-3.5 w-3.5" />
							Inventori SKU
						</Link>
					</Button>
				</div>
			</div>

			{/* Fulfillment Queue Summary Strip */}
			<div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
				<div className="border border-border bg-card p-4">
					<p className="text-[11px] uppercase tracking-wider text-muted-foreground">
						Total Pesanan
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1">
						{tabCounts.all}
					</p>
					<p className="text-xs text-muted-foreground mt-1">
						Seluruh riwayat transaksi
					</p>
				</div>

				<button
					type="button"
					onClick={() =>
						void setParams({
							status: params.status === "paid" ? "all" : "paid",
							page: 1,
						})
					}
					className={cn(
						"border text-left p-4 transition-colors",
						params.status === "paid"
							? "border-blue-500 bg-blue-500/10"
							: "border-blue-500/35 bg-blue-500/5 hover:bg-blue-500/10",
					)}
				>
					<p className="text-[11px] uppercase tracking-wider text-blue-700 dark:text-blue-400">
						Perlu Dikemas (Paid)
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1 text-blue-700 dark:text-blue-400">
						{tabCounts.paid}
					</p>
					<p className="text-xs text-blue-700/80 dark:text-blue-400/80 mt-1">
						Klik untuk filter antrean siap kemas
					</p>
				</button>

				<button
					type="button"
					onClick={() =>
						void setParams({
							status: params.status === "packing" ? "all" : "packing",
							page: 1,
						})
					}
					className={cn(
						"border text-left p-4 transition-colors",
						params.status === "packing"
							? "border-amber-500 bg-amber-500/10"
							: "border-amber-500/35 bg-amber-500/5 hover:bg-amber-500/10",
					)}
				>
					<p className="text-[11px] uppercase tracking-wider text-amber-700 dark:text-amber-400">
						Sedang Dikemas (Packing)
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1 text-amber-700 dark:text-amber-400">
						{tabCounts.packing}
					</p>
					<p className="text-xs text-amber-700/80 dark:text-amber-400/80 mt-1">
						Menunggu cetak slip &amp; input AWB
					</p>
				</button>

				<div className="border border-emerald-500/35 bg-emerald-500/5 p-4">
					<p className="text-[11px] uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
						Dalam Pengiriman
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1 text-emerald-700 dark:text-emerald-400">
						{tabCounts.shipped}
					</p>
					<p className="text-xs text-emerald-700/80 dark:text-emerald-400/80 mt-1 inline-flex items-center gap-1">
						<PackageCheck className="h-3.5 w-3.5" />
						{tabCounts.completed} selesai
					</p>
				</div>
			</div>

			{/* Status Tabs & Search Toolbar */}
			<div className="border border-border bg-card p-4 space-y-3">
				<div
					role="tablist"
					aria-label="Filter status pesanan gudang"
					className="flex flex-wrap items-center gap-2"
				>
					{ADMIN_ORDER_STATUS_TABS.map((tab) => {
						const active = params.status === tab;
						return (
							<Button
								key={tab}
								type="button"
								role="tab"
								aria-selected={active}
								size="sm"
								variant={active ? "default" : "outline"}
								onClick={() => void setParams({ status: tab, page: 1 })}
								className="h-9 px-3 text-xs gap-2"
							>
								<span>{ADMIN_ORDER_TAB_LABELS[tab]}</span>
								<Badge
									variant={active ? "secondary" : "muted"}
									size="sm"
									className="font-mono tabular-nums"
								>
									{tabCounts[tab]}
								</Badge>
							</Button>
						);
					})}
				</div>

				<div className="relative">
					<Search className="h-4 w-4 text-muted-foreground absolute left-3 top-3" />
					<Input
						value={params.search}
						onChange={(e) => {
							const nextSearch = e.target.value;
							void setParams(
								{ search: nextSearch, page: 1 },
								{ limitUrlUpdates: nextSearch ? debounce(300) : undefined },
							);
						}}
						placeholder="Cari nomor pesanan (INV-...), nama penerima, email, atau nomor resi AWB..."
						aria-label="Cari pesanan admin"
						className="pl-9"
					/>
				</div>
			</div>

			{!canFulfillOrders && (
				<div className="border border-border bg-secondary/30 px-4 py-2.5 text-xs text-muted-foreground">
					Mode hanya-baca: role{" "}
					<span className="font-mono text-foreground">{role}</span> dapat
					memantau daftar dan detail pesanan. Perubahan status pengemasan dan
					input resi AWB dibatasi untuk{" "}
					<span className="font-mono">warehouse_staff</span> dan{" "}
					<span className="font-mono">admin</span>.
				</div>
			)}

			{ordersQuery.isError && (
				<div
					role="alert"
					className="border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive"
				>
					{ordersQuery.error instanceof Error
						? ordersQuery.error.message
						: "Gagal memuat daftar pesanan."}
				</div>
			)}

			{/* TanStack Table */}
			<div className="border border-border bg-card overflow-x-auto">
				<table className="w-full text-left border-collapse">
					<thead>
						{table.getHeaderGroups().map((headerGroup) => (
							<tr
								key={headerGroup.id}
								className="border-b border-border bg-muted/30"
							>
								{headerGroup.headers.map((header) => {
									const canSort = header.column.getCanSort();
									const isSorted = header.column.getIsSorted();
									return (
										<th
											key={header.id}
											scope="col"
											className="px-4 py-3 text-[11px] font-medium uppercase tracking-wider text-muted-foreground whitespace-nowrap"
										>
											{canSort ? (
												<button
													type="button"
													onClick={header.column.getToggleSortingHandler()}
													className={cn(
														"inline-flex items-center gap-1.5 hover:text-foreground transition-colors",
														isSorted && "text-foreground font-semibold",
													)}
												>
													{flexRender(
														header.column.columnDef.header,
														header.getContext(),
													)}
													<ArrowUpDown className="h-3 w-3" />
												</button>
											) : (
												flexRender(
													header.column.columnDef.header,
													header.getContext(),
												)
											)}
										</th>
									);
								})}
							</tr>
						))}
					</thead>
					<tbody className="divide-y divide-border">
						{ordersQuery.isLoading ? (
							<tr>
								<td
									colSpan={columns.length}
									className="px-4 py-12 text-center text-xs text-muted-foreground"
								>
									Memuat daftar pesanan operasional...
								</td>
							</tr>
						) : table.getRowModel().rows.length === 0 ? (
							<tr>
								<td colSpan={columns.length} className="px-4 py-12 text-center">
									<div className="space-y-2 max-w-md mx-auto">
										<p className="text-sm font-medium text-foreground">
											Tidak ada pesanan pada filter saat ini
										</p>
										<p className="text-xs text-muted-foreground">
											Coba ubah tab status atau bersihkan kata kunci pencarian
											untuk menampilkan pesanan lainnya.
										</p>
										{(params.search || params.status !== "all") && (
											<Button
												type="button"
												variant="outline"
												size="sm"
												onClick={() =>
													void setParams({
														search: "",
														status: "all",
														page: 1,
													})
												}
											>
												Reset Filter
											</Button>
										)}
									</div>
								</td>
							</tr>
						) : (
							table.getRowModel().rows.map((row) => (
								<tr
									key={row.id}
									className="hover:bg-muted/20 transition-colors"
								>
									{row.getAllCells().map((cell) => (
										<td key={cell.id} className="px-4 py-3 align-middle">
											{flexRender(
												cell.column.columnDef.cell,
												cell.getContext(),
											)}
										</td>
									))}
								</tr>
							))
						)}
					</tbody>
				</table>
			</div>

			{/* Server-side Pagination Bar */}
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border border-border bg-card px-4 py-3 text-xs">
				<div className="text-muted-foreground font-mono tabular-nums">
					Menampilkan <strong className="text-foreground">{data.length}</strong>{" "}
					dari{" "}
					<strong className="text-foreground">{paginationMeta.total}</strong>{" "}
					pesanan · Halaman{" "}
					<strong className="text-foreground">{paginationMeta.page}</strong> /{" "}
					{Math.max(1, paginationMeta.totalPages)}
				</div>

				<div className="flex items-center gap-3">
					<div className="flex items-center gap-2">
						<span className="text-muted-foreground">Baris:</span>
						<Select
							value={String(filter.limit)}
							onValueChange={(value) =>
								void setParams({ limit: Number(value), page: 1 })
							}
						>
							<SelectTrigger className="h-8 w-20 text-xs font-mono">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="10">10</SelectItem>
								<SelectItem value="20">20</SelectItem>
								<SelectItem value="50">50</SelectItem>
							</SelectContent>
						</Select>
					</div>

					<div className="flex items-center gap-1.5">
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={!paginationMeta.hasPrevPage || ordersQuery.isFetching}
							onClick={() =>
								void setParams({ page: Math.max(1, filter.page - 1) })
							}
							className="h-8 px-2.5 text-xs"
						>
							<ChevronLeft className="h-3.5 w-3.5" />
							Sebelumnya
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={!paginationMeta.hasNextPage || ordersQuery.isFetching}
							onClick={() => void setParams({ page: filter.page + 1 })}
							className="h-8 px-2.5 text-xs"
						>
							Berikutnya
							<ChevronRight className="h-3.5 w-3.5" />
						</Button>
					</div>
				</div>
			</div>

			<InputAwbDialog
				open={Boolean(shipTarget)}
				onOpenChange={(open) => {
					if (!open) setShipTarget(null);
				}}
				order={shipTarget}
			/>
		</div>
	);
}
