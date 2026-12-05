import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

export interface RootStatusShellProps {
	eyebrow?: string;
	title: string;
	description: string;
	actions: ReactNode;
}

export function RootStatusShell({
	eyebrow,
	title,
	description,
	actions,
}: RootStatusShellProps) {
	return (
		<div className="min-h-screen flex flex-col items-center justify-center p-6 bg-background text-foreground">
			<div className="max-w-md w-full text-center space-y-4 p-8 border border-border">
				<Link
					to="/"
					className="font-display text-xl font-bold tracking-[0.24em] uppercase block hover:opacity-80 transition-opacity"
				>
					NOCTURA
				</Link>
				<div className="space-y-1.5">
					{eyebrow ? (
						<p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
							{eyebrow}
						</p>
					) : null}
					<h1 className="text-sm font-semibold tracking-wider uppercase">
						{title}
					</h1>
					<p className="text-xs text-muted-foreground leading-relaxed">
						{description}
					</p>
				</div>
				<div className="pt-4 flex gap-3 justify-center">{actions}</div>
			</div>
		</div>
	);
}
