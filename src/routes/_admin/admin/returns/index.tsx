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
	ChevronLeft,
	ChevronRight,
	ClipboardCheck,
	Eye,
	RefreshCw,
	Search,
} from "lucide-react";
import { debounce, useQueryStates } from "nuqs";
import { useMemo, useState } from "react";
import { QcInspectionDialog } from "@/components/admin/qc-inspection-dialog";
import {
	getRmaReasonCodeLabel,
	getRmaRequestTypeLabel,
	RmaStatusBadge,
} from "@/components/orders/rma-status-badge";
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
	adminReturnsSearchParsers,
	toAdminReturnsQuery,
	validateAdminReturnsSearch,
} from "@/lib/params/admin-returns";
import {
	adminReturnsQueryOptions,
	useAdminRefundsQuery,
} from "@/lib/queries/admin-refunds";
import { cn } from "@/lib/utils";
import type { PaymentRefundDto } from "@/shared/schemas/refunds";
import {
	ADMIN_RETURNS_TABS,
	type AdminReturnsSortOption,
	type AdminReturnsTab,
	type RmaRequestDto,
} from "@/shared/schemas/returns";

const adminReturnsTableFeatures = tableFeatures({
	rowSortingFeature,
	rowPaginationFeature,
});

const columnHelper = createColumnHelper<
	typeof adminReturnsTableFeatures,
	RmaRequestDto
>();

const ADMIN_RETURNS_TAB_LABELS: Record<AdminReturnsTab, string> = {
	all: "Semua",
	requested: "Menunggu Review CS",
	approved: "Disetujui (Menunggu Paket)",
	item_shipped_back: "Paket Tiba di Gudang",
	qc_passed: "QC Lolos",
	qc_failed: "QC Ditolak",
	completed: "Selesai",
};

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	dateStyle: "medium",
	timeStyle: "short",
});

function sortToTableSorting(sort: AdminReturnsSortOption): SortingState {
	switch (sort) {
		case "created_asc":
			return [{ id: "createdAt", desc: false }];
		case "updated_desc":
			return [{ id: "updatedAt", desc: true }];
		default:
			return [{ id: "createdAt", desc: true }];
	}
}

function tableSortingToApiSort(sorting: SortingState): AdminReturnsSortOption {
	const first = sorting[0];
	if (!first) return "created_desc";
	if (first.id === "updatedAt") return "updated_desc";
	return first.desc ? "created_desc" : "created_asc";
}

export const Route = createFileRoute("/_admin/admin/returns/")({
	validateSearch: validateAdminReturnsSearch,
	loaderDeps: ({ search }) => ({ filter: toAdminReturnsQuery(search) }),
	loader: async ({ context, deps }) => {
		await context.queryClient.ensureQueryData(
			adminReturnsQueryOptions(deps.filter),
		);
	},
	component: AdminReturnsAndRefundsPage,
});

function AdminRefundLedgerRow({ refund }: { refund: PaymentRefundDto }) {
	return (
		<tr className="border-b border-border text-xs">
			<td className="py-3 pr-4 font-mono">{refund.refundKey}</td>
			<td className="py-3 pr-4 font-mono">
				{refund.orderNumber ?? refund.orderId ?? "—"}
			</td>
			<td className="py-3 pr-4 font-mono">{refund.rmaNumber ?? "—"}</td>
			<td className="py-3 pr-4">{refund.refundChannel}</td>
			<td className="py-3 pr-4 font-mono tabular-nums">
				{formatIdr(refund.amountIdr)}
			</td>
			<td className="py-3 pr-4">
				<Badge variant="outline" className="font-mono text-[10px] uppercase">
					{refund.status}
				</Badge>
			</td>
			<td className="py-3 font-mono text-[11px] text-muted-foreground">
				{refund.bankConfirmedAt
					? DATE_TIME_FORMATTER.format(new Date(refund.bankConfirmedAt))
					: "Menunggu konfirmasi"}
			</td>
		</tr>
	);
}

function AdminReturnsAndRefundsPage() {
	const { role } = useRouteContext({ from: "/_admin" });
	const { filter } = Route.useLoaderDeps();
	const canQc = role === "admin" || role === "warehouse_staff";

	const [params, setParams] = useQueryStates(adminReturnsSearchParsers, {
		history: "replace",
	});
	const [qcTarget, setQcTarget] = useState<RmaRequestDto | null>(null);

	const returnsQuery = useQuery({
		...adminReturnsQueryOptions(filter),
		placeholderData: keepPreviousData,
	});
	const refundsQuery = useAdminRefundsQuery({ page: 1, limit: 20 });

	const data = useMemo(
		() => returnsQuery.data?.items ?? [],
		[returnsQuery.data?.items],
	);

	const tabCounts = returnsQuery.data?.tabCounts ?? {
		all: 0,
		requested: 0,
		approved: 0,
		item_shipped_back: 0,
		qc_passed: 0,
		qc_failed: 0,
		completed: 0,
	};

	const paginationMeta = returnsQuery.data?.pagination ?? {
		page: filter.page,
		limit: filter.limit,
		total: 0,
		totalPages: 1,
		hasNextPage: false,
		hasPrevPage: false,
	};

	const sortingState = useMemo(
		() => sortToTableSorting(filter.sort ?? "created_desc"),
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
				columnHelper.accessor("rmaNumber", {
					id: "rmaNumber",
					header: "No. Tiket RMA",
					enableSorting: false,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="space-y-0.5 whitespace-nowrap">
								<Link
									to="/admin/returns/$id"
									params={{ id: item.id }}
									className="font-mono text-xs font-semibold text-foreground hover:underline"
								>
									{item.rmaNumber}
								</Link>
								<p className="font-mono text-[10px] text-muted-foreground">
									{item.evidenceUrls.length} foto bukti
								</p>
							</div>
						);
					},
				}),
				columnHelper.accessor("orderNumber", {
					id: "orderNumber",
					header: "Pesanan",
					enableSorting: false,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<Link
								to="/admin/orders/$id"
								params={{ id: item.orderId }}
								className="font-mono text-xs text-muted-foreground hover:text-foreground hover:underline whitespace-nowrap"
							>
								{item.orderNumber ?? item.orderId}
							</Link>
						);
					},
				}),
				columnHelper.accessor("requestType", {
					id: "requestType",
					header: "Jenis",
					enableSorting: false,
					cell: ({ row }) => (
						<Badge variant="outline" size="sm" className="whitespace-nowrap">
							{getRmaRequestTypeLabel(row.original.requestType)}
						</Badge>
					),
				}),
				columnHelper.display({
					id: "itemDetails",
					header: "Produk & Pengganti",
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="min-w-48 max-w-64 text-xs space-y-0.5">
								<p className="font-medium text-foreground truncate">
									{item.orderItem?.productNameSnapshot ?? "Produk Noctura"}
								</p>
								<p className="font-mono text-[11px] text-muted-foreground truncate">
									{item.orderItem?.skuSnapshot ?? "—"} (
									{item.orderItem?.sizeSnapshot ?? "—"})
									{item.replacementVariant
										? ` → ${item.replacementVariant.sizeLabel} (${item.replacementVariant.availableQuantity} ready)`
										: ""}
								</p>
							</div>
						);
					},
				}),
				columnHelper.accessor("reasonCode", {
					id: "reasonCode",
					header: "Alasan",
					enableSorting: false,
					cell: ({ row }) => (
						<span className="text-xs text-muted-foreground whitespace-nowrap">
							{getRmaReasonCodeLabel(row.original.reasonCode)}
						</span>
					),
				}),
				columnHelper.accessor("status", {
					id: "status",
					header: "Status",
					enableSorting: false,
					cell: ({ row }) => <RmaStatusBadge status={row.original.status} />,
				}),
				columnHelper.accessor("createdAt", {
					id: "createdAt",
					header: "Tanggal",
					enableSorting: true,
					cell: ({ row }) => (
						<span className="font-mono tabular-nums text-[11px] text-muted-foreground whitespace-nowrap">
							{DATE_TIME_FORMATTER.format(new Date(row.original.createdAt))}
						</span>
					),
				}),
				columnHelper.display({
					id: "actions",
					header: () => <span className="sr-only">Aksi</span>,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
								{canQc && item.status === "item_shipped_back" && (
									<Button
										type="button"
										size="sm"
										onClick={() => setQcTarget(item)}
										className="h-8 px-2.5 text-xs"
									>
										<ClipboardCheck className="h-3.5 w-3.5" />
										Inspeksi QC
									</Button>
								)}
								<Button
									asChild
									type="button"
									variant="outline"
									size="sm"
									className="h-8 px-2.5 text-xs"
								>
									<Link to="/admin/returns/$id" params={{ id: item.id }}>
										<Eye className="h-3.5 w-3.5" />
										{item.status === "requested" ? "Tinjau" : "Rincian"}
									</Link>
								</Button>
							</div>
						);
					},
				}),
			]),
		[canQc],
	);

	const table = useTable({
		features: adminReturnsTableFeatures,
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
		<div className="space-y-8">
			{/* Page Header */}
			<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div>
					<h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
						RMA Inspection, QC &amp; Refunds
					</h1>
					<p className="text-sm text-muted-foreground mt-1">
						Tinjau pengajuan tukar ukuran dan retur pelanggan, verifikasi foto
						hangtag, jalankan inspeksi QC gudang, serta proses refund.
					</p>
				</div>
				<Button
					variant="outline"
					size="sm"
					onClick={() => {
						void returnsQuery.refetch();
						if (role === "admin") {
							void refundsQuery.refetch();
						}
					}}
					disabled={returnsQuery.isFetching}
				>
					<RefreshCw
						className={cn(
							"h-3.5 w-3.5",
							returnsQuery.isFetching && "animate-spin",
						)}
					/>
					Muat Ulang
				</Button>
			</div>

			{/* Operational Queue Summary */}
			<div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
				<div className="border border-border bg-card p-4">
					<p className="text-[11px] uppercase tracking-wider text-muted-foreground">
						Total Tiket RMA
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1">
						{tabCounts.all}
					</p>
					<p className="text-xs text-muted-foreground mt-1">
						Seluruh pengajuan retur
					</p>
				</div>

				<button
					type="button"
					onClick={() =>
						void setParams({
							tab: params.tab === "requested" ? "all" : "requested",
							page: 1,
						})
					}
					className={cn(
						"border text-left p-4 transition-colors",
						params.tab === "requested"
							? "border-amber-500 bg-amber-500/10"
							: "border-amber-500/35 bg-amber-500/5 hover:bg-amber-500/10",
					)}
				>
					<p className="text-[11px] uppercase tracking-wider text-amber-700 dark:text-amber-400">
						Menunggu Review CS
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1 text-amber-700 dark:text-amber-400">
						{tabCounts.requested}
					</p>
					<p className="text-xs text-amber-700/80 dark:text-amber-400/80 mt-1">
						Klik untuk filter antrean CS
					</p>
				</button>

				<button
					type="button"
					onClick={() =>
						void setParams({
							tab:
								params.tab === "item_shipped_back"
									? "all"
									: "item_shipped_back",
							page: 1,
						})
					}
					className={cn(
						"border text-left p-4 transition-colors",
						params.tab === "item_shipped_back"
							? "border-blue-500 bg-blue-500/10"
							: "border-blue-500/35 bg-blue-500/5 hover:bg-blue-500/10",
					)}
				>
					<p className="text-[11px] uppercase tracking-wider text-blue-700 dark:text-blue-400">
						Paket Tiba di Gudang
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1 text-blue-700 dark:text-blue-400">
						{tabCounts.item_shipped_back}
					</p>
					<p className="text-xs text-blue-700/80 dark:text-blue-400/80 mt-1">
						Siap diperiksa QC gudang
					</p>
				</button>

				<div className="border border-emerald-500/35 bg-emerald-500/5 p-4">
					<p className="text-[11px] uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
						QC Lolos / Selesai
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1 text-emerald-700 dark:text-emerald-400">
						{tabCounts.qc_passed + tabCounts.completed}
					</p>
					<p className="text-xs text-emerald-700/80 dark:text-emerald-400/80 mt-1">
						{tabCounts.qc_failed} ditolak QC
					</p>
				</div>
			</div>

			{/* Status Tabs & Search Toolbar */}
			<div className="border border-border bg-card p-4 space-y-3">
				<div
					role="tablist"
					aria-label="Filter status antrean RMA"
					className="flex flex-wrap items-center gap-2"
				>
					{ADMIN_RETURNS_TABS.map((tab) => {
						const active = params.tab === tab;
						return (
							<Button
								key={tab}
								type="button"
								role="tab"
								aria-selected={active}
								size="sm"
								variant={active ? "default" : "outline"}
								onClick={() => void setParams({ tab, page: 1 })}
								className="h-9 px-3 text-xs gap-2"
							>
								<span>{ADMIN_RETURNS_TAB_LABELS[tab]}</span>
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

				<div className="flex flex-col sm:flex-row gap-3">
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
							placeholder="Cari nomor RMA, nomor pesanan, SKU, atau nama produk..."
							aria-label="Cari tiket RMA"
							className="pl-9"
						/>
					</div>

					<Select
						value={params.requestType}
						onValueChange={(value) =>
							void setParams({
								requestType: value as "all" | "size_exchange" | "refund",
								page: 1,
							})
						}
					>
						<SelectTrigger
							aria-label="Filter jenis pengajuan RMA"
							className="w-full sm:w-52 text-xs"
						>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="all">Semua Jenis Pengajuan</SelectItem>
							<SelectItem value="size_exchange">Tukar Ukuran</SelectItem>
							<SelectItem value="refund">Refund</SelectItem>
						</SelectContent>
					</Select>
				</div>
			</div>

			{returnsQuery.isError && (
				<div
					role="alert"
					className="border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive"
				>
					{returnsQuery.error instanceof Error
						? returnsQuery.error.message
						: "Gagal memuat daftar antrean RMA."}
				</div>
			)}

			{/* TanStack Table RMA Queue */}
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
						{returnsQuery.isLoading ? (
							<tr>
								<td
									colSpan={columns.length}
									className="px-4 py-12 text-center text-xs text-muted-foreground"
								>
									Memuat antrean tiket RMA...
								</td>
							</tr>
						) : table.getRowModel().rows.length === 0 ? (
							<tr>
								<td colSpan={columns.length} className="px-4 py-12 text-center">
									<div className="space-y-2 max-w-md mx-auto">
										<p className="text-sm font-medium text-foreground">
											Tidak ada tiket RMA pada filter saat ini
										</p>
										<p className="text-xs text-muted-foreground">
											Pilih tab status lainnya atau reset kata kunci pencarian.
										</p>
										{(params.search ||
											params.tab !== "all" ||
											params.requestType !== "all") && (
											<Button
												type="button"
												variant="outline"
												size="sm"
												onClick={() =>
													void setParams({
														search: "",
														tab: "all",
														requestType: "all",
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

			{/* Server-Side Pagination */}
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border border-border bg-card px-4 py-3 text-xs">
				<div className="text-muted-foreground font-mono tabular-nums">
					Menampilkan <strong className="text-foreground">{data.length}</strong>{" "}
					dari{" "}
					<strong className="text-foreground">{paginationMeta.total}</strong>{" "}
					tiket RMA · Halaman{" "}
					<strong className="text-foreground">{paginationMeta.page}</strong> /{" "}
					{Math.max(1, paginationMeta.totalPages)}
				</div>

				<div className="flex items-center gap-1.5">
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={!paginationMeta.hasPrevPage || returnsQuery.isFetching}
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
						disabled={!paginationMeta.hasNextPage || returnsQuery.isFetching}
						onClick={() => void setParams({ page: filter.page + 1 })}
						className="h-8 px-2.5 text-xs"
					>
						Berikutnya
						<ChevronRight className="h-3.5 w-3.5" />
					</Button>
				</div>
			</div>

			{/* Admin Refund Reconciliation Ledger */}
			{role === "admin" && (
				<section className="space-y-4">
					<h2 className="font-display text-lg font-semibold">
						Rekonsiliasi Pembayaran Refund (
						{refundsQuery.data?.items.length ?? 0})
					</h2>
					<div className="overflow-x-auto border border-border bg-card p-4">
						<table className="w-full text-left border-collapse">
							<thead>
								<tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
									<th className="py-2 pr-4">Refund Key</th>
									<th className="py-2 pr-4">Order</th>
									<th className="py-2 pr-4">RMA</th>
									<th className="py-2 pr-4">Kanal</th>
									<th className="py-2 pr-4">Nominal</th>
									<th className="py-2 pr-4">Status</th>
									<th className="py-2">Bank Confirmed</th>
								</tr>
							</thead>
							<tbody>
								{refundsQuery.data?.items.length ? (
									refundsQuery.data.items.map((refund) => (
										<AdminRefundLedgerRow key={refund.id} refund={refund} />
									))
								) : (
									<tr>
										<td
											colSpan={7}
											className="py-6 text-center text-xs text-muted-foreground"
										>
											Belum ada catatan transaksi refund.
										</td>
									</tr>
								)}
							</tbody>
						</table>
					</div>
				</section>
			)}

			<QcInspectionDialog
				open={Boolean(qcTarget)}
				onOpenChange={(open) => {
					if (!open) setQcTarget(null);
				}}
				rma={qcTarget}
			/>
		</div>
	);
}
