import { AlertTriangle, CheckCircle2, Clock, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { computeRealtimeDsrCountdown, MS_PER_HOUR } from "@/lib/privacy/dsr";
import { cn } from "@/lib/utils";
import {
	DSR_ESCALATION_HORIZON_HOURS,
	type DsrStatus,
} from "@/shared/schemas/privacy";

export interface DsrTimerBadgeProps {
	deadlineAt: string;
	status: DsrStatus;
	fallbackRemainingHours?: number;
	nowMs?: number;
	showExactCountdown?: boolean;
	className?: string;
}

export function DsrTimerBadge({
	deadlineAt,
	status,
	fallbackRemainingHours,
	nowMs,
	showExactCountdown = true,
	className,
}: DsrTimerBadgeProps) {
	// Derive initial timestamp from server-evaluated remainingHours so SSR & initial hydration match cleanly.
	const [liveNowMs, setLiveNowMs] = useState<number>(() => {
		if (typeof nowMs === "number") return nowMs;
		const parsedDeadline = Date.parse(deadlineAt);
		if (
			!Number.isNaN(parsedDeadline) &&
			typeof fallbackRemainingHours === "number"
		) {
			return parsedDeadline - fallbackRemainingHours * MS_PER_HOUR;
		}
		return !Number.isNaN(parsedDeadline) ? parsedDeadline : 0;
	});

	useEffect(() => {
		if (typeof nowMs === "number") {
			setLiveNowMs(nowMs);
			return;
		}

		setLiveNowMs(Date.now());
		if (status === "completed" || status === "rejected") {
			return;
		}

		const tickMs =
			Date.parse(deadlineAt) - Date.now() <=
			DSR_ESCALATION_HORIZON_HOURS * MS_PER_HOUR
				? 1000
				: 30_000;

		const timer = window.setInterval(() => {
			setLiveNowMs(Date.now());
		}, tickMs);

		return () => window.clearInterval(timer);
	}, [deadlineAt, status, nowMs]);

	const effectiveNowMs = typeof nowMs === "number" ? nowMs : liveNowMs;
	const countdown = computeRealtimeDsrCountdown(
		deadlineAt,
		status,
		effectiveNowMs,
	);

	if (countdown.slaState === "resolved") {
		return (
			<div className={cn("inline-flex flex-col items-start gap-1", className)}>
				<Badge
					variant={status === "completed" ? "success" : "muted"}
					className="font-mono text-[10px] uppercase gap-1.5"
				>
					<CheckCircle2 className="h-3 w-3 shrink-0" />
					<span>{countdown.headlineLabel}</span>
				</Badge>
			</div>
		);
	}

	if (countdown.slaState === "breached") {
		return (
			<div className={cn("inline-flex flex-col items-start gap-1", className)}>
				<Badge
					variant="danger"
					className="font-mono text-[10px] uppercase gap-1.5 border-red-600 bg-red-600 text-white dark:bg-red-700 dark:border-red-500"
				>
					<ShieldAlert className="h-3 w-3 shrink-0" />
					<span>{countdown.headlineLabel}</span>
				</Badge>
				{showExactCountdown && (
					<span className="font-mono tabular-nums text-[10px] text-red-700 dark:text-red-400">
						{countdown.countdownText}
					</span>
				)}
			</div>
		);
	}

	if (countdown.slaState === "warning_24h") {
		return (
			<div className={cn("inline-flex flex-col items-start gap-1", className)}>
				<Badge
					variant="danger"
					className="font-mono text-[10px] uppercase gap-1.5 animate-pulse border-red-500 bg-red-500/15 text-red-700 dark:text-red-300"
				>
					<span
						aria-hidden="true"
						className="h-2 w-2 rounded-full bg-red-600 dark:bg-red-400 animate-ping"
					/>
					<AlertTriangle className="h-3 w-3 shrink-0" />
					<span>{countdown.headlineLabel}</span>
				</Badge>
				{showExactCountdown && (
					<span className="font-mono tabular-nums text-[10px] text-red-700 dark:text-red-400">
						Hitung mundur: {countdown.countdownText}
					</span>
				)}
			</div>
		);
	}

	return (
		<div className={cn("inline-flex flex-col items-start gap-1", className)}>
			<Badge variant="info" className="font-mono text-[10px] uppercase gap-1.5">
				<Clock className="h-3 w-3 shrink-0" />
				<span>{countdown.headlineLabel}</span>
			</Badge>
			{showExactCountdown && (
				<span className="font-mono tabular-nums text-[10px] text-muted-foreground">
					Hitung mundur: {countdown.countdownText}
				</span>
			)}
		</div>
	);
}
