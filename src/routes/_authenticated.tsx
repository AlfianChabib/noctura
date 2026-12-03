import {
	createFileRoute,
	Link,
	Outlet,
	redirect,
	useRouteContext,
} from "@tanstack/react-router";
import {
	Heart,
	LogOut,
	Package,
	ShieldCheck,
	ShoppingBag,
	User as UserIcon,
} from "lucide-react";
import { GuestCartDrawer } from "@/components/catalog/cart-drawer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useCartCount } from "@/hooks/use-cart-count";
import { authClient } from "@/lib/auth-client";
import { useWishlistQuery } from "@/lib/queries/wishlist";
import { getSessionFn } from "@/server/auth-helpers";
import { uiActions } from "@/store/ui.store";

export const Route = createFileRoute("/_authenticated")({
	beforeLoad: async ({ location }) => {
		const session = await getSessionFn();

		if (!session?.user) {
			throw redirect({
				to: "/auth/login",
				search: { redirect: location.href },
			});
		}

		if (session.user.banned || session.user.deletedAt) {
			throw redirect({
				to: "/auth/login",
				search: { redirect: location.href },
			});
		}

		return { user: session.user };
	},
	component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
	const { user } = useRouteContext({ from: "/_authenticated" });
	const bagCount = useCartCount();
	const { count: wishlistCount } = useWishlistQuery();

	const handleSignOut = async () => {
		await authClient.signOut({
			fetchOptions: {
				onSuccess: () => {
					window.location.href = "/";
				},
			},
		});
	};

	return (
		<div className="min-h-screen flex flex-col bg-background text-foreground print:min-h-0 print:bg-white print:text-black">
			{/* Top Account Navigation */}
			<header className="border-b border-border bg-background/95 backdrop-blur sticky top-0 z-40 print:hidden">
				<div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
					<div className="flex items-center gap-8">
						<Link
							to="/"
							className="font-display text-lg font-semibold tracking-[0.24em] text-foreground hover:opacity-80 transition-opacity"
						>
							NOCTURA
						</Link>

						<nav className="hidden md:flex items-center gap-6 text-xs uppercase tracking-widest text-muted-foreground font-sans">
							<Link
								to="/products"
								search={{}}
								className="hover:text-foreground transition-colors"
							>
								Storefront
							</Link>
							<Link
								to="/orders"
								activeProps={{ className: "text-foreground font-medium" }}
								className="hover:text-foreground transition-colors flex items-center gap-1.5"
							>
								<Package className="h-3.5 w-3.5" />
								Orders
							</Link>
							<Link
								to="/wishlist"
								activeProps={{ className: "text-foreground font-medium" }}
								className="hover:text-foreground transition-colors flex items-center gap-1.5"
							>
								<Heart className="h-3.5 w-3.5" />
								<span className="text-nowrap">
									Wishlist{wishlistCount > 0 ? ` (${wishlistCount})` : ""}
								</span>
							</Link>
							<Link
								to="/account"
								activeProps={{ className: "text-foreground font-medium" }}
								className="hover:text-foreground transition-colors flex items-center gap-1.5"
							>
								<UserIcon className="h-3.5 w-3.5" />
								Account
							</Link>
							<Link
								to="/privacy"
								activeProps={{ className: "text-foreground font-medium" }}
								className="hover:text-foreground transition-colors flex items-center gap-1.5"
							>
								<ShieldCheck className="h-3.5 w-3.5" />
								Privacy
							</Link>
						</nav>
					</div>

					<div className="flex items-center gap-3 sm:gap-4">
						<div className="hidden sm:flex items-center gap-2">
							<span className="text-xs text-muted-foreground">
								{user.email}
							</span>
							<Badge
								variant="outline"
								className="text-[10px] tracking-wider uppercase"
							>
								{user.role || "customer"}
							</Badge>
						</div>

						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => uiActions.openCartDrawer()}
							data-testid="account-bag-button"
							className="text-xs tracking-wider uppercase h-8 px-3 tabular-nums"
						>
							<ShoppingBag className="h-3 w-3 mr-1.5" />
							Bag ({bagCount})
						</Button>

						<Button
							variant="outline"
							size="sm"
							onClick={handleSignOut}
							className="text-xs tracking-wider uppercase h-8 px-3"
						>
							<LogOut className="h-3 w-3 mr-1.5" />
							Sign Out
						</Button>
					</div>
				</div>
			</header>

			{/* Main Protected Content */}
			<main className="flex-1 mx-auto max-w-7xl w-full px-4 sm:px-6 lg:px-8 py-8 sm:py-12 print:max-w-none print:p-0">
				<Outlet />
			</main>

			{/* Footer */}
			<footer className="border-t border-border py-8 text-center text-xs text-muted-foreground print:hidden">
				<div className="mx-auto max-w-7xl px-4 flex flex-col sm:flex-row items-center justify-between gap-4">
					<p className="tracking-widest uppercase">
						NOCTURA © 2026 — Client Portal
					</p>
					<div className="flex gap-6 text-[11px] tracking-wider uppercase">
						<Link to="/products" search={{}} className="hover:underline">
							Back to Storefront
						</Link>
						<Link to="/orders" className="hover:underline">
							My Orders
						</Link>
						<Link to="/wishlist" className="hover:underline">
							Saved Wishlist
						</Link>
						<Link to="/privacy" className="hover:underline">
							Privacy &amp; Data Rights
						</Link>
						<Link to="/privacy-policy" className="hover:underline">
							Privacy Policy
						</Link>
						<Link to="/terms" className="hover:underline">
							Terms &amp; Conditions
						</Link>
					</div>
				</div>
			</footer>
			<div className="print:hidden">
				<GuestCartDrawer />
			</div>
		</div>
	);
}
