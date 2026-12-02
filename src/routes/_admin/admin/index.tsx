import { createFileRoute, useRouteContext } from "@tanstack/react-router";
import {
	AlertTriangle,
	Boxes,
	CheckCircle2,
	Clock,
	PackageCheck,
	ShieldCheck,
	Truck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { CATALOG_PRODUCTS } from "@/data/catalog";
import {
	useAdminDsrQueueQuery,
	useCheckDsrEscalationsMutation,
} from "@/lib/queries/privacy";
import { toastActions } from "@/store/toast.store";

export const Route = createFileRoute("/_admin/admin/")({
	component: AdminDashboardPage,
});

function AdminDashboardPage() {
	const { user, role } = useRouteContext({ from: "/_admin" });
	const canMonitorDsr = role === "admin" || role === "cs_staff";
	const dsrQueueQuery = useAdminDsrQueueQuery(
		{ status: "active", page: 1, limit: 5 },
		canMonitorDsr,
	);
	const escalationMutation = useCheckDsrEscalationsMutation();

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

	return (
		<div className="space-y-8">
			{/* Top Bar */}
			<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
				<div>
					<h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
						Operations & Logistics Dashboard
					</h1>
					<p className="text-sm text-muted-foreground mt-1">
						Live system overview for atelier inventory, fulfillment, and
						customer service operations.
					</p>
				</div>
				<div className="flex items-center gap-2">
					<Badge
						variant="outline"
						className="text-xs uppercase tracking-widest font-mono"
					>
						Environment: Production Ready
					</Badge>
					<Badge
						variant="default"
						className="text-xs uppercase tracking-widest font-mono"
					>
						Role: {role}
					</Badge>
				</div>
			</div>

			{/* Metric Cards */}
			<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
				<Card className="rounded-none border-border">
					<CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
						<CardTitle className="text-xs uppercase tracking-widest text-muted-foreground font-sans">
							Active Catalog Items
						</CardTitle>
						<Boxes className="h-4 w-4 text-muted-foreground" />
					</CardHeader>
					<CardContent>
						<div className="text-2xl font-bold font-mono">
							{CATALOG_PRODUCTS.length} SKUs
						</div>
						<p className="text-xs text-muted-foreground mt-1">
							Across 5 core categories
						</p>
					</CardContent>
				</Card>

				<Card className="rounded-none border-border">
					<CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
						<CardTitle className="text-xs uppercase tracking-widest text-muted-foreground font-sans">
							Fulfillment Queue
						</CardTitle>
						<Truck className="h-4 w-4 text-muted-foreground" />
					</CardHeader>
					<CardContent>
						<div className="text-2xl font-bold font-mono">Ready</div>
						<p className="text-xs text-muted-foreground mt-1">
							Direct warehouse dispatch
						</p>
					</CardContent>
				</Card>

				<Card className="rounded-none border-border">
					<CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
						<CardTitle className="text-xs uppercase tracking-widest text-muted-foreground font-sans">
							Quality Control (QC)
						</CardTitle>
						<PackageCheck className="h-4 w-4 text-muted-foreground" />
					</CardHeader>
					<CardContent>
						<div className="text-2xl font-bold font-mono">100% Passed</div>
						<p className="text-xs text-muted-foreground mt-1">
							Zero pending escalations
						</p>
					</CardContent>
				</Card>

				<Card className="rounded-none border-border">
					<CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
						<CardTitle className="text-xs uppercase tracking-widest text-muted-foreground font-sans">
							Auth & Guard Status
						</CardTitle>
						<ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
					</CardHeader>
					<CardContent>
						<div className="text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400">
							Enforced
						</div>
						<p className="text-xs text-muted-foreground mt-1">
							SSR & RPC layout protection
						</p>
					</CardContent>
				</Card>
			</div>

			{/* Operational Role Access Matrix */}
			<div className="grid gap-6 md:grid-cols-2">
				<Card className="rounded-none border-border">
					<CardHeader>
						<CardTitle className="text-base uppercase tracking-wider font-sans">
							Role Access Privileges
						</CardTitle>
						<CardDescription className="text-xs">
							Current permissions granted to your active session:{" "}
							<span className="font-semibold text-foreground">
								{user.email}
							</span>
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-3 font-sans text-xs">
						<div className="flex items-center justify-between py-2 border-b border-border">
							<span className="text-muted-foreground">
								Catalog & Merchandising
							</span>
							<Badge
								variant={
									role === "admin" || role === "merchandiser"
										? "default"
										: "secondary"
								}
							>
								{role === "admin" || role === "merchandiser"
									? "Full Access"
									: "Read-Only"}
							</Badge>
						</div>
						<div className="flex items-center justify-between py-2 border-b border-border">
							<span className="text-muted-foreground">
								Order Shipments & Warehouse QC
							</span>
							<Badge
								variant={
									role === "admin" || role === "warehouse_staff"
										? "default"
										: "secondary"
								}
							>
								{role === "admin" || role === "warehouse_staff"
									? "Full Access"
									: "Read-Only"}
							</Badge>
						</div>
						<div className="flex items-center justify-between py-2 border-b border-border">
							<span className="text-muted-foreground">
								Customer Service & RMA Approvals
							</span>
							<Badge
								variant={
									role === "admin" || role === "cs_staff"
										? "default"
										: "secondary"
								}
							>
								{role === "admin" || role === "cs_staff"
									? "Full Access"
									: "Read-Only"}
							</Badge>
						</div>
						<div className="flex items-center justify-between py-2">
							<span className="text-muted-foreground">
								User Management & System Settings
							</span>
							<Badge variant={role === "admin" ? "default" : "secondary"}>
								{role === "admin" ? "Admin Only" : "Restricted"}
							</Badge>
						</div>
					</CardContent>
				</Card>

				<Card className="rounded-none border-border">
					<CardHeader>
						<CardTitle className="text-base uppercase tracking-wider font-sans">
							System Infrastructure
						</CardTitle>
						<CardDescription className="text-xs">
							Underlying TanStack Start, Database, and Auth status.
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-3 text-xs">
						<div className="flex items-center gap-2 text-muted-foreground">
							<CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
							<span>
								QueryClient instantiated per SSR request (No cache leaks)
							</span>
						</div>
						<div className="flex items-center gap-2 text-muted-foreground">
							<CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
							<span>
								Pathless layout guards:{" "}
								<code className="font-mono">/_authenticated</code> and{" "}
								<code className="font-mono">/_admin</code>
							</span>
						</div>
						<div className="flex items-center gap-2 text-muted-foreground">
							<CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
							<span>
								RPC server function:{" "}
								<code className="font-mono">getSessionFn()</code> via Better
								Auth
							</span>
						</div>
						<div className="flex items-center gap-2 text-muted-foreground">
							<CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
							<span>
								Database ORM: Drizzle ORM + Neon PostgreSQL Serverless
							</span>
						</div>
					</CardContent>
				</Card>
			</div>

			{canMonitorDsr && (
				<Card className="rounded-none border-border">
					<CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
						<div>
							<CardTitle className="text-base uppercase tracking-wider font-sans">
								Antrean Hak Subjek Data UU PDP (SLA 72 Jam Kalender)
							</CardTitle>
							<CardDescription className="text-xs">
								Pemantauan tiket DSR aktif &amp; peringatan eskalasi H-24 jam
								sesuai PP No. 33 Tahun 2026.
							</CardDescription>
						</div>
						{role === "admin" && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={escalationMutation.isPending}
								onClick={() => void handleRunEscalationSweep()}
								className="rounded-none text-xs uppercase tracking-wider self-start sm:self-auto"
							>
								<AlertTriangle className="h-3.5 w-3.5 mr-1.5" />
								<span>Cek Eskalasi H-24j</span>
							</Button>
						)}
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
												className="p-3 flex flex-wrap items-center justify-between gap-2"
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
