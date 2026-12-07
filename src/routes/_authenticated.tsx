import { useQueryClient } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	Outlet,
	redirect,
	useRouteContext,
} from "@tanstack/react-router";
import { AnimatePresence } from "framer-motion";
import {
	Heart,
	LogOut,
	Menu,
	Package,
	ShieldCheck,
	ShoppingBag,
	Store,
	User as UserIcon,
} from "lucide-react";
import { useState } from "react";
import { GuestCartDrawer } from "@/components/catalog/cart-drawer";
import {
	renderStaffNavIcon,
	StorefrontAuthControl,
} from "@/components/catalog/storefront-user-menu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetTitle,
} from "@/components/ui/sheet";
import { useCartCount } from "@/hooks/use-cart-count";
import { authClient } from "@/lib/auth-client";
import { cartKeys } from "@/lib/queries/cart";
import { useWishlistQuery, wishlistKeys } from "@/lib/queries/wishlist";
import { getRoleNavigationConfig } from "@/lib/role-navigation";
import { getUserDisplayName, getUserInitials } from "@/lib/user-display";
import { getSessionFn } from "@/server/auth-helpers";
import { toastActions } from "@/store/toast.store";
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
	const queryClient = useQueryClient();
	const [mobileNavOpen, setMobileNavOpen] = useState(false);
	const [isSigningOut, setIsSigningOut] = useState(false);
	const roleConfig = getRoleNavigationConfig(user.role);

	const handleSignOut = async () => {
		if (isSigningOut) return;
		setIsSigningOut(true);
		try {
			const res = await authClient.signOut();
			if (res?.error) {
				toastActions.error(
					"Sign out failed",
					res.error.message || "Please try again.",
				);
				return;
			}
			queryClient.removeQueries({ queryKey: wishlistKeys.all });
			queryClient.removeQueries({ queryKey: cartKeys.all });
			window.location.href = "/";
		} catch (err) {
			toastActions.error(
				"Sign out failed",
				err instanceof Error ? err.message : "Please try again.",
			);
		} finally {
			setIsSigningOut(false);
		}
	};

	return (
		<div className="min-h-screen flex flex-col bg-background text-foreground print:min-h-0 print:bg-white print:text-black">
			{/* Top Account Navigation */}
			<header className="border-b border-border bg-background/95 backdrop-blur sticky top-0 z-40 print:hidden">
				<div className="mx-auto max-w-7xl px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
					<div className="flex items-center gap-2 sm:gap-8">
						<button
							type="button"
							onClick={() => setMobileNavOpen(true)}
							aria-label="Open account navigation menu"
							className="inline-flex size-9 sm:size-10 items-center justify-center rounded-none text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring md:hidden"
						>
							<Menu className="h-4 w-4 stroke-[1.5]" />
						</button>

						<Link
							to="/"
							className="font-display text-[17px] sm:text-lg font-semibold tracking-[0.22em] sm:tracking-[0.24em] text-foreground hover:opacity-80 transition-opacity whitespace-nowrap"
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

					<div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
						<StorefrontAuthControl
							mounted
							user={user}
							surface="account"
							wishlistCount={wishlistCount}
							isSigningOut={isSigningOut}
							onSignOut={handleSignOut}
						/>

						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => uiActions.openCartDrawer()}
							data-testid="account-bag-button"
							className="text-xs tracking-wider uppercase h-9 sm:h-10 px-2.5 sm:px-3.5 tabular-nums"
						>
							<ShoppingBag className="h-3.5 w-3.5 sm:mr-1.5 stroke-[1.5]" />
							<span className="hidden sm:inline">Bag </span>({bagCount})
						</Button>
					</div>
				</div>
			</header>

			<Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
				<AnimatePresence>
					{mobileNavOpen && (
						<SheetContent side="left" className="p-0 overflow-y-auto">
							<div className="border-b border-border px-6 py-5">
								<SheetTitle>Client Portal</SheetTitle>
								<SheetDescription className="sr-only">
									Navigate your account, orders, and preferences
								</SheetDescription>
							</div>

							<div className="flex items-center gap-3 border-b border-border bg-secondary/40 px-6 py-4">
								<span
									aria-hidden="true"
									className="flex size-9 shrink-0 items-center justify-center bg-foreground font-mono text-xs font-medium tracking-wider uppercase text-background"
								>
									{getUserInitials(user.name, user.email)}
								</span>
								<div className="min-w-0 flex-1 flex flex-col gap-0.5">
									<div className="flex items-center gap-2">
										<span className="truncate text-sm font-medium text-foreground">
											{getUserDisplayName(user)}
										</span>
										<Badge
											variant={roleConfig.isStaff ? "default" : "outline"}
											size="sm"
											className="font-mono text-[9px] uppercase tracking-wider shrink-0"
										>
											{roleConfig.roleLabel}
										</Badge>
									</div>
									<span className="truncate text-xs text-muted-foreground">
										{user.email}
									</span>
								</div>
							</div>

							<nav className="flex flex-col divide-y divide-border px-6 py-2">
								<Link
									to="/products"
									search={{}}
									onClick={() => setMobileNavOpen(false)}
									className="flex h-12 items-center justify-between text-left text-sm font-medium text-foreground"
								>
									<span>Storefront</span>
									<Store className="h-4 w-4 stroke-[1.5] text-muted-foreground" />
								</Link>
								<Link
									to="/orders"
									onClick={() => setMobileNavOpen(false)}
									className="flex h-12 items-center justify-between text-left text-sm font-medium text-foreground"
								>
									<span>My Orders</span>
									<Package className="h-4 w-4 stroke-[1.5] text-muted-foreground" />
								</Link>
								<Link
									to="/wishlist"
									onClick={() => setMobileNavOpen(false)}
									className="flex h-12 items-center justify-between text-left text-sm font-medium text-foreground"
								>
									<span>
										Saved Wishlist
										{wishlistCount > 0 ? ` (${wishlistCount})` : ""}
									</span>
									<Heart className="h-4 w-4 stroke-[1.5] text-muted-foreground" />
								</Link>
								<Link
									to="/account"
									onClick={() => setMobileNavOpen(false)}
									className="flex h-12 items-center justify-between text-left text-sm font-medium text-foreground"
								>
									<span>My Account</span>
									<UserIcon className="h-4 w-4 stroke-[1.5] text-muted-foreground" />
								</Link>
								<Link
									to="/privacy"
									onClick={() => setMobileNavOpen(false)}
									className="flex h-12 items-center justify-between text-left text-sm font-medium text-foreground"
								>
									<span>Privacy Center</span>
									<ShieldCheck className="h-4 w-4 stroke-[1.5] text-muted-foreground" />
								</Link>

								{roleConfig.isStaff && (
									<>
										<div className="py-2.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
											Staff Operations · {roleConfig.roleLabel}
										</div>
										{roleConfig.staffLinks.map((item) => (
											<Link
												key={item.id}
												to={item.to}
												onClick={() => setMobileNavOpen(false)}
												className="flex h-12 items-center justify-between text-left text-sm font-medium text-foreground [&_svg]:size-4 [&_svg]:text-muted-foreground"
											>
												<span className="flex items-center gap-2">
													<span>{item.label}</span>
													{item.access === "read" && (
														<span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
															Read
														</span>
													)}
												</span>
												{renderStaffNavIcon(item.id)}
											</Link>
										))}
									</>
								)}

								<button
									type="button"
									disabled={isSigningOut}
									onClick={() => {
										setMobileNavOpen(false);
										void handleSignOut();
									}}
									className="flex h-12 items-center justify-between text-left text-sm font-medium text-destructive disabled:opacity-50"
								>
									<span>{isSigningOut ? "Signing out..." : "Sign Out"}</span>
									<LogOut className="h-4 w-4 stroke-[1.5]" />
								</button>
							</nav>
						</SheetContent>
					)}
				</AnimatePresence>
			</Sheet>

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
					<div className="flex flex-wrap justify-center gap-6 text-[11px] tracking-wider uppercase">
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
