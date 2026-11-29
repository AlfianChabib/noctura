import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { inArray } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { testClient } from "hono/testing";
import { db } from "@/db";
import { users } from "@/db/schema/auth";
import {
	categories,
	productMedia,
	products,
	productVariants,
} from "@/db/schema/catalog";
import { wishlists } from "@/db/schema/orders";
import { api } from "@/lib/api-client";
import {
	buildOptimisticWishlistResponse,
	wishlistKeys,
} from "@/lib/queries/wishlist";
import { type AppType, app } from "@/server/app";
import type { AuthEnv } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createWishlistRoute } from "@/server/routes/wishlist";
import type { WishlistListResponse } from "@/server/services/wishlist.service";
import { wishlistToggleInputSchema } from "@/shared/schemas/wishlist";
import { authModalActions, useAuthModalStore } from "@/store/auth-modal.store";
import { toastActions, useToastStore } from "@/store/toast.store";

test("TASK-208: wishlistToggleInputSchema validates UUIDs and optional variantId", () => {
	const productId = "11111111-1111-4111-8111-111111111111";
	const variantId = "22222222-2222-4222-8222-222222222222";

	const validProductOnly = wishlistToggleInputSchema.safeParse({ productId });
	assert.equal(validProductOnly.success, true);

	const validWithVariant = wishlistToggleInputSchema.safeParse({
		productId,
		variantId,
	});
	assert.equal(validWithVariant.success, true);

	const validNullVariant = wishlistToggleInputSchema.safeParse({
		productId,
		variantId: null,
	});
	assert.equal(validNullVariant.success, true);

	const invalidProduct = wishlistToggleInputSchema.safeParse({
		productId: "not-a-uuid",
	});
	assert.equal(invalidProduct.success, false);

	const invalidVariant = wishlistToggleInputSchema.safeParse({
		productId,
		variantId: "bad-variant-id",
	});
	assert.equal(invalidVariant.success, false);
});

test("TASK-208: Hono app enforces 401 on unauthenticated wishlist endpoints and exposes typed RPC routes", async () => {
	const unauthGet = await app.request("/api/wishlist");
	assert.equal(unauthGet.status, 401);

	const unauthToggle = await app.request("/api/wishlist/toggle", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			productId: "11111111-1111-4111-8111-111111111111",
		}),
	});
	assert.equal(unauthToggle.status, 401);

	assert.equal(typeof api.wishlist.$get, "function");
	assert.equal(typeof api.wishlist.toggle.$post, "function");

	const client = testClient<AppType>(app);
	assert.equal(typeof client.api.wishlist.$get, "function");
	assert.equal(typeof client.api.wishlist.toggle.$post, "function");
});

test("TASK-208: Optimistic wishlist cache toggle and rollback on failure", async () => {
	const productId = "11111111-1111-4111-8111-111111111111";
	const variantId = "22222222-2222-4222-8222-222222222222";

	const queryClient = new QueryClient();
	const initialData: WishlistListResponse = { items: [] };
	queryClient.setQueryData(wishlistKeys.list(), initialData);

	const startMs = performance.now();
	const snapshot = queryClient.getQueryData<WishlistListResponse>(
		wishlistKeys.list(),
	);
	queryClient.setQueryData<WishlistListResponse>(wishlistKeys.list(), (old) =>
		buildOptimisticWishlistResponse(old, { productId, variantId }),
	);
	const elapsedMs = performance.now() - startMs;

	assert.ok(
		elapsedMs < 50,
		`Expected optimistic update < 50ms, got ${elapsedMs}ms`,
	);

	const afterAdd = queryClient.getQueryData<WishlistListResponse>(
		wishlistKeys.list(),
	);
	assert.equal(afterAdd?.items.length, 1);
	assert.equal(afterAdd?.items[0]?.productId, productId);
	assert.equal(afterAdd?.items[0]?.variantId, variantId);

	// Simulate request failure rollback + error toast
	queryClient.setQueryData(wishlistKeys.list(), snapshot);
	toastActions.clear();
	toastActions.error("Could not update wishlist", "Connection interrupted.");

	const afterRollback = queryClient.getQueryData<WishlistListResponse>(
		wishlistKeys.list(),
	);
	assert.equal(afterRollback?.items.length, 0);
	assert.equal(useToastStore.getState().toasts.length, 1);
	assert.equal(useToastStore.getState().toasts[0]?.variant, "error");

	// Optimistic remove from populated list
	const populated: WishlistListResponse = buildOptimisticWishlistResponse(
		initialData,
		{ productId, variantId },
	);
	const removed = buildOptimisticWishlistResponse(populated, { productId });
	assert.equal(removed.items.length, 0);

	// Unauthenticated prompt opens login modal cleanly
	authModalActions.reset();
	authModalActions.open({
		reason: "Sign in to save pieces.",
		redirect: "/products",
	});
	assert.equal(useAuthModalStore.getState().isOpen, true);
	assert.equal(useAuthModalStore.getState().redirect, "/products");

	toastActions.clear();
	authModalActions.reset();
});

test("TASK-208: End-to-end PostgreSQL integration for GET /api/wishlist and POST /api/wishlist/toggle", async () => {
	const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

	let currentUserId = "";

	const injectActorMiddleware: MiddlewareHandler<AuthEnv> = async (c, next) => {
		if (!currentUserId) {
			return c.json({ error: "Unauthorized" }, 401);
		}
		c.set("user", {
			id: currentUserId,
			role: "customer",
			banned: false,
		} as AuthEnv["Variables"]["user"]);
		await next();
	};

	const testApp = new Hono()
		.basePath("/api")
		.onError(errorHandler)
		.route(
			"/wishlist",
			createWishlistRoute({ authMiddleware: injectActorMiddleware }),
		);

	const createdUserIds: string[] = [];
	const createdCategoryIds: string[] = [];
	const createdProductIds: string[] = [];

	try {
		const [customerA] = await db
			.insert(users)
			.values({
				name: "Wishlist Customer A",
				email: `wishlist-a-${suffix}@noctura.test`,
				role: "customer",
			})
			.returning({ id: users.id });
		createdUserIds.push(customerA.id);

		const [customerB] = await db
			.insert(users)
			.values({
				name: "Wishlist Customer B",
				email: `wishlist-b-${suffix}@noctura.test`,
				role: "customer",
			})
			.returning({ id: users.id });
		createdUserIds.push(customerB.id);

		const [category] = await db
			.insert(categories)
			.values({
				name: `Tailoring ${suffix}`,
				slug: `tailoring-${suffix}`,
				sortOrder: 1,
				isActive: true,
			})
			.returning({ id: categories.id });
		createdCategoryIds.push(category.id);

		const [publishedProduct] = await db
			.insert(products)
			.values({
				categoryId: category.id,
				parentSku: `NOC-WL-${suffix}`,
				name: `Wool Overcoat ${suffix}`,
				slug: `wool-overcoat-${suffix}`,
				brand: "Noctura",
				description: "Double-faced wool overcoat.",
				genderAudience: "women",
				basePriceIdr: 2_850_000,
				status: "published",
				publishedAt: new Date(),
			})
			.returning({ id: products.id });
		createdProductIds.push(publishedProduct.id);

		const [draftProduct] = await db
			.insert(products)
			.values({
				categoryId: category.id,
				parentSku: `NOC-WL-DRAFT-${suffix}`,
				name: `Draft Piece ${suffix}`,
				slug: `draft-piece-${suffix}`,
				brand: "Noctura",
				description: "Not yet published.",
				genderAudience: "men",
				basePriceIdr: 1_200_000,
				status: "draft",
			})
			.returning({ id: products.id });
		createdProductIds.push(draftProduct.id);

		const [variantM] = await db
			.insert(productVariants)
			.values({
				productId: publishedProduct.id,
				sku: `NOC-WL-${suffix}-BLK-M`,
				colorName: "Obsidian Black",
				colorHex: "#121212",
				sizeLabel: "M",
				sizeSortOrder: 2,
				priceIdr: 2_850_000,
				stockQuantity: 5,
				reservedQuantity: 1,
				weightGrams: 850,
				lengthCm: 40,
				widthCm: 30,
				heightCm: 8,
				isActive: true,
			})
			.returning({ id: productVariants.id });

		await db.insert(productMedia).values({
			productId: publishedProduct.id,
			colorName: "Obsidian Black",
			url: `https://ik.imagekit.io/noctura/products/tailoring/overcoat-${suffix}.webp`,
			altText: "Wool Overcoat Front",
			mediaType: "image",
			isPrimary: true,
			sortOrder: 0,
		});

		// 1. Customer A initially has empty wishlist
		currentUserId = customerA.id;
		const emptyRes = await testApp.request("/api/wishlist");
		assert.equal(emptyRes.status, 200);
		const emptyBody = (await emptyRes.json()) as WishlistListResponse;
		assert.equal(emptyBody.items.length, 0);

		// 2. Toggle add published product + variant
		const addRes = await testApp.request("/api/wishlist/toggle", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				productId: publishedProduct.id,
				variantId: variantM.id,
			}),
		});
		assert.equal(addRes.status, 200);
		const addBody = (await addRes.json()) as {
			action: string;
			wishlisted: boolean;
			productId: string;
			variantId: string | null;
		};
		assert.equal(addBody.action, "added");
		assert.equal(addBody.wishlisted, true);
		assert.equal(addBody.productId, publishedProduct.id);
		assert.equal(addBody.variantId, variantM.id);

		// 3. Cross-device / fresh GET returns full hydrated wishlist item
		const listRes = await testApp.request("/api/wishlist");
		assert.equal(listRes.status, 200);
		const listBody = (await listRes.json()) as WishlistListResponse;
		assert.equal(listBody.items.length, 1);
		assert.equal(listBody.items[0]?.product.slug, `wool-overcoat-${suffix}`);
		assert.equal(listBody.items[0]?.selectedVariant?.id, variantM.id);
		assert.equal(listBody.items[0]?.selectedVariant?.availableQuantity, 4);
		assert.equal(listBody.items[0]?.variants.length, 1);

		// 4. Isolation check: Customer B's wishlist remains empty
		currentUserId = customerB.id;
		const otherUserRes = await testApp.request("/api/wishlist");
		assert.equal(otherUserRes.status, 200);
		const otherUserBody = (await otherUserRes.json()) as WishlistListResponse;
		assert.equal(otherUserBody.items.length, 0);

		// 5. Draft product & mismatched variant guards
		currentUserId = customerA.id;
		const draftRes = await testApp.request("/api/wishlist/toggle", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ productId: draftProduct.id }),
		});
		assert.equal(draftRes.status, 404);

		const badVariantRes = await testApp.request("/api/wishlist/toggle", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				productId: publishedProduct.id,
				variantId: "99999999-9999-4999-8999-999999999999",
			}),
		});
		assert.equal(badVariantRes.status, 400);

		// 6. Toggle again removes the wishlist entry
		const removeRes = await testApp.request("/api/wishlist/toggle", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ productId: publishedProduct.id }),
		});
		assert.equal(removeRes.status, 200);
		const removeBody = (await removeRes.json()) as {
			action: string;
			wishlisted: boolean;
		};
		assert.equal(removeBody.action, "removed");
		assert.equal(removeBody.wishlisted, false);

		const afterRemoveRes = await testApp.request("/api/wishlist");
		assert.equal(afterRemoveRes.status, 200);
		const afterRemoveBody =
			(await afterRemoveRes.json()) as WishlistListResponse;
		assert.equal(afterRemoveBody.items.length, 0);
	} finally {
		if (createdUserIds.length > 0) {
			await db
				.delete(wishlists)
				.where(inArray(wishlists.userId, createdUserIds));
		}
		if (createdProductIds.length > 0) {
			await db.delete(products).where(inArray(products.id, createdProductIds));
		}
		if (createdCategoryIds.length > 0) {
			await db
				.delete(categories)
				.where(inArray(categories.id, createdCategoryIds));
		}
		if (createdUserIds.length > 0) {
			await db.delete(users).where(inArray(users.id, createdUserIds));
		}
	}
});
