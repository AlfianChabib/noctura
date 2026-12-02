import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
	createColumnHelper,
	flexRender,
	type PaginationState,
	rowPaginationFeature,
	tableFeatures,
	useTable,
} from "@tanstack/react-table";
import { AnimatePresence } from "framer-motion";
import {
	ChevronLeft,
	ChevronRight,
	History,
	Loader2,
	Lock,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	type AdminInventoryRow,
	type StockMovementRow,
	stockMovementsQueryOptions,
} from "@/lib/queries/admin-inventory";
import { cn } from "@/lib/utils";
import {
	STOCK_MOVEMENT_TYPES,
	type StockMovementType,
} from "@/shared/schemas/inventory";

export interface StockMovementLedgerModalProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	variant: AdminInventoryRow | null;
}

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	dateStyle: "medium",
	timeStyle: "short",
});

const MOVEMENT_TYPE_LABELS: Record<StockMovementType, string> = {
	restock: "Restock",
	reserve: "Reserve",
	release: "Release",
	commit: "Commit",
	return_restock: "Return Restock",
	manual_adjust: "Manual Adjust",
};

const REFERENCE_TYPE_LABELS: Record<string, string> = {
	order: "Order",
	return_request: "RMA",
	manual: "Manual",
	initial_import: "Initial Import",
	system_expiry: "System Expiry",
};

function movementBadgeVariant(type: StockMovementType) {
	switch (type) {
		case "restock":
		case "return_restock":
			return "success";
		case "reserve":
			return "warning";
		case "release":
			return "info";
		case "commit":
			return "default";
		default:
			return "secondary";
	}
}

const ledgerTableFeatures = tableFeatures({
	rowPaginationFeature,
});

const columnHelper = createColumnHelper<
	typeof ledgerTableFeatures,
	StockMovementRow
>();

function LedgerModalBody({ variant }: { variant: AdminInventoryRow }) {
	const [movementType, setMovementType] = useState<StockMovementType | "all">(
		"all",
	);
	const [page, setPage] = useState(1);
	const limit = 15;

	const filter = useMemo(
		() => ({
			variantId: variant.id,
			movementType: movementType === "all" ? undefined : movementType,
			page,
			limit,
		}),
		[variant.id, movementType, page],
	);

	const movementsQuery = useQuery({
		...stockMovementsQueryOptions(filter),
		placeholderData: keepPreviousData,
	});

	const data = useMemo(
		() => movementsQuery.data?.items ?? [],
		[movementsQuery.data?.items],
	);

	const paginationMeta = movementsQuery.data?.pagination ?? {
		page,
		limit,
		total: 0,
		totalPages: 1,
		hasNextPage: false,
		hasPrevPage: false,
	};

	const paginationState = useMemo<PaginationState>(
		() => ({
			pageIndex: Math.max(0, page - 1),
			pageSize: limit,
		}),
		[page],
	);

	const columns = useMemo(
		() =>
			columnHelper.columns([
				columnHelper.accessor("createdAt", {
					id: "createdAt",
					header: "Waktu Mutasi",
					cell: ({ row }) => (
						<span className="font-mono text-[11px] text-muted-foreground whitespace-nowrap">
							{DATE_TIME_FORMATTER.format(new Date(row.original.createdAt))}
						</span>
					),
				}),
				columnHelper.accessor("movementType", {
					id: "movementType",
					header: "Tipe Mutasi",
					cell: ({ row }) => (
						<Badge
							variant={movementBadgeVariant(row.original.movementType)}
							size="sm"
						>
							{MOVEMENT_TYPE_LABELS[row.original.movementType]}
						</Badge>
					),
				}),
				columnHelper.accessor("quantityDelta", {
					id: "quantityDelta",
					header: "Delta",
					cell: ({ row }) => {
						const delta = row.original.quantityDelta;
						return (
							<span
								className={cn(
									"font-mono tabular-nums text-xs font-semibold whitespace-nowrap",
									delta > 0
										? "text-emerald-700 dark:text-emerald-400"
										: "text-destructive",
								)}
							>
								{delta > 0 ? `+${delta}` : delta}
							</span>
						);
					},
				}),
				columnHelper.accessor("referenceType", {
					id: "reference",
					header: "Referensi",
					cell: ({ row }) => {
						const { referenceType, referenceId } = row.original;
						return (
							<div className="space-y-0.5 text-xs">
								<p className="font-medium text-foreground whitespace-nowrap">
									{REFERENCE_TYPE_LABELS[referenceType] ?? referenceType}
								</p>
								{referenceId ? (
									<p
										title={referenceId}
										className="font-mono text-[10px] text-muted-foreground truncate max-w-36"
									>
										{referenceId}
									</p>
								) : null}
							</div>
						);
					},
				}),
				columnHelper.accessor("actorName", {
					id: "actor",
					header: "Staf Pelaksana",
					cell: ({ row }) => {
						const { actorName, actorEmail, actorId } = row.original;
						if (!actorId && !actorName) {
							return (
								<span className="text-xs text-muted-foreground">
									Sistem Otomatis
								</span>
							);
						}
						return (
							<div className="space-y-0.5">
								<p className="text-xs font-medium text-foreground">
									{actorName || "Staff"}
								</p>
								{actorEmail ? (
									<p className="font-mono text-[10px] text-muted-foreground">
										{actorEmail}
									</p>
								) : (
									<p className="font-mono text-[10px] text-muted-foreground">
										{actorId}
									</p>
								)}
							</div>
						);
					},
				}),
				columnHelper.accessor("notes", {
					id: "notes",
					header: "Catatan",
					cell: ({ row }) => (
						<p className="text-xs text-muted-foreground max-w-xs wrap-break-word">
							{row.original.notes || "—"}
						</p>
					),
				}),
			]),
		[],
	);

	const table = useTable({
		features: ledgerTableFeatures,
		data,
		columns,
		getRowId: (row) => row.id,
		manualPagination: true,
		pageCount: paginationMeta.totalPages,
		rowCount: paginationMeta.total,
		state: {
			pagination: paginationState,
		},
		onPaginationChange: (updater) => {
			const nextPagination =
				typeof updater === "function" ? updater(paginationState) : updater;
			setPage(nextPagination.pageIndex + 1);
		},
	});

	return (
		<div className="space-y-4">
			{/* Variant Context + Filter */}
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border border-border bg-secondary/25 p-3.5">
				<div className="space-y-0.5">
					<p className="text-sm font-medium text-foreground">
						{variant.productName}
					</p>
					<p className="text-xs text-muted-foreground flex flex-wrap items-center gap-2">
						<span className="font-mono text-foreground">{variant.sku}</span>
						<span>·</span>
						<span className="inline-flex items-center gap-1.5">
							<span
								className="inline-block h-2.5 w-2.5 border border-border"
								style={{ backgroundColor: variant.colorHex }}
								aria-hidden="true"
							/>
							{variant.colorName}
						</span>
						<span>·</span>
						<span>Ukuran {variant.sizeLabel}</span>
					</p>
				</div>

				<div className="flex items-center gap-2">
					<Select
						value={movementType}
						onValueChange={(val) => {
							setMovementType(val as StockMovementType | "all");
							setPage(1);
						}}
					>
						<SelectTrigger
							size="sm"
							className="w-48 text-xs"
							aria-label="Filter tipe mutasi stok"
						>
							<SelectValue placeholder="Semua Tipe Mutasi" />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="all">Semua Tipe Mutasi</SelectItem>
							{STOCK_MOVEMENT_TYPES.map((typeOption) => (
								<SelectItem key={typeOption} value={typeOption}>
									{MOVEMENT_TYPE_LABELS[typeOption]}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
			</div>

			{/* Immutable Ledger Table */}
			<div className="border border-border bg-background overflow-x-auto">
				<table className="w-full text-left border-collapse">
					<thead>
						{table.getHeaderGroups().map((headerGroup) => (
							<tr
								key={headerGroup.id}
								className="border-b border-border bg-secondary/40 text-[11px] font-mono uppercase tracking-wider text-muted-foreground"
							>
								{headerGroup.headers.map((header) => (
									<th key={header.id} className="py-2.5 px-3.5 font-medium">
										{header.isPlaceholder
											? null
											: flexRender(
													header.column.columnDef.header,
													header.getContext(),
												)}
									</th>
								))}
							</tr>
						))}
					</thead>
					<tbody className="divide-y divide-border">
						{movementsQuery.isLoading ? (
							<tr>
								<td
									colSpan={columns.length}
									className="py-12 text-center text-xs text-muted-foreground"
								>
									<span className="inline-flex items-center gap-2">
										<Loader2 className="h-4 w-4 animate-spin" />
										Memuat riwayat mutasi stok...
									</span>
								</td>
							</tr>
						) : movementsQuery.isError ? (
							<tr>
								<td
									colSpan={columns.length}
									className="py-10 text-center text-xs text-destructive"
								>
									{movementsQuery.error instanceof Error
										? movementsQuery.error.message
										: "Gagal memuat riwayat mutasi stok."}
								</td>
							</tr>
						) : table.getRowModel().rows.length === 0 ? (
							<tr>
								<td
									colSpan={columns.length}
									className="py-12 text-center text-xs text-muted-foreground"
								>
									Belum ada catatan mutasi untuk filter yang dipilih.
								</td>
							</tr>
						) : (
							table.getRowModel().rows.map((row) => (
								<tr
									key={row.id}
									className={cn(
										"hover:bg-secondary/15 transition-colors",
										movementsQuery.isFetching && "opacity-75",
									)}
								>
									{row.getAllCells().map((cell) => (
										<td key={cell.id} className="py-3 px-3.5 align-top">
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

			{/* Footer: Immutable Audit Indicator + Pagination */}
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
				<p className="inline-flex items-center gap-1.5 text-[11px] font-mono text-muted-foreground">
					<Lock className="h-3 w-3 shrink-0" />
					<span>
						Append-Only Ledger · {paginationMeta.total} entri audit imutabel
					</span>
				</p>

				<div className="flex items-center gap-2">
					<span className="font-mono text-muted-foreground">
						Hal {paginationMeta.page} / {Math.max(1, paginationMeta.totalPages)}
					</span>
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
	);
}

export function StockMovementLedgerModal({
	open,
	onOpenChange,
	variant,
}: StockMovementLedgerModalProps) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<AnimatePresence>
				{open && variant ? (
					<DialogContent className="max-w-5xl p-6 gap-5">
						<div className="space-y-1 pr-10">
							<DialogTitle className="flex items-center gap-2">
								<History className="h-5 w-5 text-muted-foreground" />
								<span>Riwayat Mutasi Stok (Ledger Audit)</span>
							</DialogTitle>
							<DialogDescription className="text-xs">
								Jejak audit lengkap seluruh pergerakan stok fisik dan reservasi
								dari tabel{" "}
								<code className="font-mono text-foreground">
									stock_movements
								</code>
								.
							</DialogDescription>
						</div>

						<LedgerModalBody key={variant.id} variant={variant} />
					</DialogContent>
				) : null}
			</AnimatePresence>
		</Dialog>
	);
}
