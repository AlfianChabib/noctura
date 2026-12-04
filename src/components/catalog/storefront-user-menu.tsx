import { Link } from "@tanstack/react-router";
import {
	BarChart3,
	Box,
	Boxes,
	ChevronDown,
	Headphones,
	Heart,
	LogOut,
	Package,
	ShieldCheck,
	Store,
	User as UserIcon,
	Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
	type AppSurface,
	type ClientNavId,
	getRoleNavigationConfig,
	type StaffNavId,
} from "@/lib/role-navigation";
import { sanitizeRedirectPath } from "@/shared/utils/redirect";

export interface StorefrontSessionUser {
	id?: string;
	name?: string | null;
	email: string;
	image?: string | null;
	role?: string | null;
}

export function getUserDisplayName(
	user: Pick<StorefrontSessionUser, "name" | "email">,
): string {
	const trimmedName = user.name?.trim();
	if (trimmedName && trimmedName.length > 0) {
		return trimmedName;
	}
	const localPart = user.email.split("@")[0]?.trim();
	return localPart && localPart.length > 0 ? localPart : "Account";
}

export function getUserInitials(
	name?: string | null,
	email?: string | null,
): string {
	const trimmedName = name?.trim();
	if (trimmedName && trimmedName.length > 0) {
		const parts = trimmedName.split(/\s+/).filter(Boolean);
		if (parts.length >= 2) {
			const first = parts[0]?.[0] ?? "";
			const last = parts[parts.length - 1]?.[0] ?? "";
			const combined = `${first}${last}`.toUpperCase();
			if (combined.length > 0) return combined;
		}
		return trimmedName.slice(0, 2).toUpperCase();
	}

	const localPart = email?.split("@")[0]?.trim();
	if (localPart && localPart.length > 0) {
		return localPart.slice(0, 2).toUpperCase();
	}

	return "U";
}

export function buildLoginRedirectHref(
	pathname: string,
	searchStr = "",
): string | undefined {
	const raw = `${pathname}${searchStr}`;
	const sanitized = sanitizeRedirectPath(raw);
	if (!sanitized || sanitized.startsWith("/auth/")) {
		return undefined;
	}
	return sanitized;
}

export function renderClientNavIcon(id: ClientNavId) {
	switch (id) {
		case "account":
			return <UserIcon className="stroke-[1.5]" />;
		case "orders":
			return <Package className="stroke-[1.5]" />;
		case "wishlist":
			return <Heart className="stroke-[1.5]" />;
		case "privacy":
			return <ShieldCheck className="stroke-[1.5]" />;
	}
}

export function renderStaffNavIcon(id: StaffNavId) {
	switch (id) {
		case "dashboard":
			return <BarChart3 className="stroke-[1.5]" />;
		case "products":
			return <Box className="stroke-[1.5]" />;
		case "inventory":
			return <Boxes className="stroke-[1.5]" />;
		case "orders":
			return <Package className="stroke-[1.5]" />;
		case "returns":
			return <Headphones className="stroke-[1.5]" />;
		case "privacy":
			return <ShieldCheck className="stroke-[1.5]" />;
		case "users":
			return <Users className="stroke-[1.5]" />;
	}
}

export interface StorefrontAuthControlProps {
	mounted: boolean;
	user: StorefrontSessionUser | null;
	surface?: AppSurface;
	wishlistCount?: number;
	currentRedirect?: string;
	isSigningOut?: boolean;
	onSignOut?: () => void | Promise<void>;
}

export function StorefrontAuthControl({
	mounted,
	user,
	surface = "storefront",
	wishlistCount = 0,
	currentRedirect,
	isSigningOut = false,
	onSignOut,
}: StorefrontAuthControlProps) {
	// Keep SSR and initial client hydration deterministic on the guest Sign In state.
	if (!mounted || !user) {
		return (
			<Link
				to="/auth/login"
				search={currentRedirect ? { redirect: currentRedirect } : {}}
				aria-label="Sign in to your account"
				data-testid="header-sign-in-link"
				className="inline-flex h-9 sm:h-10 items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-none border border-border bg-background px-2.5 sm:px-3.5 text-[12px] font-medium tracking-[0.04em] text-foreground transition-colors duration-200 hover:bg-secondary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
			>
				<UserIcon className="h-4 w-4 stroke-[1.5]" />
				<span className="hidden sm:inline">Sign In</span>
			</Link>
		);
	}

	const displayName = getUserDisplayName(user);
	const initials = getUserInitials(user.name, user.email);
	const roleConfig = getRoleNavigationConfig(user.role);

	const clientGroup = (
		<DropdownMenuGroup>
			{surface !== "storefront" && (
				<DropdownMenuItem asChild>
					<Link to="/products" search={{}}>
						<Store className="stroke-[1.5]" />
						<span>Storefront</span>
					</Link>
				</DropdownMenuItem>
			)}
			{roleConfig.clientLinks.map((item) => {
				if (item.id === "wishlist") {
					return (
						<DropdownMenuItem key={item.id} asChild>
							<Link to={item.to} className="justify-between">
								<span className="flex items-center gap-2.5">
									{renderClientNavIcon(item.id)}
									<span>{item.label}</span>
								</span>
								{wishlistCount > 0 && (
									<span className="font-mono text-[10px] tabular-nums text-muted-foreground">
										{wishlistCount}
									</span>
								)}
							</Link>
						</DropdownMenuItem>
					);
				}
				return (
					<DropdownMenuItem key={item.id} asChild>
						<Link to={item.to}>
							{renderClientNavIcon(item.id)}
							<span>{item.label}</span>
						</Link>
					</DropdownMenuItem>
				);
			})}
		</DropdownMenuGroup>
	);

	const staffGroup = roleConfig.isStaff ? (
		<DropdownMenuGroup>
			<DropdownMenuLabel className="py-1 font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
				Staff Operations · {roleConfig.roleLabel}
			</DropdownMenuLabel>
			{roleConfig.staffLinks.map((item) => (
				<DropdownMenuItem key={item.id} asChild>
					<Link to={item.to} className="justify-between">
						<span className="flex items-center gap-2.5">
							{renderStaffNavIcon(item.id)}
							<span>{item.label}</span>
						</span>
						{item.access === "read" && (
							<span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
								Read
							</span>
						)}
					</Link>
				</DropdownMenuItem>
			))}
		</DropdownMenuGroup>
	) : null;

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					aria-label={`Account menu for ${displayName}`}
					data-testid="header-user-menu-trigger"
					className="group inline-flex h-9 sm:h-10 items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-none border border-border bg-background px-2 sm:px-3 text-[12px] font-medium tracking-[0.02em] text-foreground transition-colors duration-200 hover:bg-secondary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring data-[state=open]:border-foreground data-[state=open]:bg-foreground data-[state=open]:text-background data-[state=open]:hover:bg-foreground/90"
				>
					{user.image ? (
						<img
							src={user.image}
							alt={displayName}
							className="size-6 shrink-0 object-cover border border-border group-data-[state=open]:border-background/40"
							width={24}
							height={24}
						/>
					) : (
						<span
							aria-hidden="true"
							className="flex size-6 shrink-0 items-center justify-center bg-foreground font-mono text-[10px] font-medium tracking-wider uppercase text-background transition-colors duration-200 group-data-[state=open]:bg-background group-data-[state=open]:text-foreground"
						>
							{initials}
						</span>
					)}
					<span className="hidden md:inline max-w-28 truncate">
						{displayName}
					</span>
					{(surface === "admin" ||
						(surface === "account" && roleConfig.isStaff)) && (
						<Badge
							variant={roleConfig.isStaff ? "default" : "outline"}
							size="sm"
							data-testid="header-user-role-badge"
							className="hidden sm:inline-flex font-mono text-[9px] uppercase tracking-wider transition-colors duration-200 group-data-[state=open]:border-background/35 group-data-[state=open]:bg-background group-data-[state=open]:text-foreground"
						>
							{roleConfig.roleLabel}
						</Badge>
					)}
					<ChevronDown className="hidden sm:block size-3.5 stroke-[1.5] text-muted-foreground transition-all duration-200 group-data-[state=open]:rotate-180 group-data-[state=open]:text-background" />
				</button>
			</DropdownMenuTrigger>

			<DropdownMenuContent
				align="end"
				className="w-68"
				data-testid="header-user-menu-content"
			>
				<DropdownMenuGroup>
					<DropdownMenuLabel className="flex flex-col gap-1 py-2.5">
						<div className="flex items-center justify-between gap-2">
							<span className="truncate text-xs font-semibold text-foreground">
								{displayName}
							</span>
							<Badge
								variant={roleConfig.isStaff ? "default" : "outline"}
								size="sm"
								className="font-mono text-[9px] uppercase tracking-wider shrink-0"
							>
								{roleConfig.roleLabel}
							</Badge>
						</div>
						<span className="truncate font-normal text-[11px] text-muted-foreground">
							{user.email}
						</span>
					</DropdownMenuLabel>
				</DropdownMenuGroup>

				<DropdownMenuSeparator />

				{surface === "admin" ? (
					<>
						{staffGroup}
						<DropdownMenuSeparator />
						{clientGroup}
					</>
				) : (
					<>
						{clientGroup}
						{staffGroup && (
							<>
								<DropdownMenuSeparator />
								{staffGroup}
							</>
						)}
					</>
				)}

				<DropdownMenuSeparator />

				<DropdownMenuGroup>
					<DropdownMenuItem
						variant="destructive"
						disabled={isSigningOut}
						data-testid="header-sign-out-button"
						onSelect={() => {
							void onSignOut?.();
						}}
					>
						<LogOut className="stroke-[1.5]" />
						<span>{isSigningOut ? "Signing out..." : "Sign Out"}</span>
					</DropdownMenuItem>
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
