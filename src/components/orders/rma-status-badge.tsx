import { Badge } from "@/components/ui/badge";
import { getRmaStatusMeta } from "@/lib/orders/rma";
import { cn } from "@/lib/utils";

export interface RmaStatusBadgeProps {
	status: string;
	showDescription?: boolean;
	className?: string;
}

export function RmaStatusBadge({
	status,
	showDescription = false,
	className,
}: RmaStatusBadgeProps) {
	const meta = getRmaStatusMeta(status);

	if (!showDescription) {
		return (
			<Badge variant={meta.badgeVariant} className={className}>
				{meta.label}
			</Badge>
		);
	}

	return (
		<div className={cn("space-y-1.5", className)}>
			<Badge variant={meta.badgeVariant}>{meta.label}</Badge>
			<p className="text-xs leading-relaxed text-muted-foreground">
				{meta.description}
			</p>
		</div>
	);
}
