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
	ArrowUpDown,
	Ban,
	CheckCircle2,
	ChevronLeft,
	ChevronRight,
	History,
	RefreshCw,
	Search,
	Shield,
	ShieldAlert,
	UserCheck,
	UserCog,
	Users,
} from "lucide-react";
import { debounce, useQueryStates } from "nuqs";
import { useCallback, useMemo, useState } from "react";
import { UserBanDialog } from "@/components/admin/user-ban-dialog";
import { UserRoleDialog } from "@/components/admin/user-role-dialog";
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
	adminUsersSearchParsers,
	toAdminUsersQuery,
	validateAdminUsersSearch,
} from "@/lib/params/admin-users";
import {
	adminUsersQueryOptions,
	useAdminUsersAuditQuery,
	useImpersonateUserMutation,
} from "@/lib/queries/admin-users";
import { cn } from "@/lib/utils";
import {
	ADMIN_USER_BAN_FILTERS,
	ADMIN_USER_EMAIL_FILTERS,
	ADMIN_USER_ROLE_FILTERS,
	type AdminAuditAction,
	type AdminUserBanFilter,
	type AdminUserEmailFilter,
	type AdminUserRoleFilter,
	type AdminUserRowDto,
	type AdminUserSortOption,
} from "@/shared/schemas/admin-users";
import { toastActions } from "@/store/toast.store";

const adminUsersTableFeatures = tableFeatures({
	rowSortingFeature,
	rowPaginationFeature,
});

const columnHelper = createColumnHelper<
	typeof adminUsersTableFeatures,
	AdminUserRowDto
>();

const ROLE_FILTER_LABELS: Record<AdminUserRoleFilter, string> = {
	all: "Semua Role",
	customer: "Customer",
	warehouse_staff: "Warehouse Staff",
	cs_staff: "CS Staff",
	merchandiser: "Merchandiser",
	admin: "Super Admin",
};

const EMAIL_FILTER_LABELS: Record<AdminUserEmailFilter, string> = {
	all: "Semua Verifikasi",
	verified: "Terverifikasi",
	unverified: "Belum Terverifikasi",
};

const BAN_FILTER_LABELS: Record<AdminUserBanFilter, string> = {
	all: "Semua Status Akun",
	active: "Aktif",
	banned: "Dibekukan (Banned)",
	anonymized: "Dianonimkan (UU PDP)",
};

const ROLE_BADGE_VARIANTS: Record<
	string,
	"default" | "info" | "warning" | "success" | "secondary" | "outline"
> = {
	admin: "default",
	merchandiser: "info",
	warehouse_staff: "warning",
	cs_staff: "success",
	customer: "secondary",
};

const AUDIT_ACTION_LABELS: Record<AdminAuditAction, string> = {
	set_role: "Ubah Role RBAC",
	ban_user: "Bekukan Akun (Ban)",
	unban_user: "Cabut Ban (Unban)",
	impersonate_start: "Mulai Impersonasi",
	impersonate_stop: "Akhiri Impersonasi",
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

function getInitials(name: string): string {
	const parts = name.trim().split(/\s+/).filter(Boolean);
	if (parts.length === 0) return "U";
	if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
	return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function sortToTableSorting(sort: AdminUserSortOption): SortingState {
	switch (sort) {
		case "created_asc":
			return [{ id: "createdAt", desc: false }];
		case "name_asc":
			return [{ id: "name", desc: false }];
		case "name_desc":
			return [{ id: "name", desc: true }];
		case "orders_desc":
			return [{ id: "orderCount", desc: true }];
		case "role_asc":
			return [{ id: "role", desc: false }];
		default:
			return [{ id: "createdAt", desc: true }];
	}
}

function tableSortingToApiSort(sorting: SortingState): AdminUserSortOption {
	const first = sorting[0];
	if (!first) return "created_desc";
	if (first.id === "name") return first.desc ? "name_desc" : "name_asc";
	if (first.id === "orderCount") return "orders_desc";
	if (first.id === "role") return "role_asc";
	return first.desc ? "created_desc" : "created_asc";
}

export const Route = createFileRoute("/_admin/admin/users/")({
	beforeLoad: ({ context }) => {
		if (context.role !== "admin") {
			throw redirect({ to: "/unauthorized" });
		}
	},
	validateSearch: validateAdminUsersSearch,
	loaderDeps: ({ search }) => ({ filter: toAdminUsersQuery(search) }),
	loader: async ({ context, deps }) => {
		await context.queryClient.ensureQueryData(
			adminUsersQueryOptions(deps.filter),
		);
	},
	component: AdminUsersManagementPage,
});

function AdminUsersManagementPage() {
	const { user: currentUser } = useRouteContext({ from: "/_admin" });
	const { filter } = Route.useLoaderDeps();

	const [params, setParams] = useQueryStates(adminUsersSearchParsers, {
		history: "replace",
	});

	const [roleTarget, setRoleTarget] = useState<AdminUserRowDto | null>(null);
	const [banTarget, setBanTarget] = useState<AdminUserRowDto | null>(null);
	const [impersonatingId, setImpersonatingId] = useState<string | null>(null);

	const usersQuery = useQuery({
		...adminUsersQueryOptions(filter),
		placeholderData: keepPreviousData,
	});
	const auditQuery = useAdminUsersAuditQuery(true);
	const impersonateMutation = useImpersonateUserMutation();

	const data = useMemo(
		() => usersQuery.data?.items ?? [],
		[usersQuery.data?.items],
	);

	const summary = usersQuery.data?.summary ?? {
		totalUsers: 0,
		staffCount: 0,
		bannedCount: 0,
		unverifiedCount: 0,
		activeImpersonationsCount: 0,
	};

	const paginationMeta = usersQuery.data?.pagination ?? {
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

	const handleImpersonate = useCallback(
		async (target: AdminUserRowDto) => {
			if (
				!window.confirm(
					`Masuk sementara sebagai ${target.name} (${target.email})? Aktivitas impersonasi dicatat di tabel sessions dan audit log keamanan.`,
				)
			) {
				return;
			}

			setImpersonatingId(target.id);
			try {
				await impersonateMutation.mutateAsync(target.id);
				toastActions.success(
					`Impersonasi Aktif: ${target.email}`,
					"Mengalihkan ke sesi pengguna target dengan banner peringatan audit.",
				);
				window.location.href =
					target.role === "customer" ? "/orders" : "/admin";
			} catch (err) {
				toastActions.error(
					"Gagal Memulai Impersonasi",
					err instanceof Error ? err.message : "Terjadi kesalahan.",
				);
			} finally {
				setImpersonatingId(null);
			}
		},
		[impersonateMutation],
	);

	const columns = useMemo(
		() =>
			columnHelper.columns([
				columnHelper.display({
					id: "avatar",
					header: "Avatar",
					cell: ({ row }) => {
						const item = row.original;
						return item.image ? (
							<img
								src={item.image}
								alt={item.name}
								className="h-9 w-9 object-cover border border-border"
							/>
						) : (
							<div className="h-9 w-9 border border-border bg-secondary flex items-center justify-center font-mono text-xs font-semibold text-foreground">
								{getInitials(item.name)}
							</div>
						);
					},
				}),
				columnHelper.accessor("name", {
					id: "name",
					header: "Nama",
					enableSorting: true,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="min-w-40 max-w-56 space-y-1">
								<div className="flex items-center gap-1.5">
									<p className="text-xs font-medium text-foreground truncate">
										{item.name}
									</p>
									{item.id === currentUser.id && (
										<Badge variant="outline" size="sm" className="font-mono">
											Anda
										</Badge>
									)}
								</div>
								<div className="flex flex-wrap items-center gap-1">
									{item.deletedAt ? (
										<Badge variant="muted" size="sm">
											Anonymized
										</Badge>
									) : item.banned ? (
										<Badge variant="danger" size="sm">
											Banned
										</Badge>
									) : null}
									{item.activeImpersonationCount > 0 && (
										<Badge variant="warning" size="sm">
											Impersonasi Aktif
										</Badge>
									)}
								</div>
							</div>
						);
					},
				}),
				columnHelper.accessor("email", {
					id: "email",
					header: "Email",
					enableSorting: false,
					cell: ({ row }) => {
						const item = row.original;
						return (
							<div className="min-w-44 max-w-64 space-y-1">
								<p className="font-mono text-xs text-foreground truncate">
									{item.email}
								</p>
								<span
									className={cn(
										"inline-flex items-center gap-1 text-[10px] font-mono uppercase",
										item.emailVerified
											? "text-emerald-700 dark:text-emerald-400"
											: "text-amber-700 dark:text-amber-400",
									)}
								>
									{item.emailVerified ? (
										<>
											<CheckCircle2 className="h-3 w-3" />
											<span>Verified</span>
										</>
									) : (
										<span>Unverified</span>
									)}
								</span>
							</div>
						);
					},
				}),
				columnHelper.accessor("phone", {
					id: "phone",
					header: "Telepon",
					enableSorting: false,
					cell: ({ row }) => (
						<span className="font-mono text-xs text-muted-foreground whitespace-nowrap">
							{row.original.phone || "—"}
						</span>
					),
				}),
				columnHelper.accessor("role", {
					id: "role",
					header: "Role Badge",
					enableSorting: true,
					cell: ({ row }) => {
						const role = row.original.role;
						return (
							<Badge
								variant={ROLE_BADGE_VARIANTS[role] ?? "outline"}
								size="sm"
								className="font-mono uppercase whitespace-nowrap"
							>
								{role}
							</Badge>
						);
					},
				}),
				columnHelper.accessor("orderCount", {
					id: "orderCount",
					header: "Jumlah Pesanan",
					enableSorting: true,
					cell: ({ row }) => (
						<span className="font-mono tabular-nums text-xs font-medium text-foreground">
							{row.original.orderCount}
						</span>
					),
				}),
				columnHelper.accessor("createdAt", {
					id: "createdAt",
					header: "Tanggal Bergabung",
					enableSorting: true,
					cell: ({ row }) => (
						<span className="font-mono tabular-nums text-[11px] text-muted-foreground whitespace-nowrap">
							{formatTimestamp(row.original.createdAt)}
						</span>
					),
				}),
				columnHelper.display({
					id: "actions",
					header: () => <span className="sr-only">Menu Aksi</span>,
					cell: ({ row }) => {
						const item = row.original;
						const isSelf = item.id === currentUser.id;
						const isAnonymized = item.deletedAt !== null;
						const canImpersonate = !isSelf && !item.banned && !isAnonymized;
						const isImpersonatingThis =
							impersonatingId === item.id && impersonateMutation.isPending;

						return (
							<div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={isSelf || isAnonymized}
									onClick={() => setRoleTarget(item)}
									className="h-8 px-2.5 text-xs"
								>
									<Shield className="h-3.5 w-3.5" />
									<span>Role</span>
								</Button>

								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={isSelf || isAnonymized}
									onClick={() => setBanTarget(item)}
									className={cn(
										"h-8 px-2.5 text-xs",
										!item.banned &&
											!isSelf &&
											!isAnonymized &&
											"border-destructive/50 text-destructive hover:bg-destructive hover:text-destructive-foreground",
									)}
								>
									<Ban className="h-3.5 w-3.5" />
									<span>{item.banned ? "Unban" : "Ban"}</span>
								</Button>

								<Button
									type="button"
									variant="secondary"
									size="sm"
									disabled={!canImpersonate || isImpersonatingThis}
									onClick={() => void handleImpersonate(item)}
									className="h-8 px-2.5 text-xs"
								>
									<UserCheck className="h-3.5 w-3.5" />
									<span>
										{isImpersonatingThis ? "Masuk..." : "Impersonate"}
									</span>
								</Button>
							</div>
						);
					},
				}),
			]),
		[
			currentUser.id,
			handleImpersonate,
			impersonateMutation.isPending,
			impersonatingId,
		],
	);

	const table = useTable({
		features: adminUsersTableFeatures,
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

	const activeImpersonations = auditQuery.data?.activeImpersonations ?? [];
	const auditLogs = auditQuery.data?.auditLogs ?? [];

	return (
		<div className="space-y-6">
			{/* Page Header */}
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
				<div>
					<div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
						<UserCog className="h-3.5 w-3.5 text-primary" />
						<span>Super Admin Only · Better Auth Admin Plugin</span>
					</div>
					<h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight mt-1">
						User Management, RBAC &amp; Impersonation Audit
					</h1>
					<p className="text-sm text-muted-foreground mt-1">
						Kelola pengguna terdaftar, penetapan role staf internal, pembekuan
						akun terindikasi penyalahgunaan, serta audit impersonasi sesi.
					</p>
				</div>

				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={() => {
						void usersQuery.refetch();
						void auditQuery.refetch();
					}}
					disabled={usersQuery.isFetching || auditQuery.isFetching}
				>
					<RefreshCw
						className={cn(
							"h-3.5 w-3.5",
							(usersQuery.isFetching || auditQuery.isFetching) &&
								"animate-spin",
						)}
					/>
					Muat Ulang
				</Button>
			</div>

			{/* KPI Summary Cards */}
			<div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
				<div className="border border-border bg-card p-4">
					<p className="text-[11px] uppercase tracking-wider text-muted-foreground">
						Total Pengguna
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1">
						{summary.totalUsers}
					</p>
					<p className="text-xs text-muted-foreground mt-1">
						Seluruh akun terdaftar
					</p>
				</div>

				<div className="border border-border bg-card p-4">
					<p className="text-[11px] uppercase tracking-wider text-muted-foreground">
						Staf Internal
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1">
						{summary.staffCount}
					</p>
					<p className="text-xs text-muted-foreground mt-1">
						Admin, CS, Gudang, Merch
					</p>
				</div>

				<button
					type="button"
					onClick={() =>
						void setParams({
							emailVerified:
								params.emailVerified === "unverified" ? "all" : "unverified",
							page: 1,
						})
					}
					className={cn(
						"border text-left p-4 transition-colors",
						params.emailVerified === "unverified"
							? "border-amber-500 bg-amber-500/10"
							: "border-amber-500/35 bg-amber-500/5 hover:bg-amber-500/10",
					)}
				>
					<p className="text-[11px] uppercase tracking-wider text-amber-700 dark:text-amber-400">
						Belum Terverifikasi
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1 text-amber-700 dark:text-amber-400">
						{summary.unverifiedCount}
					</p>
					<p className="text-xs text-amber-700/80 dark:text-amber-400/80 mt-1">
						Klik untuk filter email
					</p>
				</button>

				<button
					type="button"
					onClick={() =>
						void setParams({
							banStatus: params.banStatus === "banned" ? "all" : "banned",
							page: 1,
						})
					}
					className={cn(
						"border text-left p-4 transition-colors",
						params.banStatus === "banned"
							? "border-destructive bg-destructive/10"
							: "border-destructive/35 bg-destructive/5 hover:bg-destructive/10",
					)}
				>
					<p className="text-[11px] uppercase tracking-wider text-destructive">
						Akun Dibekukan (Ban)
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1 text-destructive">
						{summary.bannedCount}
					</p>
					<p className="text-xs text-destructive/80 mt-1">
						Klik untuk filter banned
					</p>
				</button>

				<div className="border border-blue-500/35 bg-blue-500/5 p-4">
					<p className="text-[11px] uppercase tracking-wider text-blue-700 dark:text-blue-400">
						Impersonasi Aktif
					</p>
					<p className="font-mono tabular-nums text-2xl font-semibold mt-1 text-blue-700 dark:text-blue-400">
						{summary.activeImpersonationsCount}
					</p>
					<p className="text-xs text-blue-700/80 dark:text-blue-400/80 mt-1">
						Tercatat di <code className="font-mono">sessions</code>
					</p>
				</div>
			</div>

			{/* Filter Tabs, Dropdowns & Search Toolbar */}
			<div className="border border-border bg-card p-4 space-y-3">
				<div
					role="tablist"
					aria-label="Filter role pengguna"
					className="flex flex-wrap items-center gap-2"
				>
					{ADMIN_USER_ROLE_FILTERS.map((roleOpt) => {
						const active = params.role === roleOpt;
						return (
							<Button
								key={roleOpt}
								type="button"
								role="tab"
								aria-selected={active}
								size="sm"
								variant={active ? "default" : "outline"}
								onClick={() => void setParams({ role: roleOpt, page: 1 })}
								className="h-9 px-3 text-xs"
							>
								{ROLE_FILTER_LABELS[roleOpt]}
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
							placeholder="Cari nama, email, atau nomor telepon..."
							aria-label="Cari pengguna admin"
							className="pl-9"
						/>
					</div>

					<div className="md:col-span-3">
						<Select
							value={params.emailVerified}
							onValueChange={(value) =>
								void setParams({
									emailVerified: value as AdminUserEmailFilter,
									page: 1,
								})
							}
						>
							<SelectTrigger
								aria-label="Filter status verifikasi email"
								className="h-10 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{ADMIN_USER_EMAIL_FILTERS.map((opt) => (
									<SelectItem key={opt} value={opt}>
										{EMAIL_FILTER_LABELS[opt]}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>

					<div className="md:col-span-3">
						<Select
							value={params.banStatus}
							onValueChange={(value) =>
								void setParams({
									banStatus: value as AdminUserBanFilter,
									page: 1,
								})
							}
						>
							<SelectTrigger
								aria-label="Filter status banned pengguna"
								className="h-10 text-xs"
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{ADMIN_USER_BAN_FILTERS.map((opt) => (
									<SelectItem key={opt} value={opt}>
										{BAN_FILTER_LABELS[opt]}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
				</div>
			</div>

			{usersQuery.isError && (
				<div
					role="alert"
					className="border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive"
				>
					{usersQuery.error instanceof Error
						? usersQuery.error.message
						: "Gagal memuat daftar pengguna."}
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
						{usersQuery.isLoading ? (
							<tr>
								<td
									colSpan={columns.length}
									className="px-4 py-12 text-center text-xs text-muted-foreground"
								>
									Memuat daftar pengguna &amp; hak akses RBAC...
								</td>
							</tr>
						) : table.getRowModel().rows.length === 0 ? (
							<tr>
								<td colSpan={columns.length} className="px-4 py-12 text-center">
									<div className="space-y-2 max-w-md mx-auto">
										<p className="text-sm font-medium text-foreground">
											Tidak ada pengguna pada filter saat ini
										</p>
										<p className="text-xs text-muted-foreground">
											Ubah filter role, verifikasi email, atau kata kunci
											pencarian.
										</p>
										{(params.search ||
											params.role !== "all" ||
											params.emailVerified !== "all" ||
											params.banStatus !== "all") && (
											<Button
												type="button"
												variant="outline"
												size="sm"
												onClick={() =>
													void setParams({
														search: "",
														role: "all",
														emailVerified: "all",
														banStatus: "all",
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
										row.original.banned && "bg-destructive/[0.03]",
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
					pengguna · Halaman{" "}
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
							disabled={!paginationMeta.hasPrevPage || usersQuery.isFetching}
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
							disabled={!paginationMeta.hasNextPage || usersQuery.isFetching}
							onClick={() => void setParams({ page: filter.page + 1 })}
							className="h-8 px-2.5 text-xs"
						>
							Berikutnya
							<ChevronRight className="h-3.5 w-3.5" />
						</Button>
					</div>
				</div>
			</div>

			{/* Impersonation & Security Audit Trail */}
			<div className="grid gap-6 lg:grid-cols-12">
				<div className="border border-border bg-card p-5 space-y-4 lg:col-span-5">
					<div className="flex items-center justify-between gap-2">
						<div>
							<h2 className="text-sm font-semibold uppercase tracking-wider flex items-center gap-2">
								<ShieldAlert className="h-4 w-4 text-amber-600" />
								<span>Sesi Impersonasi Aktif</span>
							</h2>
							<p className="text-xs text-muted-foreground mt-0.5">
								Metadata <code className="font-mono">impersonated_by</code> pada
								tabel <code className="font-mono">sessions</code>.
							</p>
						</div>
						<Badge variant="outline" className="font-mono text-[10px]">
							{activeImpersonations.length} aktif
						</Badge>
					</div>

					{activeImpersonations.length === 0 ? (
						<p className="text-xs text-muted-foreground border border-dashed border-border p-4 text-center">
							Tidak ada sesi impersonasi aktif saat ini.
						</p>
					) : (
						<div className="border border-border divide-y divide-border">
							{activeImpersonations.map((imp) => (
								<div key={imp.sessionId} className="p-3 space-y-1 text-xs">
									<p className="font-medium text-foreground">
										Target: {imp.targetUserName} ({imp.targetUserEmail})
									</p>
									<p className="font-mono text-[11px] text-amber-700 dark:text-amber-400">
										Admin: {imp.actorEmail ?? imp.impersonatedBy}
									</p>
									<p className="font-mono text-[10px] text-muted-foreground">
										IP: {imp.ipAddress ?? "—"} · Kedaluwarsa:{" "}
										{formatTimestamp(imp.expiresAt)}
									</p>
								</div>
							))}
						</div>
					)}
				</div>

				<div className="border border-border bg-card p-5 space-y-4 lg:col-span-7">
					<div className="flex items-center justify-between gap-2">
						<div>
							<h2 className="text-sm font-semibold uppercase tracking-wider flex items-center gap-2">
								<History className="h-4 w-4 text-primary" />
								<span>Log Audit Keamanan RBAC &amp; Impersonasi</span>
							</h2>
							<p className="text-xs text-muted-foreground mt-0.5">
								Jejak imutabel perubahan role, pembekuan akun, dan sesi
								impersonasi.
							</p>
						</div>
						<Users className="h-4 w-4 text-muted-foreground" />
					</div>

					{auditLogs.length === 0 ? (
						<p className="text-xs text-muted-foreground border border-dashed border-border p-4 text-center">
							Belum ada riwayat aktivitas audit keamanan admin yang tercatat.
						</p>
					) : (
						<div className="max-h-72 overflow-y-auto border border-border divide-y divide-border">
							{auditLogs.map((log) => (
								<div
									key={log.id}
									className="p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
								>
									<div className="space-y-0.5">
										<div className="flex flex-wrap items-center gap-2">
											<Badge
												variant={
													log.action.startsWith("impersonate")
														? "warning"
														: log.action === "ban_user"
															? "danger"
															: "outline"
												}
												size="sm"
												className="font-mono uppercase"
											>
												{AUDIT_ACTION_LABELS[log.action]}
											</Badge>
											<span className="font-medium text-foreground">
												{log.targetUserEmail ??
													log.targetUserId ??
													"Sesi Admin"}
											</span>
										</div>
										<p className="font-mono text-[10px] text-muted-foreground">
											Aktor: {log.actorEmail ?? log.actorId ?? "—"} · IP:{" "}
											{log.ipAddress ?? "—"}
											{log.details && "newRole" in log.details
												? ` · Role → ${String(log.details.newRole)}`
												: ""}
											{log.details && "banReason" in log.details
												? ` · Alasan: ${String(log.details.banReason)}`
												: ""}
										</p>
									</div>
									<span className="font-mono text-[10px] text-muted-foreground whitespace-nowrap">
										{formatTimestamp(log.createdAt)}
									</span>
								</div>
							))}
						</div>
					)}
				</div>
			</div>

			<UserRoleDialog
				open={Boolean(roleTarget)}
				onOpenChange={(open) => {
					if (!open) setRoleTarget(null);
				}}
				user={roleTarget}
				currentAdminId={currentUser.id}
			/>

			<UserBanDialog
				open={Boolean(banTarget)}
				onOpenChange={(open) => {
					if (!open) setBanTarget(null);
				}}
				user={banTarget}
				currentAdminId={currentUser.id}
			/>
		</div>
	);
}
