import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { Hono, type MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { testClient } from "hono/testing";
import {
	buildCheckoutPayload,
	checkoutFormSchema,
	createDefaultCheckoutFormValues,
	createEmptyNewAddressValues,
	validateCheckoutWithZod,
} from "@/components/checkout/checkout-form-config";
import {
	loadMidtransSnapScript,
	resetMidtransSnapLoaderForTests,
	resolveMidtransClientConfig,
} from "@/hooks/use-midtrans-snap";
import type { AuthEnv } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createAddressesRoute } from "@/server/routes/addresses";
import { createCartRoute } from "@/server/routes/cart";
import { createOrdersRoute } from "@/server/routes/orders";
import { createMidtransService } from "@/server/services/midtrans.service";
import type { AddressService } from "@/server/types/address";
import type { CartService } from "@/server/types/cart";
import {
	createAddressInputSchema,
	type UserAddressDto,
} from "@/shared/schemas/address";
import type { UserCartResponse } from "@/shared/schemas/cart";
import type { CheckoutOrderResponse } from "@/shared/schemas/checkout";

function createTestAuthMiddleware(
	userId = "00000000-0000-4000-8000-000000000011",
): MiddlewareHandler<AuthEnv> {
	return async (c, next) => {
		c.set("user", {
			id: userId,
			email: "buyer@noctura.id",
			name: "Raka Pratama",
			phone: "081234567890",
			emailVerified: true,
			image: null,
			role: "customer",
			banned: false,
			banReason: null,
			banExpires: null,
			createdAt: new Date(),
			updatedAt: new Date(),
		} as AuthEnv["Variables"]["user"]);
		c.set("session", {
			id: "00000000-0000-4000-8000-000000000099",
			userId,
			token: "test-session",
			expiresAt: new Date(Date.now() + 3600_000),
			createdAt: new Date(),
			updatedAt: new Date(),
			ipAddress: "127.0.0.1",
			userAgent: "node-test",
			impersonatedBy: null,
		} as AuthEnv["Variables"]["session"]);
		await next();
	};
}

test("TASK-308: checkoutFormSchema validates saved address mode and builds CheckoutInput", () => {
	const savedAddressId = "11111111-1111-4111-8111-111111111111";
	const values = {
		...createDefaultCheckoutFormValues({
			defaultAddressId: savedAddressId,
			hasSavedAddresses: true,
		}),
		courierCode: "jne",
		courierService: "REG",
		voucherCode: " noctura10 ",
		customerNotes: "  Titip di lobi utama  ",
	};

	assert.equal(validateCheckoutWithZod(values), undefined);

	const payload = buildCheckoutPayload(values);
	assert.deepEqual(payload, {
		addressId: savedAddressId,
		courierCode: "jne",
		courierService: "REG",
		voucherCode: "NOCTURA10",
		customerNotes: "Titip di lobi utama",
	});
});

test("TASK-308: checkoutFormSchema rejects missing saved address, missing region, and missing courier", () => {
	const invalidSaved = createDefaultCheckoutFormValues({
		hasSavedAddresses: false,
	});
	const res = checkoutFormSchema.safeParse(invalidSaved);
	assert.equal(res.success, false);
	if (!res.success) {
		const paths = res.error.issues.map((issue) => issue.path.join("."));
		assert.ok(paths.includes("newAddress.recipientName"));
		assert.ok(paths.includes("newAddress.rajaongkirSubdistrictId"));
		assert.ok(paths.includes("courierCode"));
		assert.ok(paths.includes("courierService"));
	}

	const validNew = {
		...createDefaultCheckoutFormValues({ hasSavedAddresses: false }),
		addressMode: "new" as const,
		newAddress: createEmptyNewAddressValues({
			label: "Studio",
			recipientName: "Nadia Putri",
			recipientPhone: "081298765432",
			addressLine: "Jl. Kemang Raya No. 18",
			rajaongkirSubdistrictId: 17543,
			provinceName: "DKI Jakarta",
			cityName: "Jakarta Selatan",
			districtName: "Mampang Prapatan",
			subdistrictName: "Bangka",
			postalCode: "12730",
			saveToAddressBook: false,
		}),
		courierCode: "sicepat",
		courierService: "BEST",
	};

	assert.equal(validateCheckoutWithZod(validNew), undefined);
	const built = buildCheckoutPayload(validNew);
	assert.equal(built.addressId, undefined);
	assert.equal(built.shippingAddress?.subdistrictName, "Bangka");
	assert.equal(built.courierCode, "sicepat");
	assert.equal(built.courierService, "BEST");
});

test("TASK-308: createAddressInputSchema enforces required Indonesian shipping fields", () => {
	const valid = createAddressInputSchema.safeParse({
		label: "Rumah",
		recipientName: "Sinta Dewi",
		recipientPhone: "081234567890",
		addressLine: "Jl. Senopati No. 12",
		rajaongkirSubdistrictId: 5779,
		provinceName: "DKI Jakarta",
		cityName: "Jakarta Selatan",
		districtName: "Kebayoran Baru",
		subdistrictName: "Senayan",
		postalCode: "12190",
		isDefault: true,
	});
	assert.equal(valid.success, true);

	const invalid = createAddressInputSchema.safeParse({
		label: "",
		recipientName: "A",
		recipientPhone: "123",
		addressLine: "Jl",
		rajaongkirSubdistrictId: 0,
		provinceName: "",
		cityName: "",
		districtName: "",
		subdistrictName: "",
		postalCode: "12",
	});
	assert.equal(invalid.success, false);
});

test("TASK-308: addresses Hono route handles list, create, set-default, and delete", async () => {
	const sampleAddress: UserAddressDto = {
		id: "22222222-2222-4222-8222-222222222222",
		userId: "00000000-0000-4000-8000-000000000011",
		label: "Kantor",
		recipientName: "Raka Pratama",
		recipientPhone: "081234567890",
		addressLine: "Jl. Sudirman Kav 52-53",
		rajaongkirSubdistrictId: 5779,
		rajaongkirDistrictId: null,
		provinceName: "DKI Jakarta",
		cityName: "Jakarta Selatan",
		districtName: "Kebayoran Baru",
		subdistrictName: "Senayan",
		postalCode: "12190",
		pinPointLat: null,
		pinPointLng: null,
		isDefault: true,
		createdAt: "2026-11-30T10:00:00.000Z",
		updatedAt: "2026-11-30T10:00:00.000Z",
	};

	const mockService: AddressService = {
		async listAddresses() {
			return { items: [sampleAddress] };
		},
		async createAddress(_userId, input) {
			return { ...sampleAddress, label: input.label };
		},
		async setDefaultAddress() {
			return sampleAddress;
		},
		async deleteAddress(_userId, addressId) {
			return { deletedId: addressId, newDefaultId: null };
		},
	};

	const app = new Hono().onError(errorHandler).route(
		"/api/addresses",
		createAddressesRoute({
			service: mockService,
			authMiddleware: createTestAuthMiddleware(),
		}),
	);

	const client = testClient(app);
	const listRes = await client.api.addresses.$get();
	assert.equal(listRes.status, 200);
	const listBody = await listRes.json();
	assert.equal(listBody.items.length, 1);

	const createRes = await client.api.addresses.$post({
		json: {
			label: "Studio",
			recipientName: "Raka Pratama",
			recipientPhone: "081234567890",
			addressLine: "Jl. Sudirman Kav 52-53",
			rajaongkirSubdistrictId: 5779,
			provinceName: "DKI Jakarta",
			cityName: "Jakarta Selatan",
			districtName: "Kebayoran Baru",
			subdistrictName: "Senayan",
			postalCode: "12190",
			isDefault: true,
		},
	});
	assert.equal(createRes.status, 201);

	const defaultRes = await client.api.addresses[":id"].default.$patch({
		param: { id: sampleAddress.id },
	});
	assert.equal(defaultRes.status, 200);

	const deleteRes = await client.api.addresses[":id"].$delete({
		param: { id: sampleAddress.id },
	});
	assert.equal(deleteRes.status, 200);
});

test("TASK-308: POST /api/cart/items and GET /api/orders/:id validate payloads and enforce ownership", async () => {
	const variantId = "33333333-3333-4333-8333-333333333333";
	const orderId = "44444444-4444-4444-8444-444444444444";

	const mockCart: UserCartResponse = {
		cartId: "55555555-5555-4555-8555-555555555555",
		userId: "00000000-0000-4000-8000-000000000011",
		items: [],
		totalItems: 2,
		subtotalIdr: 900_000,
	};

	const mockCartService: CartService = {
		async getOrCreateUserCart() {
			return mockCart.cartId;
		},
		async getUserCart() {
			return mockCart;
		},
		async addCartItem(_userId, reqVariantId, quantity) {
			assert.equal(reqVariantId, variantId);
			assert.equal(quantity, 2);
			return mockCart;
		},
		async mergeGuestCart() {
			throw new Error("unused");
		},
		async updateCartItemQuantity() {
			return mockCart;
		},
		async removeCartItem() {
			return mockCart;
		},
		async clearUserCart() {
			return mockCart;
		},
	};

	const sampleOrder: CheckoutOrderResponse = {
		id: orderId,
		orderNumber: "INV-261130-ABCD1234",
		idempotencyKey: "idem-key-1234",
		userId: "00000000-0000-4000-8000-000000000011",
		orderStatus: "paid",
		paymentStatus: "paid",
		subtotalIdr: 900_000,
		discountIdr: 0,
		shippingCostIdr: 24_000,
		grandTotalIdr: 924_000,
		voucherId: null,
		voucherCodeSnapshot: null,
		customerEmailSnapshot: "buyer@noctura.id",
		shippingAddressSnapshot: {
			recipientName: "Raka Pratama",
			recipientPhone: "081234567890",
			addressLine: "Jl. Sudirman Kav 52-53",
			rajaongkirSubdistrictId: 5779,
			provinceName: "DKI Jakarta",
			cityName: "Jakarta Selatan",
			districtName: "Kebayoran Baru",
			subdistrictName: "Senayan",
			postalCode: "12190",
		},
		customerNotes: null,
		reservedUntil: "2026-12-01T10:00:00.000Z",
		createdAt: "2026-11-30T10:00:00.000Z",
		items: [],
		shipment: {
			id: "66666666-6666-4666-8666-666666666666",
			direction: "outbound",
			shipmentStatus: "preparing",
			originSubdistrictId: 5779,
			destinationSubdistrictId: 5779,
			courierCode: "jne",
			courierService: "REG",
			etd: "1-2 hari",
			actualWeightGrams: 500,
			volumetricWeightGrams: 500,
			chargeableWeightGrams: 500,
			shippingCostIdr: 24_000,
		},
		payment: {
			id: "77777777-7777-4777-8777-777777777777",
			midtransOrderId: "INV-261130-ABCD1234-A1",
			snapToken: "snap-token-xyz",
			snapRedirectUrl: "https://app.sandbox.midtrans.com/snap/v2/vtweb/xyz",
			grossAmountIdr: 924_000,
			midtransStatus: "settlement",
			expiresAt: "2026-12-01T10:00:00.000Z",
		},
	};

	const app = new Hono()
		.onError(errorHandler)
		.route(
			"/api/cart",
			createCartRoute({
				service: mockCartService,
				authMiddleware: createTestAuthMiddleware(),
			}),
		)
		.route(
			"/api/orders",
			createOrdersRoute({
				service: {
					async listCustomerOrders() {
						return {
							items: [sampleOrder],
							pagination: {
								page: 1,
								limit: 10,
								total: 1,
								totalPages: 1,
								hasNextPage: false,
								hasPrevPage: false,
							},
							tabCounts: {
								all: 1,
								pending_payment: 0,
								processing: 1,
								shipped: 0,
								completed: 0,
								cancelled: 0,
							},
						};
					},
					async getCustomerOrderById(_userId, id) {
						if (id !== orderId) {
							throw new HTTPException(404, {
								message: "Pesanan tidak ditemukan.",
							});
						}
						return { order: sampleOrder };
					},
				},
				authMiddleware: createTestAuthMiddleware(),
			}),
		);

	const client = testClient(app);

	const cartRes = await client.api.cart.items.$post({
		json: { variantId, quantity: 2 },
	});
	assert.equal(cartRes.status, 200);
	const cartBody = await cartRes.json();
	assert.equal(cartBody.totalItems, 2);

	const orderRes = await client.api.orders[":id"].$get({
		param: { id: orderId },
	});
	assert.equal(orderRes.status, 200);
	const orderBody = await orderRes.json();
	assert.equal(orderBody.order.orderNumber, "INV-261130-ABCD1234");

	const missingRes = await client.api.orders[":id"].$get({
		param: { id: "88888888-8888-4888-8888-888888888888" },
	});
	assert.equal(missingRes.status, 404);
});

test("TASK-308: loadMidtransSnapScript injects async script with data-client-key and resolves window.snap", async () => {
	resetMidtransSnapLoaderForTests();

	assert.throws(
		() => resolveMidtransClientConfig({ clientKey: "" }),
		/VITE_MIDTRANS_CLIENT_KEY/,
	);

	const cfg = resolveMidtransClientConfig({
		clientKey: "SB-Mid-client-test123",
		snapUrl: "https://app.sandbox.midtrans.com/snap/snap.js",
	});
	assert.equal(cfg.clientKey, "SB-Mid-client-test123");

	const listeners = new Map<string, Array<() => void>>();
	const attributes = new Map<string, string>();
	const appended: unknown[] = [];

	const fakeScript = {
		src: "",
		async: false,
		dataset: {} as Record<string, string>,
		setAttribute(k: string, v: string) {
			attributes.set(k, v);
		},
		addEventListener(event: string, cb: () => void) {
			const list = listeners.get(event) ?? [];
			list.push(cb);
			listeners.set(event, list);
		},
		removeEventListener() {},
		remove() {},
	};

	const fakeSnap = {
		pay() {},
	};

	const g = globalThis as unknown as {
		window?: Record<string, unknown>;
		document?: Record<string, unknown>;
	};
	const prevWindow = g.window;
	const prevDocument = g.document;

	try {
		g.window = {};
		g.document = {
			querySelector: () => null,
			createElement: () => fakeScript,
			head: {
				appendChild(node: unknown) {
					appended.push(node);
					// Simulate browser finishing script load
					queueMicrotask(() => {
						if (g.window) {
							g.window.snap = fakeSnap;
						}
						for (const cb of listeners.get("load") ?? []) {
							cb();
						}
					});
				},
			},
		};

		const loaded = await loadMidtransSnapScript({
			clientKey: "SB-Mid-client-test123",
			snapUrl: "https://app.sandbox.midtrans.com/snap/snap.js",
		});

		assert.equal(loaded, fakeSnap);
		assert.equal(appended.length, 1);
		assert.equal(fakeScript.async, true);
		assert.equal(
			fakeScript.src,
			"https://app.sandbox.midtrans.com/snap/snap.js",
		);
		assert.equal(attributes.get("data-client-key"), "SB-Mid-client-test123");
		assert.equal(attributes.get("data-midtrans-snap"), "true");
	} finally {
		resetMidtransSnapLoaderForTests();
		if (prevWindow === undefined) {
			delete g.window;
		} else {
			g.window = prevWindow;
		}
		if (prevDocument === undefined) {
			delete g.document;
		} else {
			g.document = prevDocument;
		}
	}
});

test("createSnapTransaction retries once on transient TimeoutError and succeeds", async () => {
	let calls = 0;
	const fixedNow = new Date("2026-11-30T10:00:00.000Z");

	const svc = createMidtransService({
		now: () => fixedNow,
		getConfig: () => ({
			isProduction: false,
			serverKey: "SB-Mid-server-RETRYTEST",
		}),
		fetchFn: async () => {
			calls += 1;
			if (calls === 1) {
				const err = new DOMException(
					"The operation was aborted due to timeout",
					"TimeoutError",
				);
				throw err;
			}
			return new Response(
				JSON.stringify({
					token: "snap-retry-ok",
					redirect_url:
						"https://app.sandbox.midtrans.com/snap/v4/redirection/snap-retry-ok",
				}),
				{ status: 201, headers: { "Content-Type": "application/json" } },
			);
		},
	});

	const result = await svc.createSnapTransaction({
		orderId: "99999999-9999-4999-8999-999999999999",
		orderNumber: "INV-261130-RETRY1",
		attempt: 1,
		grandTotalIdr: 124_000,
		subtotalIdr: 100_000,
		discountIdr: 0,
		shippingCostIdr: 24_000,
		items: [
			{
				variantId: "11111111-1111-4111-8111-111111111111",
				sku: "NOC-TEST-01",
				name: "Noctura Blazer",
				unitPriceIdr: 100_000,
				quantity: 1,
			},
		],
		customer: {
			name: "Raka Pratama",
			email: "buyer@noctura.id",
			phone: "081234567890",
			shippingAddress: {
				recipientName: "Raka Pratama",
				recipientPhone: "081234567890",
				addressLine: "Jl. Sudirman No. 1",
				rajaongkirSubdistrictId: 5779,
				provinceName: "DKI Jakarta",
				cityName: "Jakarta Selatan",
				districtName: "Kebayoran Baru",
				subdistrictName: "Senayan",
				postalCode: "12190",
			},
		},
		reservedUntil: new Date(fixedNow.getTime() + 3600_000),
	});

	assert.equal(calls, 2);
	assert.equal(result.snapToken, "snap-retry-ok");
});
