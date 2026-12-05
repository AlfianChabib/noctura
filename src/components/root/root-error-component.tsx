import { type ErrorComponentProps, Link } from "@tanstack/react-router";
import { RootStatusShell } from "@/components/root/root-status-shell";

export function RootErrorComponent({ error, reset }: ErrorComponentProps) {
	const errorMessage =
		error instanceof Error
			? error.message
			: typeof error === "string"
				? error
				: "An unexpected error occurred during rendering.";

	return (
		<RootStatusShell
			title="Application Notice"
			description={errorMessage}
			actions={
				<>
					<button
						type="button"
						onClick={() => reset()}
						className="px-4 py-2 border border-border text-xs uppercase tracking-wider hover:bg-muted/30 transition-colors"
					>
						Try Again
					</button>
					<Link
						to="/"
						className="px-4 py-2 bg-foreground text-background text-xs uppercase tracking-wider hover:opacity-90 transition-opacity"
					>
						Storefront
					</Link>
				</>
			}
		/>
	);
}
