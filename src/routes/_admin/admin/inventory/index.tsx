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
	AlertTriangle,
	ArrowUpDown,
	Boxes,
	ChevronLeft,
	ChevronRight,
	History,
	PackageCheck,
	RefreshCw,
	Search,
	SlidersHorizontal,
} from "lucide-react";
import { debounce, useQueryStates } from "nuqs";
import { useMemo, useState } from "react";
import { StockAdjustmentDialog } from "@/components/admin/stock-adjustment-dialog";
import { StockMovementLedgerModal } from "@/components/admin/stock-movement-ledger-modal";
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
import {
	adminInventorySearchParsers,
	toAdminInventoryFilter,
	validateAdminInventorySearch,
} from "@/lib/params/admin-inventory";
import {
	type AdminInventoryRow,
	adminInventoryQueryOptions,
} from "@/lib/queries/admin-inventory";
import { cn } from "@/lib/utils";
import {
	INVENTORY_STOCK_STATUSES,
	type InventorySortOption,
	type InventoryStockStatus,
} from "@/shared/schemas/inventory";
import {
	getStockAvailabilityStatus,
	LOW_STOCK_THRESHOLD,
	type StockAvailabilityStatus,
} from "@/shared/utils/stock";

const inventoryTableFeatures = tableFeatures({
	rowSortingFeature,
	rowPaginationFeature,
});

const columnHelper = createColumnHelper<
	typeof inventoryTableFeatures,
	AdminInventoryRow
>();

const STOCK_STATUS_LABELS: Record<InventoryStockStatus, string> = {
	all: "Semua Status",
	out_of_stock: "Stok Habis (0)",
	low_stock: `Stok Menipis (< ${LOW_STOCK_THRESHOLD})`,
	in_stock: `Stok Aman (≥ ${LOW_STOCK_THRESHOLD})`,
};

const AVAILABILITY_META: Record<
	StockAvailabilityStatus,
	{
		label: string;
		badgeVariant: "danger" | "warning" | "success";
		dotClass: string;
		textClass: string;
	}
> = {
	out_of_stock: {
		label: "Habis",
		badgeVariant: "danger",
		dotClass: "bg-red-600 dark:bg-red-400",
		textClass: "text-red-700 dark:text-red-400",
	},
	low_stock: {
		label: "Menipis",
		badgeVariant: "warning",
		dotClass: "bg-amber-500 dark:bg-amber-400",
		textClass: "text-amber-700 dark:text-amber-400",
	},
	in_stock: {
		label: "Aman",
		badgeVariant: "success",
		dotClass: "bg-emerald-600 dark:bg-emerald-400",
		textClass: "text-emerald-700 dark:text-emerald-400",
	},
};

function sortToTableSorting(sort: InventorySortOption): SortingState {
	switch (sort) {
		case "available_desc":
			return [{ id: "availableQuantity", desc: true }];
		case "sku_asc":
			return [{ id: "sku", desc: false }];
		case "sku_desc":
			return [{ id: "sku", desc: true }];
		case "stock_asc":
			return [{ id: "stockQuantity", desc: false }];
		case "stock_desc":
			return [{ id: "stockQuantity", desc: true }];
		case "reserved_desc":
			return [{ id: "reservedQuantity", desc: true }];
		case "weight_desc":
			return [{ id: "weightGrams", desc: true }];
		case "updated_desc":
			return [{ id: "updatedAt", desc: true }];
		default:
			return [{ id: "availableQuantity", desc: false }];
	}
}

function tableSortingToApiSort(sorting: SortingState): InventorySortOption {
	const first = sorting[0];
	if (!first) return "available_asc";
	if (first.id === "sku") {
		return first.desc ? "sku_desc" : "sku_asc";
	}
	if (first.id === "stockQuantity") {
		return first.desc ? "stock_desc" : "stock_asc";
	}
	if (first.id === "reservedQuantity") {
		return "reserved_desc";
	}
	if (first.id === "weightGrams") {
		return "weight_desc";
	}
	if (first.id === "availableQuantity") {
		return first.desc ? "available_desc" : "available_asc";
	}
	return "available_asc";
}

export const Route = createFileRoute("/_admin/admin/inventory/")({
	validateSearch: validateAdminInventorySearch,
	loaderDeps: ({ search }) => ({ filter: toAdminInventoryFilter(search) }),
	loader: async ({ context, deps }) => {
		await context.queryClient.ensureQueryData(
			adminInventoryQueryOptions(deps.filter),
		);
	},
	component: AdminInventoryPage,
});

function AdminInventoryPage() {
	const { role } = useRouteContext({ from: "/_admin" });
	const { filter } = Route.useLoaderDeps();
	const canAdjustStock = role === "admin" || role === "warehouse_staff";

	const [params, setParams] = useQueryStates(adminInventorySearchParsers, {
		history: "replace",
	});

	const [adjustTarget, setAdjustTarget] = useState<AdminInventoryRow | null>(
		null,
	);
	const [ledgerTarget, setLedgerTarget] = useState<AdminInventoryRow | null>(
		null,
	);

	const inventoryQuery = useQuery({
		...adminInventoryQueryOptions(filter),
		placeholderData: keepPreviousData,
	});

	const data = useMemo(
		() => inventoryQuery.data?.items ?? [],
		[inventoryQuery.data?.items],
	);

	const summary = inventoryQuery.data?.summary ?? {
		totalVariants: 0,
		outOfStockCount: 0,
		lowStockCount: 0,
		inStockCount: 0,
		totalPhysicalUnits: 0,
		totalReservedUnits: 0,
		totalAvailableUnits: 0,
	};

	const paginationMeta = inventoryQuery.data?.pagination ?? {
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

	const columns = useMemo(
		() =>
			columnHelper.columns([
				columnHelper.accessor("sku", {
					id: "sku",
					header: "SKU",
					enableSorting: true,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="space-y-0.5 whitespace-nowrap">
								<span className="font-mono text-xs font-medium text-foreground">
									{item.sku}
								</span>
								{!item.isActive ? (
									<p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
										Varian Nonaktif
									</p>
								) : null}
							</div>
						);
					},
				}),
				columnHelper.accessor("productName", {
					id: "productName",
					header: "Nama Produk",
					enableSorting: false,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="min-w-44 max-w-64">
								<Link
									to="/admin/products/$id/edit"
									params={{ id: item.productId }}
									className="text-sm font-medium text-foreground hover:underline block truncate"
								>
									{item.productName}
								</Link>
								<p className="font-mono text-[10px] uppercase text-muted-foreground mt-0.5">
									{item.productStatus}
								</p>
							</div>
						);
					},
				}),
				columnHelper.accessor("colorName", {
					id: "color",
					header: "Warna",
					enableSorting: false,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="inline-flex items-center gap-2 whitespace-nowrap text-xs">
								<span
									className="inline-block h-4 w-4 shrink-0 border border-border"
									style={{ backgroundColor: item.colorHex }}
									title={`${item.colorName} (${item.colorHex})`}
								/>
								<span className="text-foreground">{item.colorName}</span>
							</div>
						);
					},
				}),
				columnHelper.accessor("sizeLabel", {
					id: "sizeLabel",
					header: "Ukuran",
					enableSorting: false,
					cell: ({ row }) => (
						<span className="font-mono text-xs font-medium uppercase whitespace-nowrap">
							{row.original.sizeLabel}
						</span>
					),
				}),
				columnHelper.accessor("weightGrams", {
					id: "weightGrams",
					header: "Berat",
					enableSorting: true,
					cell: ({ row }) => (
						<span className="font-mono tabular-nums text-xs text-muted-foreground whitespace-nowrap">
							{row.original.weightGrams} g
						</span>
					),
				}),
				columnHelper.accessor("stockQuantity", {
					id: "stockQuantity",
					header: "Stok Fisik",
					enableSorting: true,
					cell: ({ row }) => (
						<span className="font-mono tabular-nums text-xs font-medium text-foreground whitespace-nowrap">
							{row.original.stockQuantity}
						</span>
					),
				}),
				columnHelper.accessor("reservedQuantity", {
					id: "reservedQuantity",
					header: "Tereservasi",
					enableSorting: true,
					cell: ({ row }) => (
						<span
							className={cn(
								"font-mono tabular-nums text-xs whitespace-nowrap",
								row.original.reservedQuantity > 0
									? "text-amber-700 dark:text-amber-400 font-medium"
									: "text-muted-foreground",
							)}
						>
							{row.original.reservedQuantity}
						</span>
					),
				}),
				columnHelper.accessor("availableQuantity", {
					id: "availableQuantity",
					header: "Siap Jual",
					enableSorting: true,
					cell: ({ row }) => {
						const available = row.original.availableQuantity;
						const status = getStockAvailabilityStatus(available);
						return (
							<span
								className={cn(
									"font-mono tabular-nums text-xs font-semibold whitespace-nowrap",
									AVAILABILITY_META[status].textClass,
								)}
							>
								{available}
							</span>
						);
					},
				}),
				columnHelper.display({
					id: "availabilityStatus",
					header: "Status",
					cell: ({ row }) => {
						const status = getStockAvailabilityStatus(
							row.original.availableQuantity,
						);
						const meta = AVAILABILITY_META[status];
						return (
							<Badge
								variant={meta.badgeVariant}
								size="sm"
								className="gap-1.5 whitespace-nowrap"
							>
								<span
									className={cn("h-1.5 w-1.5 shrink-0", meta.dotClass)}
									aria-hidden="true"
								/>
								{meta.label}
							</Badge>
						);
					},
				}),
				columnHelper.display({
					id: "actions",
					header: () => <span className="sr-only">Aksi</span>,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={!canAdjustStock}
									title={
										canAdjustStock
											? "Sesuaikan stok fisik SKU"
											: "Penyesuaian stok hanya diizinkan untuk warehouse_staff dan admin"
									}
									onClick={() => setAdjustTarget(item)}
									className="h-8 px-2.5 text-xs"
								>
									<SlidersHorizontal className="h-3.5 w-3.5" />
									Sesuaikan Stok
								</Button>
								<Button
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setLedgerTarget(item)}
									className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground"
								>
									<History className="h-3.5 w-3.5" />
									Lihat Riwayat Mutasi
								</Button>
							</div>
						);
					},
				}),
			]),
		[canAdjustStock],
	);

	const table = useTable({
		features: inventoryTableFeatures,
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

	const hasStockWarnings =
		summary.outOfStockCount > 0 || summary.lowStockCount > 0;

	return (
		<div className="space-y-6">
			{/* Page Header */}
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
				<div>
					<h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
						Inventory &amp; Stock Movement Ledger
					</h1>
					<p className="text-sm text-muted-foreground mt-1">
						Pantau stok fisik, reservasi checkout aktif, peringatan stok menipis
						(&lt; {LOW_STOCK_THRESHOLD} pcs), dan ledger audit imutabel per SKU.
					</p>
				</div>
				<div className="flex items-center gap-2">
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => void inventoryQuery.refetch()}
						disabled={inventoryQuery.isFetching}
					>
						<RefreshCw
							className={cn(
								"h-3.5 w-3.5",
								inventoryQuery.isFetching && "animate-spin",
							)}
						/>
						Muat Ulang
					</Button>
					<Button size="sm" variant="outline" asChild>
						<Link to="/admin/products">
							<Boxes className="h-3.5 w-3.5" />
							Katalog Produk
						</Link>
					</Button>
				</div>
			</div>

			{/* Low-Stock & Out-of-Stock Alert Banner */}
			{hasStockWarnings && (
				<div
					role="status"
					className="border border-amber-500/40 bg-amber-500/5 px-4 py-3 flex flex-col md:flex-row md:items-center md:justify-between gap-3"
				>
					<div className="flex items-start gap-2.5 text-xs">
						<AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
						<div className="space-y-0.5">
							<p className="font-medium text-foreground">
								Peringatan Ketersediaan Stok Gudang
							</p>
							<p className="text-muted-foreground">
								Terdapat{" "}
								<strong className="font-mono text-red-700 dark:text-red-400">
									{summary.outOfStockCount} SKU habis
								</strong>{" "}
								dan{" "}
								<strong className="font-mono text-amber-700 dark:text-amber-400">
									{summary.lowStockCount} SKU menipis (&lt;{" "}
									{LOW_STOCK_THRESHOLD})
								</strong>{" "}
								yang perlu segera dilakukan restock atau pemeriksaan opname.
							</p>
						</div>
					</div>
					<div className="flex flex-wrap items-center gap-2 shrink-0">
						{summary.outOfStockCount > 0 && (
							<Button
								type="button"
								variant={
									params.stockStatus === "out_of_stock" ? "default" : "outline"
								}
								size="sm"
								onClick={() =>
									void setParams({
										stockStatus:
											params.stockStatus === "out_of_stock"
												? "all"
												: "out_of_stock",
										page: 1,
									})
								}
								className="h-8 text-xs"
							>
								SKU Habis ({summary.outOfStockCount})
							</Button>
						)}
						{summary.lowStockCount > 0 && (
							<Button
								type="button"
								variant={
									params.stockStatus === "low_stock" ? "default" : "outline"
								}
								size="sm"
								onClick={() =>
									void setParams({
										stockStatus:
											params.stockStatus === "low_stock" ? "all" : "low_stock",
										page: 1,
									})
								}
								className="h-8 text-xs"
							>
								SKU Menipis ({summary.lowStockCount})
							</Button>
						)}
					</div>
				</div>
			)}

			{/* Warehouse Stock Summary Strip */}
			<div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
				<div className="border border-border bg-card p-4">
					<p className="text-[11px] uppercase tracking-wider text-muted-foreground">
						Total SKU Varian
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1">
						{summary.totalVariants}
					</p>
					<p className="text-xs text-muted-foreground mt-1 font-mono tabular-nums">
						{summary.totalPhysicalUnits} fisik · {summary.totalReservedUnits}{" "}
						tereservasi
					</p>
				</div>
				<div className="border border-red-500/35 bg-red-500/5 p-4">
					<p className="text-[11px] uppercase tracking-wider text-red-700 dark:text-red-400">
						Stok Habis (0)
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1 text-red-700 dark:text-red-400">
						{summary.outOfStockCount}
					</p>
					<p className="text-xs text-red-700/80 dark:text-red-400/80 mt-1">
						Siap jual = 0 pcs
					</p>
				</div>
				<div className="border border-amber-500/35 bg-amber-500/5 p-4">
					<p className="text-[11px] uppercase tracking-wider text-amber-700 dark:text-amber-400">
						Stok Menipis (&lt; {LOW_STOCK_THRESHOLD})
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1 text-amber-700 dark:text-amber-400">
						{summary.lowStockCount}
					</p>
					<p className="text-xs text-amber-700/80 dark:text-amber-400/80 mt-1">
						Prioritas restock gudang
					</p>
				</div>
				<div className="border border-emerald-500/35 bg-emerald-500/5 p-4">
					<p className="text-[11px] uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
						Stok Aman (≥ {LOW_STOCK_THRESHOLD})
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1 text-emerald-700 dark:text-emerald-400">
						{summary.inStockCount}
					</p>
					<p className="text-xs text-emerald-700/80 dark:text-emerald-400/80 mt-1 font-mono tabular-nums inline-flex items-center gap-1">
						<PackageCheck className="h-3.5 w-3.5" />
						{summary.totalAvailableUnits} pcs siap jual
					</p>
				</div>
			</div>

			{/* Search & Status Filter Toolbar */}
			<div className="border border-border bg-card p-4 flex flex-col lg:flex-row lg:items-center gap-3">
				<div className="relative flex-1">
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
						placeholder="Cari instan berdasarkan SKU varian, nama produk, warna, atau Parent SKU..."
						aria-label="Cari inventori SKU"
						className="pl-9"
					/>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					{INVENTORY_STOCK_STATUSES.map((statusOption) => {
						const active = params.stockStatus === statusOption;
						return (
							<Button
								key={statusOption}
								type="button"
								size="sm"
								variant={active ? "default" : "outline"}
								onClick={() =>
									void setParams({ stockStatus: statusOption, page: 1 })
								}
								className="h-9 px-3 text-xs"
							>
								{STOCK_STATUS_LABELS[statusOption]}
							</Button>
						);
					})}
				</div>
			</div>

			{!canAdjustStock && (
				<div className="border border-border bg-secondary/30 px-4 py-2.5 text-xs text-muted-foreground">
					Mode hanya-baca: role{" "}
					<span className="font-mono text-foreground">{role}</span> dapat
					memantau inventori dan melihat riwayat mutasi. Penyesuaian stok fisik
					dibatasi untuk <span className="font-mono">warehouse_staff</span> dan{" "}
					<span className="font-mono">admin</span>.
				</div>
			)}

			{/* Inventory Data Table */}
			<div className="border border-border bg-background overflow-x-auto">
				<table className="w-full text-left border-collapse">
					<thead>
						{table.getHeaderGroups().map((headerGroup) => (
							<tr
								key={headerGroup.id}
								className="border-b border-border bg-secondary/40 text-[11px] font-mono uppercase tracking-wider text-muted-foreground"
							>
								{headerGroup.headers.map((header) => {
									const canSort = header.column.getCanSort();
									const sorted = header.column.getIsSorted();
									return (
										<th key={header.id} className="py-3 px-4 font-medium">
											{header.isPlaceholder ? null : canSort ? (
												<button
													type="button"
													onClick={header.column.getToggleSortingHandler()}
													className="inline-flex items-center gap-1.5 hover:text-foreground transition-colors uppercase"
												>
													{flexRender(
														header.column.columnDef.header,
														header.getContext(),
													)}
													<ArrowUpDown
														className={cn(
															"h-3 w-3",
															sorted ? "text-foreground" : "opacity-50",
														)}
													/>
													{sorted === "asc" && <span>↑</span>}
													{sorted === "desc" && <span>↓</span>}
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
						{inventoryQuery.isLoading ? (
							["sk-1", "sk-2", "sk-3", "sk-4", "sk-5", "sk-6"].map((rowKey) => (
								<tr key={rowKey} className="animate-pulse">
									<td colSpan={columns.length} className="py-4 px-4">
										<div className="h-5 bg-secondary/60 w-full" />
									</td>
								</tr>
							))
						) : inventoryQuery.isError ? (
							<tr>
								<td
									colSpan={columns.length}
									className="py-12 px-4 text-center space-y-3"
								>
									<p className="text-xs text-destructive">
										{inventoryQuery.error instanceof Error
											? inventoryQuery.error.message
											: "Gagal memuat data inventori."}
									</p>
									<Button
										type="button"
										variant="outline"
										size="sm"
										onClick={() => void inventoryQuery.refetch()}
									>
										Coba Lagi
									</Button>
								</td>
							</tr>
						) : table.getRowModel().rows.length === 0 ? (
							<tr>
								<td
									colSpan={columns.length}
									className="py-16 px-4 text-center space-y-3"
								>
									<p className="text-sm font-medium text-foreground">
										Tidak ada SKU varian yang cocok dengan filter saat ini
									</p>
									<p className="text-xs text-muted-foreground">
										Coba bersihkan kata kunci pencarian atau pilih tab status
										ketersediaan lainnya.
									</p>
									{(params.search || params.stockStatus !== "all") && (
										<Button
											type="button"
											variant="outline"
											size="sm"
											onClick={() =>
												void setParams({
													search: "",
													stockStatus: "all",
													page: 1,
												})
											}
										>
											Reset Filter
										</Button>
									)}
								</td>
							</tr>
						) : (
							table.getRowModel().rows.map((row) => (
								<tr
									key={row.id}
									className={cn(
										"hover:bg-secondary/15 transition-colors",
										inventoryQuery.isFetching && "opacity-75",
									)}
								>
									{row.getAllCells().map((cell) => (
										<td key={cell.id} className="py-3.5 px-4 align-middle">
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

			{/* Server-Side Pagination Controls */}
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border border-border bg-card px-4 py-3 text-xs">
				<div className="font-mono text-muted-foreground">
					Total{" "}
					<span className="text-foreground font-medium">
						{paginationMeta.total}
					</span>{" "}
					SKU · Halaman{" "}
					<span className="text-foreground font-medium">
						{paginationMeta.page}
					</span>{" "}
					dari{" "}
					<span className="text-foreground font-medium">
						{Math.max(1, paginationMeta.totalPages)}
					</span>
				</div>

				<div className="flex items-center gap-3">
					<Select
						value={String(params.limit)}
						onValueChange={(val) =>
							void setParams({
								limit: Number.parseInt(val, 10),
								page: 1,
							})
						}
					>
						<SelectTrigger
							size="sm"
							className="w-28 font-mono text-xs"
							aria-label="Jumlah baris per halaman"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{[10, 25, 50].map((size) => (
								<SelectItem key={size} value={String(size)}>
									{size} / hal
								</SelectItem>
							))}
						</SelectContent>
					</Select>

					<div className="flex items-center gap-1.5">
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={!paginationMeta.hasPrevPage}
							onClick={() => table.previousPage()}
							className="h-8 px-2.5 text-xs"
						>
							<ChevronLeft className="h-3.5 w-3.5" />
							Prev
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={!paginationMeta.hasNextPage}
							onClick={() => table.nextPage()}
							className="h-8 px-2.5 text-xs"
						>
							Next
							<ChevronRight className="h-3.5 w-3.5" />
						</Button>
					</div>
				</div>
			</div>

			{/* Stock Adjustment Dialog */}
			<StockAdjustmentDialog
				open={Boolean(adjustTarget)}
				onOpenChange={(nextOpen) => {
					if (!nextOpen) {
						setAdjustTarget(null);
					}
				}}
				variant={adjustTarget}
			/>

			{/* Stock Movement Ledger Modal */}
			<StockMovementLedgerModal
				open={Boolean(ledgerTarget)}
				onOpenChange={(nextOpen) => {
					if (!nextOpen) {
						setLedgerTarget(null);
					}
				}}
				variant={ledgerTarget}
			/>
		</div>
	);
}
