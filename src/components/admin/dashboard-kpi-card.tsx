import { Link } from "@tanstack/react-router";
import { ArrowUpRight, type LucideIcon, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { KpiTone } from "@/lib/admin/dashboard-kpi";
import { cn } from "@/lib/utils";

export type KpiLinkTarget =
	| { to: "/admin/orders"; search: { status: "paid" | "shipped" } }
	| { to: "/admin/inventory"; search: { stockStatus: "low_stock" } }
	| { to: "/admin/returns"; search: { tab: "requested" | "item_shipped_back" } }
	| { to: "/admin/privacy" }
	| { to: "/admin/products"; search: { status: "published" } };

export interface KpiCardConfig {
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

export function DashboardKpiCard({ card }: { card: KpiCardConfig }) {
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
