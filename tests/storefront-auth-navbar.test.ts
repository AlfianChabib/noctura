import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { StorefrontShell } from "@/components/catalog/storefront-shell";
import {
	StorefrontAuthControl,
	type StorefrontAuthControlProps,
} from "@/components/catalog/storefront-user-menu";
import { Navbar } from "@/components/Navbar";
import {
	getRoleDisplayLabel,
	getRoleNavigationConfig,
	normalizeUserRole,
} from "@/lib/role-navigation";
import {
	buildLoginRedirectHref,
	getUserDisplayName,
	getUserInitials,
} from "@/lib/user-display";

async function renderAuthControlWithRouter(
	props: StorefrontAuthControlProps,
): Promise<string> {
	const rootRoute = createRootRoute({
		component: () => createElement(StorefrontAuthControl, props),
	});
	const router = createRouter({
		routeTree: rootRoute,
		history: createMemoryHistory({ initialEntries: ["/"] }),
	});
	await router.load();
	return renderToString(createElement(RouterProvider, { router }));
}

test("Storefront user menu helpers format display names, initials, and safe redirects", () => {
	assert.equal(
		getUserDisplayName({ name: "  Nadia Kusuma  ", email: "nadia@noctura.id" }),
		"Nadia Kusuma",
	);
	assert.equal(
		getUserDisplayName({ name: "   ", email: "nadia.atelier@noctura.id" }),
		"nadia.atelier",
	);

	assert.equal(getUserInitials("Nadia Kusuma", "nadia@noctura.id"), "NK");
	assert.equal(getUserInitials("Nadia", "nadia@noctura.id"), "NA");
	assert.equal(getUserInitials(null, "client@noctura.id"), "CL");
	assert.equal(getUserInitials(null, null), "U");

	assert.equal(
		buildLoginRedirectHref("/products", "?genderAudience=women"),
		"/products?genderAudience=women",
	);
	assert.equal(
		buildLoginRedirectHref("/auth/login", "?mode=register"),
		undefined,
	);
	assert.equal(buildLoginRedirectHref("//evil.example/phish", ""), undefined);
});

test("Role navigation config enforces exact RBAC module access for all 5 roles", () => {
	assert.equal(normalizeUserRole(undefined), "customer");
	assert.equal(normalizeUserRole("unknown_role"), "customer");
	assert.equal(getRoleDisplayLabel("admin"), "Super Admin");
	assert.equal(getRoleDisplayLabel("warehouse_staff"), "Warehouse Staff");

	const customer = getRoleNavigationConfig("customer");
	assert.equal(customer.isStaff, false);
	assert.equal(customer.roleLabel, "Client");
	assert.equal(customer.staffLinks.length, 0);
	assert.equal(customer.clientLinks.length, 4);

	const admin = getRoleNavigationConfig("admin");
	assert.equal(admin.isStaff, true);
	assert.equal(admin.staffLinks.length, 7);
	assert.ok(admin.staffLinks.every((item) => item.access === "full"));
	assert.ok(admin.staffLinks.some((item) => item.to === "/admin/users"));
	assert.ok(admin.staffLinks.some((item) => item.to === "/admin/privacy"));

	const merchandiser = getRoleNavigationConfig("merchandiser");
	assert.equal(merchandiser.isStaff, true);
	assert.equal(
		merchandiser.staffLinks.find((item) => item.to === "/admin/products")
			?.access,
		"full",
	);
	assert.equal(
		merchandiser.staffLinks.find((item) => item.to === "/admin/inventory")
			?.access,
		"read",
	);
	assert.ok(
		!merchandiser.staffLinks.some((item) => item.to === "/admin/privacy"),
	);
	assert.ok(
		!merchandiser.staffLinks.some((item) => item.to === "/admin/users"),
	);

	const warehouse = getRoleNavigationConfig("warehouse_staff");
	assert.equal(warehouse.isStaff, true);
	assert.equal(
		warehouse.staffLinks.find((item) => item.to === "/admin/orders")?.access,
		"full",
	);
	assert.equal(
		warehouse.staffLinks.find((item) => item.to === "/admin/inventory")?.access,
		"full",
	);
	assert.equal(
		warehouse.staffLinks.find((item) => item.to === "/admin/returns")?.access,
		"full",
	);
	assert.equal(
		warehouse.staffLinks.find((item) => item.to === "/admin/products")?.access,
		"read",
	);
	assert.ok(!warehouse.staffLinks.some((item) => item.to === "/admin/privacy"));
	assert.ok(!warehouse.staffLinks.some((item) => item.to === "/admin/users"));

	const csStaff = getRoleNavigationConfig("cs_staff");
	assert.equal(csStaff.isStaff, true);
	assert.equal(
		csStaff.staffLinks.find((item) => item.to === "/admin/returns")?.access,
		"full",
	);
	assert.equal(
		csStaff.staffLinks.find((item) => item.to === "/admin/privacy")?.access,
		"full",
	);
	assert.equal(
		csStaff.staffLinks.find((item) => item.to === "/admin/orders")?.access,
		"read",
	);
	assert.ok(!csStaff.staffLinks.some((item) => item.to === "/admin/users"));
});

test("SSR & unmounted state deterministically renders Sign In link without user profile menu", async () => {
	const html = await renderAuthControlWithRouter({
		mounted: false,
		user: {
			id: "u-1",
			name: "Nadia Kusuma",
			email: "nadia@noctura.id",
			role: "customer",
		},
		currentRedirect: "/products?genderAudience=women",
	});

	assert.ok(html.includes('data-testid="header-sign-in-link"'));
	assert.ok(html.includes("/auth/login"));
	assert.ok(html.includes("Sign In"));
	assert.ok(!html.includes('data-testid="header-user-menu-trigger"'));
});

test("Guest mounted state renders Sign In link with sanitized redirect", async () => {
	const html = await renderAuthControlWithRouter({
		mounted: true,
		user: null,
		currentRedirect: "/products/wool-coat",
	});

	assert.ok(html.includes('data-testid="header-sign-in-link"'));
	assert.ok(html.includes("redirect=%2Fproducts%2Fwool-coat"));
	assert.ok(!html.includes('data-testid="header-user-menu-trigger"'));
});

test("Authenticated mounted state replaces Sign In link with role-appropriate User Profile Menu trigger", async () => {
	const customerHtml = await renderAuthControlWithRouter({
		mounted: true,
		surface: "storefront",
		user: {
			id: "u-2",
			name: "Nadia Kusuma",
			email: "nadia@noctura.id",
			role: "customer",
		},
		wishlistCount: 3,
	});

	assert.ok(!customerHtml.includes('data-testid="header-sign-in-link"'));
	assert.ok(customerHtml.includes('data-testid="header-user-menu-trigger"'));
	assert.ok(customerHtml.includes("data-[state=open]:bg-foreground"));
	assert.ok(customerHtml.includes("data-[state=open]:text-background"));
	assert.ok(customerHtml.includes("NK"));
	assert.ok(customerHtml.includes("Nadia Kusuma"));
	assert.ok(!customerHtml.includes('data-testid="header-user-role-badge"'));

	const staffAccountHtml = await renderAuthControlWithRouter({
		mounted: true,
		surface: "account",
		user: {
			id: "u-3",
			name: "Budi Gudang",
			email: "warehouse@noctura.id",
			role: "warehouse_staff",
		},
	});
	assert.ok(staffAccountHtml.includes('data-testid="header-user-role-badge"'));
	assert.ok(staffAccountHtml.includes("Warehouse Staff"));

	const adminOpsHtml = await renderAuthControlWithRouter({
		mounted: true,
		surface: "admin",
		user: {
			id: "u-4",
			name: "Siti Care",
			email: "cs@noctura.id",
			role: "cs_staff",
		},
	});
	assert.ok(adminOpsHtml.includes('data-testid="header-user-role-badge"'));
	assert.ok(adminOpsHtml.includes("CS Staff"));
});

test("Authenticated user with avatar image renders avatar inside profile trigger", async () => {
	const html = await renderAuthControlWithRouter({
		mounted: true,
		surface: "admin",
		user: {
			id: "u-5",
			name: "Raka Pratama",
			email: "raka@noctura.id",
			image: "https://ik.imagekit.io/noctura/avatars/raka.webp",
			role: "admin",
		},
	});

	assert.ok(!html.includes('data-testid="header-sign-in-link"'));
	assert.ok(html.includes('data-testid="header-user-menu-trigger"'));
	assert.ok(html.includes("https://ik.imagekit.io/noctura/avatars/raka.webp"));
	assert.ok(html.includes("Raka Pratama"));
	assert.ok(html.includes("Super Admin"));
});

test("StorefrontShell and legacy Navbar SSR render Sign In button alongside Bag action", async () => {
	const queryClient = new QueryClient();
	const storefrontRoot = createRootRoute({
		component: () =>
			createElement(
				StorefrontShell,
				{
					searchValue: "",
					onSearchChange: () => {},
				},
				createElement("div", null, "Catalog Content"),
			),
	});
	const storefrontRouter = createRouter({
		routeTree: storefrontRoot,
		history: createMemoryHistory({ initialEntries: ["/products"] }),
	});
	await storefrontRouter.load();

	const storefrontHtml = renderToString(
		createElement(
			QueryClientProvider,
			{ client: queryClient },
			createElement(RouterProvider, { router: storefrontRouter }),
		),
	);

	assert.ok(storefrontHtml.includes('data-testid="header-wishlist-link"'));
	assert.ok(storefrontHtml.includes('data-testid="header-sign-in-link"'));
	assert.ok(storefrontHtml.includes('data-testid="header-bag-button"'));
	assert.ok(storefrontHtml.includes("redirect=%2Fproducts"));
	assert.ok(!storefrontHtml.includes('data-testid="header-user-menu-trigger"'));

	const testRoot = createRootRoute({
		component: () =>
			createElement(Navbar, {
				activeView: "storefront",
				activeCategory: "All",
				bagCount: 0,
				searchQuery: "",
				onSelectCategory: () => {},
				onNavigateView: () => {},
				onSearchChange: () => {},
				onOpenBag: () => {},
			}),
	});
	const testRouter = createRouter({
		routeTree: testRoot,
		history: createMemoryHistory({ initialEntries: ["/test"] }),
	});
	await testRouter.load();

	const navbarHtml = renderToString(
		createElement(
			QueryClientProvider,
			{ client: queryClient },
			createElement(RouterProvider, { router: testRouter }),
		),
	);

	assert.ok(navbarHtml.includes('data-testid="header-sign-in-link"'));
	assert.ok(navbarHtml.includes("redirect=%2Ftest"));
});
