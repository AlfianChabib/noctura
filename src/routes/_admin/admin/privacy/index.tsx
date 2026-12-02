import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
	createFileRoute,
	redirect,
	useRouteContext,
} from "@tanstack/react-router";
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
	ChevronLeft,
	ChevronRight,
	Eye,
	RefreshCw,
	Search,
	ShieldAlert,
	ShieldCheck,
	SlidersHorizontal,
} from "lucide-react";
import { debounce, useQueryStates } from "nuqs";
import { useMemo, useState } from "react";
import { DsrResolutionDialog } from "@/components/admin/dsr-resolution-dialog";
import { DsrTimerBadge } from "@/components/admin/dsr-timer-badge";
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
	adminPrivacySearchParsers,
	toAdminPrivacyQuery,
	validateAdminPrivacySearch,
} from "@/lib/params/admin-privacy";
import {
	adminDsrQueueQueryOptions,
	useCheckDsrEscalationsMutation,
	useMaskExpiredOrdersMutation,
} from "@/lib/queries/privacy";
import { cn } from "@/lib/utils";
import {
	ADMIN_DSR_REQUEST_TYPE_FILTERS,
	ADMIN_DSR_SLA_FILTERS,
	ADMIN_DSR_STATUS_TABS,
	type AdminDsrQueueItemDto,
	type AdminDsrRequestTypeFilter,
	type AdminDsrSlaFilter,
	type AdminDsrSortOption,
	type AdminDsrStatusTab,
	type DsrRequestType,
	type DsrStatus,
} from "@/shared/schemas/privacy";
import { toastActions } from "@/store/toast.store";

const adminPrivacyTableFeatures = tableFeatures({
	rowSortingFeature,
	rowPaginationFeature,
});

const columnHelper = createColumnHelper<
	typeof adminPrivacyTableFeatures,
	AdminDsrQueueItemDto
>();

const STATUS_TAB_LABELS: Record<AdminDsrStatusTab, string> = {
	active: "Antrean Aktif",
	all: "Semua Tiket",
	submitted: "Diajukan",
	verifying: "Verifikasi",
	in_progress: "Diproses DPO",
	completed: "Selesai",
	rejected: "Ditolak",
};

const SLA_FILTER_LABELS: Record<AdminDsrSlaFilter, string> = {
	all: "Semua Kondisi SLA",
	healthy: "Aman (> 24 Jam)",
	warning_24h: "Urgent (≤ 24 Jam)",
	breached: "SLA Terlewati",
};

const REQUEST_TYPE_LABELS: Record<DsrRequestType, string> = {
	access: "Access",
	rectification: "Rectification",
	erasure: "Erasure",
	withdraw_consent: "Withdraw Consent",
	restriction: "Restriction",
	portability: "Portability",
};

const REQUEST_TYPE_FILTER_LABELS: Record<AdminDsrRequestTypeFilter, string> = {
	all: "Semua Tipe Permintaan",
	access: "Akses Data (access)",
	rectification: "Koreksi Data (rectification)",
	erasure: "Penghapusan (erasure)",
	portability: "Portabilitas (portability)",
	withdraw_consent: "Cabut Consent (withdraw_consent)",
	restriction: "Pembatasan (restriction)",
};

const DSR_STATUS_META: Record<
	DsrStatus,
	{
		label: string;
		variant: "info" | "warning" | "success" | "danger" | "secondary";
	}
> = {
	submitted: { label: "Diajukan", variant: "warning" },
	verifying: { label: "Verifikasi", variant: "info" },
	in_progress: { label: "Diproses DPO", variant: "info" },
	completed: { label: "Selesai", variant: "success" },
	rejected: { label: "Ditolak", variant: "danger" },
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

function sortToTableSorting(sort: AdminDsrSortOption): SortingState {
	switch (sort) {
		case "deadline_desc":
			return [{ id: "deadlineAt", desc: true }];
		case "created_desc":
			return [{ id: "createdAt", desc: true }];
		case "created_asc":
			return [{ id: "createdAt", desc: false }];
		default:
			return [{ id: "deadlineAt", desc: false }];
	}
}

function tableSortingToApiSort(sorting: SortingState): AdminDsrSortOption {
	const first = sorting[0];
	if (!first) return "deadline_asc";
	if (first.id === "createdAt") {
		return first.desc ? "created_desc" : "created_asc";
	}
	return first.desc ? "deadline_desc" : "deadline_asc";
}

export const Route = createFileRoute("/_admin/admin/privacy/")({
	beforeLoad: ({ context }) => {
		if (context.role !== "admin" && context.role !== "cs_staff") {
			throw redirect({ to: "/unauthorized" });
		}
	},
	validateSearch: validateAdminPrivacySearch,
	loaderDeps: ({ search }) => ({ filter: toAdminPrivacyQuery(search) }),
	loader: async ({ context, deps }) => {
		await context.queryClient.ensureQueryData(
			adminDsrQueueQueryOptions(deps.filter),
		);
	},
	component: AdminPrivacyDsrConsolePage,
});

function AdminPrivacyDsrConsolePage() {
	const { role } = useRouteContext({ from: "/_admin" });
	const { filter } = Route.useLoaderDeps();
	const isAdmin = role === "admin";

	const [params, setParams] = useQueryStates(adminPrivacySearchParsers, {
		history: "replace",
	});
	const [selectedTicket, setSelectedTicket] =
		useState<AdminDsrQueueItemDto | null>(null);

	const dsrQuery = useQuery({
		...adminDsrQueueQueryOptions(filter),
		placeholderData: keepPreviousData,
	});
	const escalationMutation = useCheckDsrEscalationsMutation();
	const maskExpiredOrdersMutation = useMaskExpiredOrdersMutation();

	const data = useMemo(
		() => dsrQuery.data?.items ?? [],
		[dsrQuery.data?.items],
	);

	const summary = dsrQuery.data?.summary ?? {
		totalActive: 0,
		warning24hCount: 0,
		breachedCount: 0,
		healthyCount: 0,
		totalAll: 0,
		resolvedCount: 0,
	};

	const paginationMeta = dsrQuery.data?.pagination ?? {
		page: filter.page,
		limit: filter.limit,
		total: 0,
		totalPages: 1,
		hasNextPage: false,
		hasPrevPage: false,
	};

	const sortingState = useMemo(
		() => sortToTableSorting(filter.sort ?? "deadline_asc"),
		[filter.sort],
	);

	const paginationState = useMemo<PaginationState>(
		() => ({
			pageIndex: Math.max(0, filter.page - 1),
			pageSize: filter.limit,
		}),
		[filter.page, filter.limit],
	);

	const handleRunEscalationSweep = async () => {
		try {
			const res = await escalationMutation.mutateAsync();
			toastActions.success(
				"Pemeriksaan SLA H-24 Jam Selesai",
				`${res.eligibleCount} tiket masuk jendela eskalasi (${res.escalatedCount} peringatan dikirim).`,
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
				`${res.maskedCount} dari ${res.scannedCount} pesanan unlinked telah di-masking sesuai retensi UU KUP.`,
			);
		} catch (err) {
			toastActions.error(
				"Gagal Masking Pesanan Historis",
				err instanceof Error ? err.message : "Terjadi kesalahan.",
			);
		}
	};

	const columns = useMemo(
		() =>
			columnHelper.columns([
				columnHelper.accessor("id", {
					id: "id",
					header: "ID Tiket",
					enableSorting: false,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="space-y-0.5 whitespace-nowrap">
								<span
									title={item.id}
									className="font-mono text-xs font-semibold text-foreground"
								>
									#{item.id.slice(0, 8)}
								</span>
								{item.escalationAlertSentAt && (
									<p className="font-mono text-[10px] text-amber-700 dark:text-amber-400">
										Eskalasi H-24j terkirim
									</p>
								)}
							</div>
						);
					},
				}),
				columnHelper.accessor("userName", {
					id: "userName",
					header: "Nama Pengguna",
					enableSorting: false,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="min-w-44 max-w-60">
								<p className="text-xs font-medium text-foreground truncate">
									{item.userName ?? "Pengguna Dianonimkan"}
								</p>
								<p className="font-mono text-[11px] text-muted-foreground truncate">
									{item.userEmail ?? item.userId ?? "PII Telah Dihapus"}
								</p>
							</div>
						);
					},
				}),
				columnHelper.accessor("requestType", {
					id: "requestType",
					header: "Tipe Permintaan",
					enableSorting: false,
					cell: ({ row }) => {
						const type = row.original.requestType;
						return (
							<Badge
								variant={type === "erasure" ? "danger" : "outline"}
								size="sm"
								className="font-mono uppercase whitespace-nowrap"
							>
								{REQUEST_TYPE_LABELS[type]}
							</Badge>
						);
					},
				}),
				columnHelper.accessor("createdAt", {
					id: "createdAt",
					header: "Tanggal Pengajuan",
					enableSorting: true,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="space-y-0.5 whitespace-nowrap text-xs">
								<p className="font-mono tabular-nums text-foreground">
									{formatTimestamp(item.createdAt)}
								</p>
								<p className="font-mono tabular-nums text-[10px] text-muted-foreground">
									Batas: {formatTimestamp(item.deadlineAt)}
								</p>
							</div>
						);
					},
				}),
				columnHelper.accessor("deadlineAt", {
					id: "deadlineAt",
					header: "Sisa Waktu SLA (72j)",
					enableSorting: true,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<DsrTimerBadge
								deadlineAt={item.deadlineAt}
								status={item.status}
								fallbackRemainingHours={item.remainingHours}
							/>
						);
					},
				}),
				columnHelper.accessor("status", {
					id: "status",
					header: "Status",
					enableSorting: false,
					cell: ({ row }) => {
						const meta = DSR_STATUS_META[row.original.status];
						return (
							<Badge variant={meta.variant} size="sm">
								{meta.label}
							</Badge>
						);
					},
				}),
				columnHelper.display({
					id: "actions",
					header: () => <span className="sr-only">Tombol Eksekusi</span>,
					cell: ({ row }) => {
						const item = row.original;
						const isFinal =
							item.status === "completed" || item.status === "rejected";
						return (
							<div className="flex items-center justify-end whitespace-nowrap">
								<Button
									type="button"
									size="sm"
									variant={isFinal ? "outline" : "default"}
									onClick={() => setSelectedTicket(item)}
									className="h-8 px-3 text-xs"
								>
									{isFinal ? (
										<>
											<Eye className="h-3.5 w-3.5" />
											<span>Lihat Audit</span>
										</>
									) : (
										<>
											<SlidersHorizontal className="h-3.5 w-3.5" />
											<span>Eksekusi</span>
										</>
									)}
								</Button>
							</div>
						);
					},
				}),
			]),
		[],
	);

	const table = useTable({
		features: adminPrivacyTableFeatures,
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

	const hasEmergencyAlerts =
		summary.warning24hCount > 0 || summary.breachedCount > 0;

	return (
		<div className="space-y-6">
			{/* Page Header */}
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
				<div>
					<div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
						<ShieldCheck className="h-3.5 w-3.5 text-primary" />
						<span>UU PDP No. 27/2022 · PP No. 33/2026 · UU KUP 28:11</span>
					</div>
					<h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight mt-1">
						Privacy &amp; Data Subject Request (DSR) Console
					</h1>
					<p className="text-sm text-muted-foreground mt-1">
						Pemantauan antrean hak subjek data pelanggan dengan penghitung
						mundur real-time 72 jam kalender, eskalasi H-24 jam, dan eksekusi
						ekspor / pseudonimisasi terkontrol.
					</p>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => void dsrQuery.refetch()}
						disabled={dsrQuery.isFetching}
					>
						<RefreshCw
							className={cn(
								"h-3.5 w-3.5",
								dsrQuery.isFetching && "animate-spin",
							)}
						/>
						Muat Ulang
					</Button>

					{isAdmin && (
						<>
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={escalationMutation.isPending}
								onClick={() => void handleRunEscalationSweep()}
							>
								<AlertTriangle className="h-3.5 w-3.5" />
								<span>Cek Eskalasi H-24j</span>
							</Button>
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={maskExpiredOrdersMutation.isPending}
								onClick={() => void handleRunMaskExpiredSweep()}
							>
								<ShieldAlert className="h-3.5 w-3.5" />
								<span>Masking Order Pasca-H+7</span>
							</Button>
						</>
					)}
				</div>
			</div>

			{/* Emergency H-24h / SLA Breached Alert Banner */}
			{hasEmergencyAlerts && (
				<div
					role="alert"
					className="border border-red-600/60 bg-red-600/10 p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4"
				>
					<div className="flex items-start gap-3">
						<span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-red-600 animate-ping" />
						<div className="space-y-1">
							<p className="text-xs font-semibold uppercase tracking-wider text-red-700 dark:text-red-300">
								Peringatan Darurat SLA PP No. 33 Tahun 2026
							</p>
							<p className="text-xs text-foreground">
								Terdapat{" "}
								<strong className="font-mono">{summary.warning24hCount}</strong>{" "}
								tiket dalam jendela kritis H-24 jam dan{" "}
								<strong className="font-mono">{summary.breachedCount}</strong>{" "}
								tiket melewati batas 72 jam kalender (risiko sanksi denda UU
								PDP). Segera tindak lanjuti tiket prioritas teratas.
							</p>
						</div>
					</div>
					<div className="flex flex-wrap items-center gap-2 shrink-0">
						{summary.warning24hCount > 0 && (
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() =>
									void setParams({
										status: "active",
										slaState: "warning_24h",
										page: 1,
									})
								}
								className="border-red-600/50 text-red-700 dark:text-red-300 hover:bg-red-600 hover:text-white text-xs"
							>
								Filter Urgent H-24j ({summary.warning24hCount})
							</Button>
						)}
						{summary.breachedCount > 0 && (
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() =>
									void setParams({
										status: "active",
										slaState: "breached",
										page: 1,
									})
								}
								className="border-red-600 bg-red-600 text-white hover:bg-red-700 hover:text-white text-xs"
							>
								Filter SLA Breached ({summary.breachedCount})
							</Button>
						)}
					</div>
				</div>
			)}

			{/* Summary Strip */}
			<div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
				<button
					type="button"
					onClick={() =>
						void setParams({ status: "active", slaState: "all", page: 1 })
					}
					className={cn(
						"border text-left p-4 transition-colors",
						params.status === "active" && params.slaState === "all"
							? "border-foreground bg-card"
							: "border-border bg-card hover:bg-muted/20",
					)}
				>
					<p className="text-[11px] uppercase tracking-wider text-muted-foreground">
						Total Antrean Aktif
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1">
						{summary.totalActive}
					</p>
					<p className="text-xs text-muted-foreground mt-1">
						{summary.resolvedCount ?? 0} selesai / ditolak
					</p>
				</button>

				<button
					type="button"
					onClick={() =>
						void setParams({
							status: "active",
							slaState: params.slaState === "healthy" ? "all" : "healthy",
							page: 1,
						})
					}
					className={cn(
						"border text-left p-4 transition-colors",
						params.slaState === "healthy"
							? "border-blue-500 bg-blue-500/10"
							: "border-blue-500/35 bg-blue-500/5 hover:bg-blue-500/10",
					)}
				>
					<p className="text-[11px] uppercase tracking-wider text-blue-700 dark:text-blue-400">
						Aman (&gt; 24 Jam)
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1 text-blue-700 dark:text-blue-400">
						{summary.healthyCount}
					</p>
					<p className="text-xs text-blue-700/80 dark:text-blue-400/80 mt-1">
						Klik untuk filter SLA sehat
					</p>
				</button>

				<button
					type="button"
					onClick={() =>
						void setParams({
							status: "active",
							slaState:
								params.slaState === "warning_24h" ? "all" : "warning_24h",
							page: 1,
						})
					}
					className={cn(
						"border text-left p-4 transition-colors",
						params.slaState === "warning_24h"
							? "border-red-500 bg-red-500/15"
							: "border-red-500/40 bg-red-500/5 hover:bg-red-500/10",
					)}
				>
					<p className="text-[11px] uppercase tracking-wider text-red-700 dark:text-red-400">
						Urgent Alert (≤ 24 Jam)
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1 text-red-700 dark:text-red-400">
						{summary.warning24hCount}
					</p>
					<p className="text-xs text-red-700/80 dark:text-red-400/80 mt-1">
						Jendela eskalasi H-24 jam
					</p>
				</button>

				<button
					type="button"
					onClick={() =>
						void setParams({
							status: "active",
							slaState: params.slaState === "breached" ? "all" : "breached",
							page: 1,
						})
					}
					className={cn(
						"border text-left p-4 transition-colors",
						params.slaState === "breached"
							? "border-destructive bg-destructive/15"
							: "border-destructive/40 bg-destructive/5 hover:bg-destructive/10",
					)}
				>
					<p className="text-[11px] uppercase tracking-wider text-destructive">
						SLA Terlewati (Breached)
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1 text-destructive">
						{summary.breachedCount}
					</p>
					<p className="text-xs text-destructive/80 mt-1">
						Risiko sanksi denda UU PDP
					</p>
				</button>
			</div>

			{/* Filter Tabs, Dropdowns & Search Toolbar */}
			<div className="border border-border bg-card p-4 space-y-3">
				<div
					role="tablist"
					aria-label="Filter status tiket DSR"
					className="flex flex-wrap items-center gap-2"
				>
					{ADMIN_DSR_STATUS_TABS.map((tab) => {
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
								className="h-9 px-3 text-xs"
							>
								{STATUS_TAB_LABELS[tab]}
							</Button>
						);
					})}
				</div>

				<div className="grid grid-cols-1 md:grid-cols-12 gap-3">
					<div className="relative md:col-span-6">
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
							placeholder="Cari ID tiket, nama pengguna, email, atau keterangan..."
							aria-label="Cari tiket DSR"
							className="pl-9"
						/>
					</div>

					<div className="md:col-span-3">
						<Select
							value={params.requestType}
							onValueChange={(value) =>
								void setParams({
									requestType: value as AdminDsrRequestTypeFilter,
									page: 1,
								})
							}
						>
							<SelectTrigger
								aria-label="Filter tipe permintaan DSR"
								className="h-10 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{ADMIN_DSR_REQUEST_TYPE_FILTERS.map((typeFilter) => (
									<SelectItem key={typeFilter} value={typeFilter}>
										{REQUEST_TYPE_FILTER_LABELS[typeFilter]}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>

					<div className="md:col-span-3">
						<Select
							value={params.slaState}
							onValueChange={(value) =>
								void setParams({
									slaState: value as AdminDsrSlaFilter,
									page: 1,
								})
							}
						>
							<SelectTrigger
								aria-label="Filter kondisi SLA DSR"
								className="h-10 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{ADMIN_DSR_SLA_FILTERS.map((sla) => (
									<SelectItem key={sla} value={sla}>
										{SLA_FILTER_LABELS[sla]}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
				</div>
			</div>

			{dsrQuery.isError && (
				<div
					role="alert"
					className="border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive"
				>
					{dsrQuery.error instanceof Error
						? dsrQuery.error.message
						: "Gagal memuat antrean hak subjek data (DSR)."}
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
						{dsrQuery.isLoading ? (
							<tr>
								<td
									colSpan={columns.length}
									className="px-4 py-12 text-center text-xs text-muted-foreground"
								>
									Memuat antrean hak subjek data UU PDP...
								</td>
							</tr>
						) : table.getRowModel().rows.length === 0 ? (
							<tr>
								<td colSpan={columns.length} className="px-4 py-12 text-center">
									<div className="space-y-2 max-w-md mx-auto">
										<p className="text-sm font-medium text-foreground">
											Tidak ada tiket DSR pada filter saat ini
										</p>
										<p className="text-xs text-muted-foreground">
											Coba ubah tab status, filter tipe permintaan, atau
											bersihkan pencarian untuk menampilkan tiket lainnya.
										</p>
										{(params.search ||
											params.status !== "active" ||
											params.slaState !== "all" ||
											params.requestType !== "all") && (
											<Button
												type="button"
												variant="outline"
												size="sm"
												onClick={() =>
													void setParams({
														search: "",
														status: "active",
														slaState: "all",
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
									className={cn(
										"hover:bg-muted/20 transition-colors",
										row.original.slaState === "breached" &&
											"bg-destructive/[0.04]",
										row.original.slaState === "warning_24h" &&
											"bg-red-500/[0.03]",
									)}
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
					tiket DSR · Halaman{" "}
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
							disabled={!paginationMeta.hasPrevPage || dsrQuery.isFetching}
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
							disabled={!paginationMeta.hasNextPage || dsrQuery.isFetching}
							onClick={() => void setParams({ page: filter.page + 1 })}
							className="h-8 px-2.5 text-xs"
						>
							Berikutnya
							<ChevronRight className="h-3.5 w-3.5" />
						</Button>
					</div>
				</div>
			</div>

			<DsrResolutionDialog
				open={Boolean(selectedTicket)}
				onOpenChange={(open) => {
					if (!open) setSelectedTicket(null);
				}}
				ticket={selectedTicket}
				actorRole={role ?? "cs_staff"}
			/>
		</div>
	);
}
