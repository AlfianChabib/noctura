import { AlertTriangle, Clock, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type {
	DsrRequestDto,
	DsrSlaState,
	DsrStatus,
} from "@/shared/schemas/privacy";

export const DSR_STATUS_LABELS: Record<DsrStatus, string> = {
	submitted: "Diajukan",
	verifying: "Verifikasi Identitas",
	in_progress: "Diproses DPO",
	completed: "Selesai",
	rejected: "Ditolak",
};

export function DsrSlaBadge({ ticket }: { ticket: DsrRequestDto }) {
	const state: DsrSlaState = ticket.slaState;
	if (state === "resolved") {
		return (
			<Badge variant="secondary" className="font-mono text-[10px] uppercase">
				Selesai ({DSR_STATUS_LABELS[ticket.status]})
			</Badge>
		);
	}
	if (state === "breached") {
		return (
			<Badge variant="danger" className="font-mono text-[10px] uppercase gap-1">
				<ShieldAlert className="h-3 w-3" />
				<span>SLA Terlewati ({ticket.remainingHours}j)</span>
			</Badge>
		);
	}
	if (state === "warning_24h") {
		return (
			<Badge
				variant="warning"
				className="font-mono text-[10px] uppercase gap-1"
			>
				<AlertTriangle className="h-3 w-3" />
				<span>Urgent H-24j · Sisa {ticket.remainingHours} jam</span>
			</Badge>
		);
	}
	return (
		<Badge
			variant="outline"
			className="font-mono text-[10px] uppercase gap-1 text-foreground"
		>
			<Clock className="h-3 w-3" />
			<span>SLA 72j · Sisa {ticket.remainingHours} jam</span>
		</Badge>
	);
}
