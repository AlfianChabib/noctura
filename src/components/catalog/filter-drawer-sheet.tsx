import { AnimatePresence } from "framer-motion";
import {
	CatalogFilterPanel,
	type StorefrontSearchUpdater,
} from "@/components/catalog/filter-sidebar";
import { Button } from "@/components/ui/button";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetTitle,
} from "@/components/ui/sheet";
import {
	countActiveStorefrontFilters,
	type StorefrontProductsSearchState,
} from "@/lib/params/catalog-products";
import type { CatalogFacetsResponse } from "@/shared/types/catalog";

export interface FilterDrawerSheetProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	params: StorefrontProductsSearchState;
	facets?: CatalogFacetsResponse;
	totalMatchingCount: number;
	onUpdateParams: StorefrontSearchUpdater;
	onResetAll: () => void;
}

export function FilterDrawerSheet({
	open,
	onOpenChange,
	params,
	facets,
	totalMatchingCount,
	onUpdateParams,
	onResetAll,
}: FilterDrawerSheetProps) {
	const activeCount = countActiveStorefrontFilters(params);

	return (
		<Sheet open={open} onOpenChange={onOpenChange}>
			<AnimatePresence>
				{open && (
					<SheetContent
						side="right"
						className="flex h-full w-full flex-col p-0 sm:max-w-110"
					>
						<div className="border-b border-border px-6 py-5">
							<div className="pr-10">
								<SheetTitle className="font-display text-sm font-medium tracking-[0.08em] uppercase">
									Filter Collection
								</SheetTitle>
								<SheetDescription className="mt-1 text-xs text-muted-foreground tabular-nums">
									{totalMatchingCount}{" "}
									{totalMatchingCount === 1 ? "piece" : "pieces"} available
								</SheetDescription>
							</div>
						</div>

						<div className="flex-1 overflow-y-auto px-6 py-4">
							<CatalogFilterPanel
								params={params}
								facets={facets}
								onUpdateParams={onUpdateParams}
								onResetAll={onResetAll}
							/>
						</div>

						<div className="border-t border-border bg-background p-4 flex items-center gap-3">
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={activeCount === 0}
								onClick={onResetAll}
								className="flex-1 uppercase font-mono tracking-wider text-xs"
							>
								Reset All
							</Button>
							<Button
								type="button"
								variant="default"
								size="sm"
								onClick={() => onOpenChange(false)}
								className="flex-2 uppercase font-mono tracking-wider text-xs font-medium"
							>
								View {totalMatchingCount}{" "}
								{totalMatchingCount === 1 ? "Piece" : "Pieces"}
							</Button>
						</div>
					</SheetContent>
				)}
			</AnimatePresence>
		</Sheet>
	);
}
