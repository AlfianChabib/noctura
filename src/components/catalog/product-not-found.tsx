import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { StorefrontShell } from "@/components/catalog/storefront-shell";
import { Button } from "@/components/ui/button";

export function ProductNotFoundPage() {
	const [searchDraft, setSearchDraft] = useState("");
	const navigate = useNavigate();

	return (
		<StorefrontShell
			searchValue={searchDraft}
			onSearchChange={setSearchDraft}
			onSearchSubmit={(query) => {
				const trimmed = query.trim();
				void navigate({
					to: "/products",
					search: trimmed ? { search: trimmed } : {},
				});
			}}
		>
			<section className="mx-auto flex max-w-360 flex-col items-center justify-center px-4 py-24 text-center sm:px-8 lg:px-12">
				<div className="max-w-md space-y-5 border border-border p-10">
					<p className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
						404 · Piece Unavailable
					</p>
					<h1 className="font-display text-2xl font-medium tracking-[-0.02em] text-foreground">
						Product Not Found
					</h1>
					<p className="text-xs leading-relaxed text-muted-foreground">
						This garment is no longer available or is currently archived from
						our storefront catalog.
					</p>
					<div className="pt-2">
						<Button asChild variant="outline" size="sm">
							<Link to="/products" search={{}}>
								<ArrowLeft className="h-3.5 w-3.5 stroke-[1.5]" />
								<span>Browse Catalog</span>
							</Link>
						</Button>
					</div>
				</div>
			</section>
		</StorefrontShell>
	);
}
