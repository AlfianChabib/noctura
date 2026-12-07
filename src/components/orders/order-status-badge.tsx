import { Badge, type BadgeProps } from "@/components/ui/badge";
import { getOrderStatusMeta } from "@/lib/orders/status";
import { cn } from "@/lib/utils";

export interface OrderStatusBadgeProps {
	orderStatus: string;
	size?: BadgeProps["size"];
	showNextStep?: boolean;
	className?: string;
	descriptionClassName?: string;
}

export function OrderStatusBadge({
	orderStatus,
	size = "default",
	showNextStep = false,
	className,
	descriptionClassName,
}: OrderStatusBadgeProps) {
	const meta = getOrderStatusMeta(orderStatus);

	if (!showNextStep) {
		return (
			<Badge variant={meta.badgeVariant} size={size} className={className}>
				{meta.label}
			</Badge>
		);
	}

	return (
		<div className={cn("space-y-1.5", className)}>
			<Badge variant={meta.badgeVariant} size={size}>
				{meta.label}
			</Badge>
			<p
				className={cn(
					"text-xs leading-relaxed text-muted-foreground",
					descriptionClassName,
				)}
			>
				{meta.nextStep}
			</p>
		</div>
	);
}
