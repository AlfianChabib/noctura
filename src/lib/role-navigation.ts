import { isStaffRole, type Role } from "@/lib/auth-access";

export type AppSurface = "storefront" | "account" | "admin";

export type ClientNavId = "account" | "orders" | "wishlist" | "privacy";

export type ClientNavPath = "/account" | "/orders" | "/wishlist" | "/privacy";

export type StaffNavId =
	| "dashboard"
	| "products"
	| "inventory"
	| "orders"
	| "returns"
	| "privacy"
	| "users";

export type StaffNavPath =
	| "/admin"
	| "/admin/products"
	| "/admin/inventory"
	| "/admin/orders"
	| "/admin/returns"
	| "/admin/privacy"
	| "/admin/users";

export type StaffModuleAccess = "full" | "read";

export interface RoleClientNavItem {
	id: ClientNavId;
	to: ClientNavPath;
	label: string;
}

export interface RoleStaffNavItem {
	id: StaffNavId;
	to: StaffNavPath;
	label: string;
	shortLabel: string;
	access: StaffModuleAccess;
}

export interface RoleNavigationConfig {
	role: Role;
	roleLabel: string;
	isStaff: boolean;
	clientLinks: readonly RoleClientNavItem[];
	staffLinks: readonly RoleStaffNavItem[];
}

const VALID_ROLES: ReadonlySet<string> = new Set<Role>([
	"customer",
	"warehouse_staff",
	"cs_staff",
	"merchandiser",
	"admin",
]);

const ROLE_LABELS: Record<Role, string> = {
	customer: "Client",
	admin: "Super Admin",
	merchandiser: "Merchandiser",
	warehouse_staff: "Warehouse Staff",
	cs_staff: "CS Staff",
};

const BASE_CLIENT_LINKS: readonly RoleClientNavItem[] = [
	{ id: "account", to: "/account", label: "My Account" },
	{ id: "orders", to: "/orders", label: "My Orders" },
	{ id: "wishlist", to: "/wishlist", label: "Saved Wishlist" },
	{ id: "privacy", to: "/privacy", label: "Privacy Center" },
] as const;

const STAFF_LINKS_BY_ROLE: Record<
	Exclude<Role, "customer">,
	readonly RoleStaffNavItem[]
> = {
	admin: [
		{
			id: "dashboard",
			to: "/admin",
			label: "Ops Dashboard",
			shortLabel: "Dashboard",
			access: "full",
		},
		{
			id: "products",
			to: "/admin/products",
			label: "Catalog & Atelier",
			shortLabel: "Catalog",
			access: "full",
		},
		{
			id: "inventory",
			to: "/admin/inventory",
			label: "Inventory & Ledger",
			shortLabel: "Inventory",
			access: "full",
		},
		{
			id: "orders",
			to: "/admin/orders",
			label: "Orders & Logistics",
			shortLabel: "Orders",
			access: "full",
		},
		{
			id: "returns",
			to: "/admin/returns",
			label: "RMA & Refunds",
			shortLabel: "RMA & Refunds",
			access: "full",
		},
		{
			id: "privacy",
			to: "/admin/privacy",
			label: "Privacy & DSR",
			shortLabel: "Privacy & DSR",
			access: "full",
		},
		{
			id: "users",
			to: "/admin/users",
			label: "Users & RBAC",
			shortLabel: "Users",
			access: "full",
		},
	],
	merchandiser: [
		{
			id: "dashboard",
			to: "/admin",
			label: "Ops Dashboard",
			shortLabel: "Dashboard",
			access: "full",
		},
		{
			id: "products",
			to: "/admin/products",
			label: "Catalog & Atelier",
			shortLabel: "Catalog",
			access: "full",
		},
		{
			id: "inventory",
			to: "/admin/inventory",
			label: "Inventory & Ledger",
			shortLabel: "Inventory",
			access: "read",
		},
		{
			id: "orders",
			to: "/admin/orders",
			label: "Orders & Logistics",
			shortLabel: "Orders",
			access: "read",
		},
		{
			id: "returns",
			to: "/admin/returns",
			label: "RMA & Refunds",
			shortLabel: "RMA & Refunds",
			access: "read",
		},
	],
	warehouse_staff: [
		{
			id: "dashboard",
			to: "/admin",
			label: "Ops Dashboard",
			shortLabel: "Dashboard",
			access: "full",
		},
		{
			id: "orders",
			to: "/admin/orders",
			label: "Orders & Logistics",
			shortLabel: "Orders",
			access: "full",
		},
		{
			id: "inventory",
			to: "/admin/inventory",
			label: "Inventory & Ledger",
			shortLabel: "Inventory",
			access: "full",
		},
		{
			id: "returns",
			to: "/admin/returns",
			label: "RMA & QC Inspection",
			shortLabel: "RMA & QC",
			access: "full",
		},
		{
			id: "products",
			to: "/admin/products",
			label: "Catalog & Atelier",
			shortLabel: "Catalog",
			access: "read",
		},
	],
	cs_staff: [
		{
			id: "dashboard",
			to: "/admin",
			label: "Ops Dashboard",
			shortLabel: "Dashboard",
			access: "full",
		},
		{
			id: "returns",
			to: "/admin/returns",
			label: "RMA & Refunds",
			shortLabel: "RMA & Refunds",
			access: "full",
		},
		{
			id: "privacy",
			to: "/admin/privacy",
			label: "Privacy & DSR",
			shortLabel: "Privacy & DSR",
			access: "full",
		},
		{
			id: "orders",
			to: "/admin/orders",
			label: "Orders & Logistics",
			shortLabel: "Orders",
			access: "read",
		},
		{
			id: "products",
			to: "/admin/products",
			label: "Catalog & Atelier",
			shortLabel: "Catalog",
			access: "read",
		},
		{
			id: "inventory",
			to: "/admin/inventory",
			label: "Inventory & Ledger",
			shortLabel: "Inventory",
			access: "read",
		},
	],
};

export function normalizeUserRole(role?: string | null): Role {
	if (role && VALID_ROLES.has(role)) {
		return role as Role;
	}
	return "customer";
}

export function getRoleDisplayLabel(role?: string | null): string {
	return ROLE_LABELS[normalizeUserRole(role)];
}

export function getRoleNavigationConfig(
	role?: string | null,
): RoleNavigationConfig {
	const normalized = normalizeUserRole(role);
	const isStaff = isStaffRole(normalized);

	return {
		role: normalized,
		roleLabel: ROLE_LABELS[normalized],
		isStaff,
		clientLinks: BASE_CLIENT_LINKS,
		staffLinks:
			normalized === "customer" ? [] : STAFF_LINKS_BY_ROLE[normalized],
	};
}
