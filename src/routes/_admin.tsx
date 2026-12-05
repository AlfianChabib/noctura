import { useQueryClient } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	Outlet,
	redirect,
	useRouteContext,
} from "@tanstack/react-router";
import { AnimatePresence } from "framer-motion";
import { LogOut, Menu, Store } from "lucide-react";
import { useState } from "react";
import {
	getUserDisplayName,
	getUserInitials,
	renderClientNavIcon,
	renderStaffNavIcon,
	StorefrontAuthControl,
} from "@/components/catalog/storefront-user-menu";
import { ThemeToggle } from "@/components/common/theme-toggle";
import { Badge } from "@/components/ui/badge";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetTitle,
} from "@/components/ui/sheet";
import { isStaffRole } from "@/lib/auth-access";
import { authClient } from "@/lib/auth-client";
import { cartKeys } from "@/lib/queries/cart";
import { wishlistKeys } from "@/lib/queries/wishlist";
import { getRoleNavigationConfig } from "@/lib/role-navigation";
import { getSessionFn } from "@/server/auth-helpers";
import { toastActions } from "@/store/toast.store";

export const Route = createFileRoute("/_admin")({
	beforeLoad: async ({ location }) => {
		const session = await getSessionFn();

		// 1. If not logged in, redirect to login with return path
		if (!session?.user) {
			throw redirect({
				to: "/auth/login",
				search: { redirect: location.href },
			});
		}

		// 2. If banned or anonymized/deleted, deny access
		if (session.user.banned || session.user.deletedAt) {
			throw redirect({
				to: "/unauthorized",
			});
		}

		// 3. Verify user has an authorized staff role
		const userRole = session.user.role;
		if (!isStaffRole(userRole)) {
			throw redirect({
				to: "/unauthorized",
			});
		}

		return {
			user: session.user,
			role: userRole,
		};
	},
	component: AdminLayout,
});

function AdminLayout() {
	const { user, role } = useRouteContext({ from: "/_admin" });
	const queryClient = useQueryClient();
	const [mobileNavOpen, setMobileNavOpen] = useState(false);
	const [isSigningOut, setIsSigningOut] = useState(false);
	const roleConfig = getRoleNavigationConfig(role);
	const operationalModules = roleConfig.staffLinks.filter(
		(item) => item.id !== "dashboard",
	);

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
		<div className="min-h-screen flex flex-col bg-background text-foreground">
			{/* Admin Header */}
			<header className="border-b border-border bg-card/60 backdrop-blur sticky top-0 z-40 print:hidden">
				<div className="mx-auto max-w-7xl px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
					<div className="flex items-center gap-2 sm:gap-6 min-w-0">
						<button
							type="button"
							onClick={() => setMobileNavOpen(true)}
							aria-label="Open staff navigation menu"
							className="inline-flex size-9 sm:size-10 items-center justify-center rounded-none text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring lg:hidden shrink-0"
						>
							<Menu className="h-4 w-4 stroke-[1.5]" />
						</button>

						<Link
							to="/admin"
							className="font-display text-sm sm:text-base font-bold tracking-[0.2em] sm:tracking-[0.22em] text-foreground flex items-center gap-2 whitespace-nowrap shrink-0"
						>
							<span>NOCTURA</span>
							<span className="text-[10px] sm:text-xs font-mono font-normal px-1.5 sm:px-2 py-0.5 bg-foreground text-background">
								ATELIER OPS
							</span>
						</Link>

						{/* <nav className="hidden lg:flex items-center gap-5 text-xs uppercase tracking-widest text-muted-foreground font-sans">
							{roleConfig.staffLinks.map((item) => (
								<Link
									key={item.id}
									to={item.to}
									activeOptions={
										item.id === "dashboard" ? { exact: true } : undefined
									}
									activeProps={{ className: "text-foreground font-medium" }}
									className="hover:text-foreground transition-colors flex items-center gap-1.5 whitespace-nowrap [&_svg]:size-3.5"
								>
									{renderStaffNavIcon(item.id)}
									<span>{item.shortLabel}</span>
								</Link>
							))}
							<Link
								to="/"
								className="hover:text-foreground transition-colors flex items-center gap-1.5 whitespace-nowrap"
							>
								<Store className="h-3.5 w-3.5" />
								View Store
							</Link>
						</nav> */}
					</div>

					<div className="flex items-center gap-2 shrink-0">
						<ThemeToggle />
						<StorefrontAuthControl
							mounted
							user={{ ...user, role }}
							// surface="admin"
							isSigningOut={isSigningOut}
							onSignOut={handleSignOut}
						/>
					</div>
				</div>
			</header>

			{/* Sub-header navigation bar for role-authorized operational modules */}
			<div className="border-b border-border bg-muted/20 print:hidden hidden md:flex">
				<div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-2.5 flex items-center gap-6 overflow-x-auto text-xs tracking-wider uppercase text-muted-foreground font-sans">
					{operationalModules.map((item) => (
						<Link
							key={item.id}
							to={item.to}
							activeProps={{ className: "text-foreground font-medium" }}
							className="flex items-center gap-1.5 hover:text-foreground transition-colors whitespace-nowrap [&_svg]:size-3.5"
						>
							{renderStaffNavIcon(item.id)}
							<span>{item.label}</span>
							{item.access === "read" && (
								<span className="font-mono text-[9px] border border-border px-1 py-0.5 text-muted-foreground">
									Read
								</span>
							)}
						</Link>
					))}
				</div>
			</div>

			<Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
				<AnimatePresence>
					{mobileNavOpen && (
						<SheetContent side="left" className="p-0 overflow-y-auto">
							<div className="border-b border-border px-6 py-5">
								<SheetTitle>Atelier Operations</SheetTitle>
								<SheetDescription className="sr-only">
									Role-authorized staff operations and client links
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
											variant="default"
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
								<div className="py-2.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
									Staff Modules · {roleConfig.roleLabel}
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

								<div className="py-2.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
									Storefront &amp; Client Portal
								</div>
								<Link
									to="/"
									onClick={() => setMobileNavOpen(false)}
									className="flex h-12 items-center justify-between text-left text-sm font-medium text-foreground"
								>
									<span>View Store</span>
									<Store className="h-4 w-4 stroke-[1.5] text-muted-foreground" />
								</Link>
								{roleConfig.clientLinks.map((item) => (
									<Link
										key={item.id}
										to={item.to}
										onClick={() => setMobileNavOpen(false)}
										className="flex h-12 items-center justify-between text-left text-sm font-medium text-foreground [&_svg]:size-4 [&_svg]:text-muted-foreground"
									>
										<span>{item.label}</span>
										{renderClientNavIcon(item.id)}
									</Link>
								))}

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

			{/* Main Content Area */}
			<main className="flex-1 mx-auto max-w-7xl w-full px-4 sm:px-6 lg:px-8 py-8 sm:py-10 print:max-w-none print:px-0 print:py-0">
				<Outlet />
			</main>

			{/* Admin Footer */}
			<footer className="border-t border-border py-6 text-center text-xs text-muted-foreground print:hidden">
				<div className="mx-auto max-w-7xl px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
					<p className="font-mono text-[11px] tracking-widest uppercase">
						NOCTURA ATELIER • PORTAL OPERASIONAL STAF
					</p>
					<p className="text-[11px]">Peran Aktif: {roleConfig.roleLabel}</p>
				</div>
			</footer>
		</div>
	);
}
