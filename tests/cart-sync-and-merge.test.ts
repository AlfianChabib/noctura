import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { inArray } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { testClient } from "hono/testing";
import { db } from "@/db";
import { users } from "@/db/schema/auth";
import { categories, products, productVariants } from "@/db/schema/catalog";
import { cartItems, carts } from "@/db/schema/orders";
import { api } from "@/lib/api-client";
import { cartKeys, cartQueryOptions } from "@/lib/queries/cart";
import { type AppType, app } from "@/server/app";
import type { AuthEnv } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createCartRoute } from "@/server/routes/cart";
import { createCartService } from "@/server/services/cart.service";
import {
	type CartMergeResponse,
	cartMergeInputSchema,
	cartMergeItemSchema,
	type UserCartResponse,
} from "@/shared/schemas/cart";
import { guestCartActions, useGuestCartStore } from "@/store/guest-cart.store";

test("TASK-301: cartMergeInputSchema validates UUIDs and positive quantities", () => {
	const validVariantId = "11111111-1111-4111-8111-111111111111";

	const validSingle = cartMergeItemSchema.safeParse({
		variantId: validVariantId,
		quantity: 2,
	});
	assert.equal(validSingle.success, true);

	const validPayload = cartMergeInputSchema.safeParse({
		items: [
			{ variantId: validVariantId, quantity: 1 },
			{ variantId: "22222222-2222-4222-8222-222222222222", quantity: 5 },
		],
	});
	assert.equal(validPayload.success, true);

	// Rejects invalid UUID
	const invalidUuid = cartMergeInputSchema.safeParse({
		items: [{ variantId: "not-a-uuid", quantity: 1 }],
	});
	assert.equal(invalidUuid.success, false);

	// Rejects negative quantity
	const negativeQty = cartMergeInputSchema.safeParse({
		items: [{ variantId: validVariantId, quantity: -1 }],
	});
	assert.equal(negativeQty.success, false);

	// Rejects zero quantity
	const zeroQty = cartMergeInputSchema.safeParse({
		items: [{ variantId: validVariantId, quantity: 0 }],
	});
	assert.equal(zeroQty.success, false);

	// Rejects fractional quantity
	const decimalQty = cartMergeInputSchema.safeParse({
		items: [{ variantId: validVariantId, quantity: 1.5 }],
	});
	assert.equal(decimalQty.success, false);
});

test("TASK-301: Hono app enforces 401 on unauthenticated cart endpoints and exposes typed RPC routes", async () => {
	const unauthGet = await app.request("/api/cart");
	assert.equal(unauthGet.status, 401);

	const unauthMerge = await app.request("/api/cart/merge", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			items: [
				{
					variantId: "11111111-1111-4111-8111-111111111111",
					quantity: 1,
				},
			],
		}),
	});
	assert.equal(unauthMerge.status, 401);

	// Verify typed RPC paths
	assert.equal(typeof api.cart.$get, "function");
	assert.equal(typeof api.cart.merge.$post, "function");

	const client = testClient<AppType>(app);
	assert.equal(typeof client.api.cart.$get, "function");
	assert.equal(typeof client.api.cart.merge.$post, "function");
});

test("TASK-301: guestCartActions.clearCart empties local store upon synchronization", () => {
	guestCartActions.clearCart();
	const dummyVariant = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

	guestCartActions.addItem(dummyVariant, 3);
	assert.equal(useGuestCartStore.getState().items.length, 1);
	assert.equal(useGuestCartStore.getState().items[0]?.quantity, 3);

	// Simulate post-merge cleanup
	guestCartActions.clearCart();
	assert.equal(useGuestCartStore.getState().items.length, 0);

	// Verify QueryClient cache invalidation setup
	const queryClient = new QueryClient();
	queryClient.setQueryData(cartKeys.detail(), {
		cartId: "test-cart-id",
		userId: "test-user-id",
		items: [],
		totalItems: 0,
		subtotalIdr: 0,
	});
	assert.ok(queryClient.getQueryData(cartKeys.detail()));

	queryClient.invalidateQueries(cartQueryOptions());
});

test("TASK-301: End-to-end atomic cart merge, anti-overselling, and deduplication", async () => {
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

	const testCartService = createCartService({ db });
	const testApp = new Hono()
		.basePath("/api")
		.onError(errorHandler)
		.route(
			"/cart",
			createCartRoute({
				service: testCartService,
				authMiddleware: injectActorMiddleware,
			}),
		);

	const createdUserIds: string[] = [];
	const createdCategoryIds: string[] = [];
	const createdProductIds: string[] = [];
	const createdVariantIds: string[] = [];

	try {
		// 1. Create test customer
		const [customer] = await db
			.insert(users)
			.values({
				name: "Cart Merge Customer",
				email: `cart-merge-${suffix}@noctura.test`,
				role: "customer",
			})
			.returning({ id: users.id });
		createdUserIds.push(customer.id);
		currentUserId = customer.id;

		// 2. Create catalog fixtures: category, product, variants
		const [category] = await db
			.insert(categories)
			.values({
				name: `Apparel ${suffix}`,
				slug: `apparel-${suffix}`,
				sortOrder: 1,
			})
			.returning({ id: categories.id });
		createdCategoryIds.push(category.id);

		const [product] = await db
			.insert(products)
			.values({
				categoryId: category.id,
				parentSku: `NK-PAR-${suffix}`,
				name: `Oversized Blazer ${suffix}`,
				slug: `oversized-blazer-${suffix}`,
				brand: "Noctura",
				description: "Premium tailored wool blazer",
				genderAudience: "unisex",
				basePriceIdr: 1850000,
				status: "published",
			})
			.returning({ id: products.id, name: products.name });
		createdProductIds.push(product.id);

		// Variant A: stock = 10, reserved = 2 => availableStock = 8
		const [variantA] = await db
			.insert(productVariants)
			.values({
				productId: product.id,
				sku: `NK-BLZ-BLK-M-${suffix}`,
				colorName: "Midnight Black",
				colorHex: "#000000",
				sizeLabel: "M",
				priceIdr: 1850000,
				stockQuantity: 10,
				reservedQuantity: 2,
				weightGrams: 800,
				lengthCm: 40,
				widthCm: 30,
				heightCm: 5,
				isActive: true,
			})
			.returning({ id: productVariants.id });
		createdVariantIds.push(variantA.id);

		// Variant B: stock = 3, reserved = 3 => availableStock = 0 (Out of stock)
		const [variantB] = await db
			.insert(productVariants)
			.values({
				productId: product.id,
				sku: `NK-BLZ-BLK-L-${suffix}`,
				colorName: "Midnight Black",
				colorHex: "#000000",
				sizeLabel: "L",
				priceIdr: 1850000,
				stockQuantity: 3,
				reservedQuantity: 3,
				weightGrams: 800,
				lengthCm: 40,
				widthCm: 30,
				heightCm: 5,
				isActive: true,
			})
			.returning({ id: productVariants.id });
		createdVariantIds.push(variantB.id);

		// Variant C: stock = 5, reserved = 0 => availableStock = 5
		const [variantC] = await db
			.insert(productVariants)
			.values({
				productId: product.id,
				sku: `NK-BLZ-GRY-M-${suffix}`,
				colorName: "Charcoal Grey",
				colorHex: "#333333",
				sizeLabel: "M",
				priceIdr: 1850000,
				stockQuantity: 5,
				reservedQuantity: 0,
				weightGrams: 800,
				lengthCm: 40,
				widthCm: 30,
				heightCm: 5,
				isActive: true,
			})
			.returning({ id: productVariants.id });
		createdVariantIds.push(variantC.id);

		// TEST 1: Initial merge of guest items (Variant A qty 3)
		const mergeRes1 = await testApp.request("/api/cart/merge", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				items: [{ variantId: variantA.id, quantity: 3 }],
			}),
		});

		assert.equal(mergeRes1.status, 200);
		const data1 = (await mergeRes1.json()) as CartMergeResponse;
		assert.equal(data1.mergedCount, 1);
		assert.equal(data1.adjustments.length, 0);
		assert.equal(data1.cart.items.length, 1);
		assert.equal(data1.cart.items[0]?.variantId, variantA.id);
		assert.equal(data1.cart.items[0]?.quantity, 3);
		assert.equal(data1.cart.totalItems, 3);

		// Verify database table has exactly 1 row (no duplicate)
		const dbItems1 = await db
			.select()
			.from(cartItems)
			.where(inArray(cartItems.variantId, [variantA.id]));
		assert.equal(dbItems1.length, 1);
		assert.equal(dbItems1[0]?.quantity, 3);

		// TEST 2: Second merge of same variant (Variant A qty 2)
		// existingQty = 3, guestQty = 2 => newQty = 5 (within availableStock 8)
		const mergeRes2 = await testApp.request("/api/cart/merge", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				items: [{ variantId: variantA.id, quantity: 2 }],
			}),
		});

		assert.equal(mergeRes2.status, 200);
		const data2 = (await mergeRes2.json()) as CartMergeResponse;
		assert.equal(data2.adjustments.length, 0);
		assert.equal(data2.cart.items.length, 1);
		assert.equal(data2.cart.items[0]?.quantity, 5);
		assert.equal(data2.cart.totalItems, 5);

		// Verify database table STILL has exactly 1 row (no duplicate rows)
		const dbItems2 = await db
			.select()
			.from(cartItems)
			.where(inArray(cartItems.variantId, [variantA.id]));
		assert.equal(
			dbItems2.length,
			1,
			"DoD Criterion: No duplicate rows in cart_items table",
		);
		assert.equal(dbItems2[0]?.quantity, 5);

		// TEST 3: Anti-overselling - merge quantity exceeding availableStock
		// Variant A availableStock = 8. Existing = 5. Guest sends 10.
		// Requested total = 15 > 8. Must be capped to 8.
		const mergeRes3 = await testApp.request("/api/cart/merge", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				items: [{ variantId: variantA.id, quantity: 10 }],
			}),
		});

		assert.equal(mergeRes3.status, 200);
		const data3 = (await mergeRes3.json()) as CartMergeResponse;
		assert.equal(data3.adjustments.length, 1);
		assert.equal(data3.adjustments[0]?.variantId, variantA.id);
		assert.equal(data3.adjustments[0]?.requestedQuantity, 15);
		assert.equal(data3.adjustments[0]?.assignedQuantity, 8);
		assert.equal(data3.adjustments[0]?.availableStock, 8);
		assert.equal(data3.cart.items[0]?.quantity, 8);

		const dbItems3 = await db
			.select()
			.from(cartItems)
			.where(inArray(cartItems.variantId, [variantA.id]));
		assert.equal(
			dbItems3[0]?.quantity,
			8,
			"DoD Criterion: Quantity never exceeds unreserved stock",
		);

		// TEST 4: Zero overselling for Out-of-Stock item (Variant B availableStock = 0)
		const mergeRes4 = await testApp.request("/api/cart/merge", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				items: [{ variantId: variantB.id, quantity: 2 }],
			}),
		});

		assert.equal(mergeRes4.status, 200);
		const data4 = (await mergeRes4.json()) as CartMergeResponse;
		assert.equal(data4.adjustments.length, 1);
		assert.equal(data4.adjustments[0]?.variantId, variantB.id);
		assert.equal(data4.adjustments[0]?.assignedQuantity, 0);
		assert.equal(data4.adjustments[0]?.availableStock, 0);

		// Verify Variant B was NOT inserted into database cart
		const dbItems4B = await db
			.select()
			.from(cartItems)
			.where(inArray(cartItems.variantId, [variantB.id]));
		assert.equal(dbItems4B.length, 0);

		// TEST 5: GET /api/cart returns the full active user cart
		const getCartRes = await testApp.request("/api/cart");
		assert.equal(getCartRes.status, 200);
		const cartData = (await getCartRes.json()) as UserCartResponse;
		assert.equal(cartData.items.length, 1);
		assert.equal(cartData.items[0]?.productName, product.name);
		assert.equal(cartData.items[0]?.colorName, "Midnight Black");
		assert.equal(cartData.items[0]?.sizeLabel, "M");
		assert.equal(cartData.items[0]?.quantity, 8);
		assert.equal(cartData.subtotalIdr, 8 * 1850000);

		// TEST 6: PATCH /api/cart/items/:variantId update quantity
		const patchRes = await testApp.request(`/api/cart/items/${variantA.id}`, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ quantity: 4 }),
		});
		assert.equal(patchRes.status, 200);
		const patchedData = (await patchRes.json()) as UserCartResponse;
		assert.equal(patchedData.items[0]?.quantity, 4);

		// TEST 7: DELETE /api/cart/items/:variantId
		const deleteItemRes = await testApp.request(
			`/api/cart/items/${variantA.id}`,
			{
				method: "DELETE",
			},
		);
		assert.equal(deleteItemRes.status, 200);
		const afterDeleteData = (await deleteItemRes.json()) as UserCartResponse;
		assert.equal(afterDeleteData.items.length, 0);
		assert.equal(afterDeleteData.totalItems, 0);
	} finally {
		// Cleanup test records
		if (createdVariantIds.length > 0) {
			await db
				.delete(cartItems)
				.where(inArray(cartItems.variantId, createdVariantIds));
		}
		if (createdUserIds.length > 0) {
			await db.delete(carts).where(inArray(carts.userId, createdUserIds));
		}
		if (createdVariantIds.length > 0) {
			await db
				.delete(productVariants)
				.where(inArray(productVariants.id, createdVariantIds));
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
