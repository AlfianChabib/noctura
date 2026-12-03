import { AlertTriangle, CheckCircle2, Clock, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
	DSR_ESCALATION_HORIZON_HOURS,
	type DsrSlaState,
	type DsrStatus,
} from "@/shared/schemas/privacy";

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;

export interface RealtimeDsrCountdown {
	slaState: DsrSlaState;
	remainingMs: number;
	remainingHours: number;
	headlineLabel: string;
	countdownText: string;
}

function padTwo(value: number): string {
	return String(Math.max(0, Math.floor(value))).padStart(2, "0");
}

function formatDurationParts(absMs: number): string {
	const totalSeconds = Math.max(0, Math.floor(absMs / MS_PER_SECOND));
	const hours = Math.floor(totalSeconds / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const seconds = totalSeconds % 60;
	return `${hours}j ${padTwo(minutes)}m ${padTwo(seconds)}d`;
}

/**
 * Pure SLA countdown evaluator (`deadline_at - NOW()`) used by both the live UI badge and unit tests.
 */
export function computeRealtimeDsrCountdown(
	deadlineAt: string | Date,
	status: DsrStatus,
	nowMs: number,
	horizonHours = DSR_ESCALATION_HORIZON_HOURS,
): RealtimeDsrCountdown {
	const deadlineMs =
		deadlineAt instanceof Date ? deadlineAt.getTime() : Date.parse(deadlineAt);
	const remainingMs = Number.isNaN(deadlineMs) ? 0 : deadlineMs - nowMs;
	const remainingHours = Math.round((remainingMs / MS_PER_HOUR) * 10) / 10;

	if (status === "completed" || status === "rejected") {
		return {
			slaState: "resolved",
			remainingMs,
			remainingHours,
			headlineLabel:
				status === "completed" ? "Selesai Tepat Waktu" : "Ditolak DPO",
			countdownText: "SLA Ditutup",
		};
	}

	if (remainingMs <= 0) {
		const overdueMs = Math.abs(remainingMs);
		return {
			slaState: "breached",
			remainingMs,
			remainingHours,
			headlineLabel: "SLA Breached - Risiko Sanksi Denda UU PDP",
			countdownText: `Lewat ${formatDurationParts(overdueMs)}`,
		};
	}

	const displayHours = Math.max(
		0,
		Math.ceil((remainingMs / MS_PER_HOUR) * 10) / 10,
	);
	const wholeHours = Math.max(0, Math.floor(remainingMs / MS_PER_HOUR));
	const formattedHours = Number.isInteger(displayHours)
		? String(displayHours)
		: displayHours.toFixed(1);

	if (remainingMs <= horizonHours * MS_PER_HOUR) {
		return {
			slaState: "warning_24h",
			remainingMs,
			remainingHours,
			headlineLabel: `Urgent SLA Alert - Sisa ${formattedHours} jam`,
			countdownText: formatDurationParts(remainingMs),
		};
	}

	return {
		slaState: "healthy",
		remainingMs,
		remainingHours,
		headlineLabel: `Sisa ${wholeHours} jam`,
		countdownText: formatDurationParts(remainingMs),
	};
}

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
