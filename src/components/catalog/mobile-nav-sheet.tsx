import { Link } from "@tanstack/react-router";
import { AnimatePresence } from "framer-motion";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetTitle,
} from "@/components/ui/sheet";
import type { GenderAudience } from "@/shared/schemas/catalog";
import { uiActions } from "@/store/ui.store";

export function MobileNavSheet({
	open,
	departmentLinks,
	isAuthenticated,
	wishlistCount,
}: {
	open: boolean;
	departmentLinks: Array<{ label: string; genderAudience?: GenderAudience }>;
	isAuthenticated: boolean;
	wishlistCount: number;
}) {
	return (
		<Sheet open={open} onOpenChange={uiActions.setMobileMenuOpen}>
			<AnimatePresence>
				{open && (
					<SheetContent side="left" className="p-0">
						<div className="border-b border-border px-6 py-5">
							<SheetTitle>Navigation</SheetTitle>
							<SheetDescription className="sr-only">
								Browse NOCTURA departments
							</SheetDescription>
						</div>
						<nav className="flex flex-col divide-y divide-border px-6 py-2">
							{departmentLinks.map((item) => (
								<Link
									key={item.label}
									to="/products"
									search={
										item.genderAudience
											? { genderAudience: item.genderAudience }
											: {}
									}
									onClick={() => uiActions.closeMobileMenu()}
									className="flex h-12 items-center justify-between text-left text-sm font-medium text-foreground"
								>
									<span>{item.label}</span>
								</Link>
							))}
							<Link
								to="/wishlist"
								onClick={() => uiActions.closeMobileMenu()}
								className="flex h-12 items-center justify-between text-left text-sm font-medium text-foreground"
							>
								<span>
									Wishlist
									{isAuthenticated && wishlistCount > 0
										? ` (${wishlistCount})`
										: ""}
								</span>
							</Link>
							<Link
								to="/auth/login"
								onClick={() => uiActions.closeMobileMenu()}
								className="flex h-12 items-center justify-between text-left text-sm font-medium text-foreground"
							>
								<span>Account &amp; Sign In</span>
							</Link>
						</nav>
					</SheetContent>
				)}
			</AnimatePresence>
		</Sheet>
	);
}
