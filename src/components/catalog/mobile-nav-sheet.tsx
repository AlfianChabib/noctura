import { Link } from "@tanstack/react-router";
import { AnimatePresence } from "framer-motion";
import { LogOut, User as UserIcon } from "lucide-react";
import {
	renderClientNavIcon,
	renderStaffNavIcon,
} from "@/components/catalog/storefront-user-menu";
import { Badge } from "@/components/ui/badge";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetTitle,
} from "@/components/ui/sheet";
import { getRoleNavigationConfig } from "@/lib/role-navigation";
import {
	getUserDisplayName,
	getUserInitials,
	type StorefrontSessionUser,
} from "@/lib/user-display";
import type { GenderAudience } from "@/shared/schemas/catalog";
import { uiActions } from "@/store/ui.store";

export function MobileNavSheet({
	open,
	departmentLinks,
	isAuthenticated,
	wishlistCount,
	user = null,
	loginRedirect,
	isSigningOut = false,
	onSignOut,
}: {
	open: boolean;
	departmentLinks: Array<{ label: string; genderAudience?: GenderAudience }>;
	isAuthenticated: boolean;
	wishlistCount: number;
	user?: StorefrontSessionUser | null;
	loginRedirect?: string;
	isSigningOut?: boolean;
	onSignOut?: () => void | Promise<void>;
}) {
	const roleConfig = user ? getRoleNavigationConfig(user.role) : null;

	return (
		<Sheet open={open} onOpenChange={uiActions.setMobileMenuOpen}>
			<AnimatePresence>
				{open && (
					<SheetContent side="left" className="p-0 overflow-y-auto">
						<div className="border-b border-border px-6 py-5">
							<SheetTitle>Navigation</SheetTitle>
							<SheetDescription className="sr-only">
								Browse NOCTURA departments
							</SheetDescription>
						</div>

						{user && roleConfig && (
							<div
								data-testid="mobile-user-summary"
								className="flex items-center gap-3 border-b border-border bg-secondary/40 px-6 py-4"
							>
								{user.image ? (
									<img
										src={user.image}
										alt={getUserDisplayName(user)}
										className="size-9 shrink-0 object-cover border border-border"
										width={36}
										height={36}
									/>
								) : (
									<span
										aria-hidden="true"
										className="flex size-9 shrink-0 items-center justify-center bg-foreground font-mono text-xs font-medium tracking-wider uppercase text-background"
									>
										{getUserInitials(user.name, user.email)}
									</span>
								)}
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
						)}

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

							{user && roleConfig ? (
								<>
									{roleConfig.clientLinks
										.filter((item) => item.id !== "wishlist")
										.map((item) => (
											<Link
												key={item.id}
												to={item.to}
												onClick={() => uiActions.closeMobileMenu()}
												className="flex h-12 items-center justify-between text-left text-sm font-medium text-foreground [&_svg]:size-4 [&_svg]:text-muted-foreground"
											>
												<span>{item.label}</span>
												{renderClientNavIcon(item.id)}
											</Link>
										))}

									{roleConfig.isStaff && (
										<>
											<div className="py-2.5 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
												Staff Operations · {roleConfig.roleLabel}
											</div>
											{roleConfig.staffLinks.map((item) => (
												<Link
													key={item.id}
													to={item.to}
													onClick={() => uiActions.closeMobileMenu()}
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
										data-testid="mobile-sign-out-button"
										onClick={() => {
											uiActions.closeMobileMenu();
											void onSignOut?.();
										}}
										className="flex h-12 items-center justify-between text-left text-sm font-medium text-destructive disabled:opacity-50"
									>
										<span>{isSigningOut ? "Signing out..." : "Sign Out"}</span>
										<LogOut className="h-4 w-4 stroke-[1.5]" />
									</button>
								</>
							) : (
								<Link
									to="/auth/login"
									search={loginRedirect ? { redirect: loginRedirect } : {}}
									onClick={() => uiActions.closeMobileMenu()}
									data-testid="mobile-sign-in-link"
									className="flex h-12 items-center justify-between text-left text-sm font-medium text-foreground"
								>
									<span>Sign In / Register</span>
									<UserIcon className="h-4 w-4 stroke-[1.5] text-muted-foreground" />
								</Link>
							)}
						</nav>
					</SheetContent>
				)}
			</AnimatePresence>
		</Sheet>
	);
}
