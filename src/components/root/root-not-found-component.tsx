import { Link } from "@tanstack/react-router";
import { RootStatusShell } from "@/components/root/root-status-shell";

export function RootNotFoundComponent() {
	return (
		<RootStatusShell
			eyebrow="404 Not Found"
			title="Page Not Found"
			description="The page or collection piece you are looking for may have been moved or is no longer available."
			actions={
				<>
					<button
						type="button"
						onClick={() => window.history.back()}
						className="px-4 py-2 border border-border text-xs uppercase tracking-wider hover:bg-muted/30 transition-colors"
					>
						Go Back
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
