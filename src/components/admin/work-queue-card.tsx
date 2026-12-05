import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface WorkQueueCardProps {
	title: string;
	description: string;
	headerAction: ReactNode;
	isLoading: boolean;
	isError: boolean;
	errorMessage: string;
	onRetry: () => void;
	isEmpty?: boolean;
	emptyState?: ReactNode;
	className?: string;
	children: ReactNode;
}

export function WorkQueueCard({
	title,
	description,
	headerAction,
	isLoading,
	isError,
	errorMessage,
	onRetry,
	isEmpty = false,
	emptyState,
	className,
	children,
}: WorkQueueCardProps) {
	return (
		<Card className={cn("border border-border bg-card p-4 sm:p-5", className)}>
			<CardHeader className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
				<div className="space-y-1">
					<CardTitle className="text-base font-semibold tracking-tight">
						{title}
					</CardTitle>
					<CardDescription>{description}</CardDescription>
				</div>
				<div className="shrink-0 self-start">{headerAction}</div>
			</CardHeader>
			<CardContent className="pt-4">
				{isLoading ? (
					<div
						className="border border-border divide-y divide-border"
						aria-busy="true"
					>
						<div className="p-3 space-y-2">
							<div className="h-4 w-44 bg-muted animate-pulse" />
							<div className="h-3 w-64 bg-muted animate-pulse" />
						</div>
						<div className="p-3 space-y-2">
							<div className="h-4 w-40 bg-muted animate-pulse" />
							<div className="h-3 w-56 bg-muted animate-pulse" />
						</div>
						<div className="p-3 space-y-2">
							<div className="h-4 w-48 bg-muted animate-pulse" />
							<div className="h-3 w-52 bg-muted animate-pulse" />
						</div>
					</div>
				) : isError ? (
					<div className="border border-destructive/40 bg-destructive/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
						<p className="text-xs text-destructive/90">{errorMessage}</p>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={onRetry}
							className="h-7 px-2.5 text-[11px] shrink-0 self-start sm:self-auto"
						>
							<RefreshCw className="h-3 w-3" />
							<span>Muat ulang</span>
						</Button>
					</div>
				) : isEmpty ? (
					<div className="border border-dashed border-border p-5 text-center">
						{emptyState}
					</div>
				) : (
					children
				)}
			</CardContent>
		</Card>
	);
}
