import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { eq, inArray } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { testClient } from "hono/testing";
import { createVoucherAsyncValidator } from "@/components/checkout/voucher-input";
import { db } from "@/db";
import { users } from "@/db/schema/auth";
import { orders, vouchers } from "@/db/schema/orders";
import { api } from "@/lib/api-client";
import { VoucherApiError } from "@/lib/queries/vouchers";
import { type AppType, app } from "@/server/app";
import type { AuthEnv } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createVoucherRoute } from "@/server/routes/vouchers";
import { createVoucherService } from "@/server/services/voucher.service";
import {
	calculateVoucherDiscount,
	type VoucherValidateResponse,
	voucherValidateInputSchema,
} from "@/shared/schemas/voucher";

test("TASK-303: voucherValidateInputSchema normalizes uppercase codes and rejects invalid inputs", () => {
	const valid = voucherValidateInputSchema.safeParse({
		code: "  noctura10  ",
		subtotalIdr: 500_000,
		shippingCostIdr: 25_000,
	});
	assert.equal(valid.success, true);
	if (valid.success) {
		assert.equal(valid.data.code, "NOCTURA10");
		assert.equal(valid.data.subtotalIdr, 500_000);
		assert.equal(valid.data.shippingCostIdr, 25_000);
	}

	assert.equal(
		voucherValidateInputSchema.safeParse({
			code: "   ",
			subtotalIdr: 100_000,
			shippingCostIdr: 10_000,
		}).success,
		false,
	);

	assert.equal(
		voucherValidateInputSchema.safeParse({
			code: "A".repeat(41),
			subtotalIdr: 100_000,
			shippingCostIdr: 10_000,
		}).success,
		false,
	);

	assert.equal(
		voucherValidateInputSchema.safeParse({
			code: "NOCTURA10",
			subtotalIdr: -1,
			shippingCostIdr: 10_000,
		}).success,
		false,
	);

	assert.equal(
		voucherValidateInputSchema.safeParse({
			code: "NOCTURA10",
			subtotalIdr: 100_000,
			shippingCostIdr: 15_500.5,
		}).success,
		false,
	);
});

test("TASK-303: calculateVoucherDiscount enforces caps and prevents negative grand totals", () => {
	// Percentage with maxDiscountIdr cap
	const pctCapped = calculateVoucherDiscount({
		discountType: "percentage",
		discountValue: 25,
		maxDiscountIdr: 100_000,
		subtotalIdr: 1_000_000,
		shippingCostIdr: 24_000,
	});
	assert.equal(pctCapped.discountIdr, 100_000);
	assert.equal(pctCapped.grandTotalIdr, 924_000);

	// Percentage exceeding 100% must never exceed subtotal or produce negative total
	const pctOverSubtotal = calculateVoucherDiscount({
		discountType: "percentage",
		discountValue: 150,
		maxDiscountIdr: null,
		subtotalIdr: 200_000,
		shippingCostIdr: 15_000,
	});
	assert.equal(pctOverSubtotal.discountIdr, 200_000);
	assert.equal(pctOverSubtotal.grandTotalIdr, 15_000);

	// Fixed amount exceeding subtotal clamps to subtotal
	const fixedClamped = calculateVoucherDiscount({
		discountType: "fixed_amount",
		discountValue: 500_000,
		maxDiscountIdr: null,
		subtotalIdr: 320_000,
		shippingCostIdr: 18_000,
	});
	assert.equal(fixedClamped.discountIdr, 320_000);
	assert.equal(fixedClamped.grandTotalIdr, 18_000);

	// Free shipping capped at maxDiscountIdr and shippingCostIdr
	const freeShipCapped = calculateVoucherDiscount({
		discountType: "free_shipping",
		discountValue: 0,
		maxDiscountIdr: 20_000,
		subtotalIdr: 450_000,
		shippingCostIdr: 35_000,
	});
	assert.equal(freeShipCapped.discountIdr, 20_000);
	assert.equal(freeShipCapped.grandTotalIdr, 465_000);

	const freeShipFull = calculateVoucherDiscount({
		discountType: "free_shipping",
		discountValue: 0,
		maxDiscountIdr: null,
		subtotalIdr: 450_000,
		shippingCostIdr: 18_000,
	});
	assert.equal(freeShipFull.discountIdr, 18_000);
	assert.equal(freeShipFull.grandTotalIdr, 450_000);
});

test("TASK-303: debounced TanStack Form async validator handles empty, valid, error, and abort states", async () => {
	let applied = null as VoucherValidateResponse | null;
	let clearedCount = 0;
	const calledWith: string[] = [];

	const validator = createVoucherAsyncValidator({
		getSubtotalIdr: () => 500_000,
		getShippingCostIdr: () => 20_000,
		onApply: (voucher) => {
			applied = voucher;
		},
		onClear: () => {
			applied = null;
			clearedCount += 1;
		},
		validateFn: async (input) => {
			calledWith.push(input.code);
			if (input.code === "ABORTME") {
				const err = new Error("Aborted");
				err.name = "AbortError";
				throw err;
			}
			if (input.code === "EXPIRED") {
				throw new VoucherApiError(
					'Kode voucher "EXPIRED" sudah kedaluwarsa.',
					422,
				);
			}
			return {
				valid: true,
				voucherId: "11111111-1111-4111-8111-111111111111",
				code: input.code,
				discountType: "percentage",
				discountValue: 10,
				minOrderIdr: 0,
				maxDiscountIdr: 50_000,
				subtotalIdr: input.subtotalIdr,
				shippingCostIdr: input.shippingCostIdr,
				discountIdr: 50_000,
				grandTotalIdr: 470_000,
				remainingGlobalQuota: 9,
				remainingUserQuota: 1,
				endsAt: new Date().toISOString(),
			};
		},
	});

	// Empty value clears without hitting API
	assert.equal(await validator({ value: "   " }), undefined);
	assert.equal(calledWith.length, 0);
	assert.equal(clearedCount, 1);

	// Valid lowercase input normalizes and applies voucher
	assert.equal(await validator({ value: " noctura10 " }), undefined);
	assert.deepEqual(calledWith, ["NOCTURA10"]);
	assert.equal(applied?.code, "NOCTURA10");
	assert.equal(applied?.discountIdr, 50_000);

	// Aborted request preserves state without showing error
	assert.equal(await validator({ value: "abortme" }), undefined);
	assert.equal(applied?.code, "NOCTURA10");

	// API validation error returns friendly message and clears applied voucher
	const errMsg = await validator({ value: "expired" });
	assert.equal(errMsg, 'Kode voucher "EXPIRED" sudah kedaluwarsa.');
	assert.equal(applied, null);
	assert.equal(clearedCount, 2);
});

test("TASK-303: Hono app enforces auth on /api/vouchers/validate and exposes typed RPC route", async () => {
	const unauthRes = await app.request("/api/vouchers/validate", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			code: "NOCTURA10",
			subtotalIdr: 500_000,
			shippingCostIdr: 20_000,
		}),
	});
	assert.equal(unauthRes.status, 401);

	assert.equal(typeof api.vouchers.validations.$post, "function");

	const typedClient = testClient<AppType>(app);
	assert.equal(typeof typedClient.api.vouchers.validations.$post, "function");
});

test("TASK-303: End-to-end voucher business validation, quota guards, concurrency, and immutable order snapshots", async () => {
	const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
	let currentUserId = "";
	const fixedNow = new Date("2026-11-29T10:00:00.000Z");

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

	const service = createVoucherService({
		db,
		now: () => fixedNow,
	});

	const testApp = new Hono()
		.basePath("/api")
		.onError(errorHandler)
		.route(
			"/vouchers",
			createVoucherRoute({
				service,
				authMiddleware: injectActorMiddleware,
			}),
		);

	const createdUserIds: string[] = [];
	const createdVoucherIds: string[] = [];
	const createdOrderIds: string[] = [];

	const baseShippingSnapshot = {
		recipientName: "Alya Putri",
		recipientPhone: "081234567890",
		addressLine: "Jl. Senopati No. 10",
		rajaongkirSubdistrictId: 1234,
		provinceName: "DKI Jakarta",
		cityName: "Jakarta Selatan",
		districtName: "Kebayoran Baru",
		subdistrictName: "Senayan",
		postalCode: "12190",
	};

	try {
		const [customerA, customerB] = await db
			.insert(users)
			.values([
				{
					name: "Voucher Customer A",
					email: `voucher-a-${suffix}@noctura.test`,
					role: "customer",
				},
				{
					name: "Voucher Customer B",
					email: `voucher-b-${suffix}@noctura.test`,
					role: "customer",
				},
			])
			.returning({ id: users.id });
		createdUserIds.push(customerA.id, customerB.id);
		currentUserId = customerA.id;

		const codePrefix = `TST${suffix
			.replace(/[^a-zA-Z0-9]/g, "")
			.toUpperCase()
			.slice(0, 10)}`;
		const validWindowStart = new Date("2026-11-28T00:00:00.000Z");
		const validWindowEnd = new Date("2026-12-05T23:59:59.000Z");

		const insertedVouchers = await db
			.insert(vouchers)
			.values([
				{
					code: `${codePrefix}_PCT`,
					discountType: "percentage",
					discountValue: 20,
					minOrderIdr: 300_000,
					maxDiscountIdr: 120_000,
					usageLimit: 10,
					usagePerUser: 1,
					usedCount: 0,
					startsAt: validWindowStart,
					endsAt: validWindowEnd,
					isActive: true,
				},
				{
					code: `${codePrefix}_SHIP`,
					discountType: "free_shipping",
					discountValue: 0,
					minOrderIdr: 150_000,
					maxDiscountIdr: 25_000,
					usageLimit: null,
					usagePerUser: 2,
					usedCount: 0,
					startsAt: validWindowStart,
					endsAt: validWindowEnd,
					isActive: true,
				},
				{
					code: `${codePrefix}_EXP`,
					discountType: "fixed_amount",
					discountValue: 50_000,
					minOrderIdr: 0,
					maxDiscountIdr: null,
					usageLimit: 10,
					usagePerUser: 1,
					usedCount: 0,
					startsAt: new Date("2026-11-01T00:00:00.000Z"),
					endsAt: new Date("2026-11-29T09:59:59.000Z"),
					isActive: true,
				},
				{
					code: `${codePrefix}_SOON`,
					discountType: "fixed_amount",
					discountValue: 50_000,
					minOrderIdr: 0,
					maxDiscountIdr: null,
					usageLimit: 10,
					usagePerUser: 1,
					usedCount: 0,
					startsAt: new Date("2026-11-29T10:00:01.000Z"),
					endsAt: validWindowEnd,
					isActive: true,
				},
				{
					code: `${codePrefix}_OFF`,
					discountType: "fixed_amount",
					discountValue: 50_000,
					minOrderIdr: 0,
					maxDiscountIdr: null,
					usageLimit: 10,
					usagePerUser: 1,
					usedCount: 0,
					startsAt: validWindowStart,
					endsAt: validWindowEnd,
					isActive: false,
				},
				{
					code: `${codePrefix}_FULL`,
					discountType: "fixed_amount",
					discountValue: 50_000,
					minOrderIdr: 0,
					maxDiscountIdr: null,
					usageLimit: 3,
					usagePerUser: 1,
					usedCount: 3,
					startsAt: validWindowStart,
					endsAt: validWindowEnd,
					isActive: true,
				},
				{
					code: `${codePrefix}_RACE`,
					discountType: "fixed_amount",
					discountValue: 75_000,
					minOrderIdr: 100_000,
					maxDiscountIdr: null,
					usageLimit: 1,
					usagePerUser: 1,
					usedCount: 0,
					startsAt: validWindowStart,
					endsAt: validWindowEnd,
					isActive: true,
				},
			])
			.returning();
		createdVoucherIds.push(...insertedVouchers.map((v) => v.id));

		const pctVoucher = insertedVouchers.find(
			(v) => v.code === `${codePrefix}_PCT`,
		);
		assert.ok(pctVoucher);

		// 1. Unknown code -> 404
		const notFoundRes = await testApp.request("/api/vouchers/validate", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				code: `${codePrefix}_MISSING`,
				subtotalIdr: 500_000,
				shippingCostIdr: 20_000,
			}),
		});
		assert.equal(notFoundRes.status, 404);

		// 2. Expired / Not started / Inactive / Global quota exhausted -> 422
		for (const rejectedCode of [
			`${codePrefix}_EXP`,
			`${codePrefix}_SOON`,
			`${codePrefix}_OFF`,
			`${codePrefix}_FULL`,
		]) {
			const res = await testApp.request("/api/vouchers/validate", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					code: rejectedCode,
					subtotalIdr: 500_000,
					shippingCostIdr: 20_000,
				}),
			});
			assert.equal(
				res.status,
				422,
				`${rejectedCode} must be rejected with 422`,
			);
		}

		// 3. Below minimum order -> 422
		const minOrderRes = await testApp.request("/api/vouchers/validate", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				code: pctVoucher.code,
				subtotalIdr: 250_000,
				shippingCostIdr: 20_000,
			}),
		});
		assert.equal(minOrderRes.status, 422);

		// 4. Valid percentage voucher (lowercase input normalized, capped by maxDiscountIdr)
		const validPctRes = await testApp.request("/api/vouchers/validate", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				code: ` ${pctVoucher.code.toLowerCase()} `,
				subtotalIdr: 800_000,
				shippingCostIdr: 30_000,
			}),
		});
		assert.equal(validPctRes.status, 200);
		const pctBody = (await validPctRes.json()) as VoucherValidateResponse;
		assert.equal(pctBody.discountIdr, 120_000);
		assert.equal(pctBody.grandTotalIdr, 710_000);
		assert.equal(pctBody.remainingGlobalQuota, 10);
		assert.equal(pctBody.remainingUserQuota, 1);

		// 5. Valid free_shipping voucher capped at 25_000
		const validShipRes = await testApp.request("/api/vouchers/validate", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				code: `${codePrefix}_SHIP`,
				subtotalIdr: 200_000,
				shippingCostIdr: 38_000,
			}),
		});
		assert.equal(validShipRes.status, 200);
		const shipBody = (await validShipRes.json()) as VoucherValidateResponse;
		assert.equal(shipBody.discountIdr, 25_000);
		assert.equal(shipBody.grandTotalIdr, 213_000);

		// 6. Cancelled previous order does NOT exhaust usage_per_user, whereas active order DOES
		const [cancelledOrder] = await db
			.insert(orders)
			.values({
				orderNumber: `INV-CANC-${suffix.slice(0, 8)}`,
				userId: customerA.id,
				voucherId: pctVoucher.id,
				voucherCodeSnapshot: pctVoucher.code,
				orderStatus: "cancelled",
				paymentStatus: "expired",
				subtotalIdr: 500_000,
				discountIdr: 100_000,
				shippingCostIdr: 20_000,
				grandTotalIdr: 420_000,
				customerEmailSnapshot: `voucher-a-${suffix}@noctura.test`,
				shippingAddressSnapshot: baseShippingSnapshot,
				reservedUntil: fixedNow,
			})
			.returning({ id: orders.id });
		createdOrderIds.push(cancelledOrder.id);

		const afterCancelledRes = await testApp.request("/api/vouchers/validate", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				code: pctVoucher.code,
				subtotalIdr: 500_000,
				shippingCostIdr: 20_000,
			}),
		});
		assert.equal(afterCancelledRes.status, 200);

		const [paidOrder] = await db
			.insert(orders)
			.values({
				orderNumber: `INV-PAID-${suffix.slice(0, 8)}`,
				userId: customerA.id,
				voucherId: pctVoucher.id,
				voucherCodeSnapshot: pctVoucher.code,
				orderStatus: "paid",
				paymentStatus: "paid",
				subtotalIdr: 500_000,
				discountIdr: 100_000,
				shippingCostIdr: 20_000,
				grandTotalIdr: 420_000,
				customerEmailSnapshot: `voucher-a-${suffix}@noctura.test`,
				shippingAddressSnapshot: baseShippingSnapshot,
				reservedUntil: fixedNow,
			})
			.returning({ id: orders.id });
		createdOrderIds.push(paidOrder.id);

		const afterPaidRes = await testApp.request("/api/vouchers/validate", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				code: pctVoucher.code,
				subtotalIdr: 500_000,
				shippingCostIdr: 20_000,
			}),
		});
		assert.equal(afterPaidRes.status, 422);

		// 7. Concurrent reserveVoucherForOrder with usageLimit = 1 allows only 1 winner & persists immutable snapshot
		const raceCode = `${codePrefix}_RACE`;
		const attemptRedeem = async (userId: string, orderSuffix: string) => {
			return db.transaction(async (tx) => {
				const snapshot = await service.reserveVoucherForOrder(tx, {
					code: raceCode,
					userId,
					subtotalIdr: 400_000,
					shippingCostIdr: 25_000,
				});
				const [orderRow] = await tx
					.insert(orders)
					.values({
						orderNumber: `INV-R${orderSuffix}-${suffix.slice(0, 6)}`,
						userId,
						voucherId: snapshot.voucherId,
						voucherCodeSnapshot: snapshot.voucherCodeSnapshot,
						orderStatus: "pending_payment",
						paymentStatus: "unpaid",
						subtotalIdr: 400_000,
						discountIdr: snapshot.discountIdr,
						shippingCostIdr: 25_000,
						grandTotalIdr: snapshot.grandTotalIdr,
						customerEmailSnapshot: `race-${orderSuffix}@noctura.test`,
						shippingAddressSnapshot: baseShippingSnapshot,
						reservedUntil: fixedNow,
					})
					.returning({
						id: orders.id,
						voucherId: orders.voucherId,
						voucherCodeSnapshot: orders.voucherCodeSnapshot,
						discountIdr: orders.discountIdr,
						grandTotalIdr: orders.grandTotalIdr,
					});
				return orderRow;
			});
		};

		const raceResults = await Promise.allSettled([
			attemptRedeem(customerA.id, "A"),
			attemptRedeem(customerB.id, "B"),
		]);

		const winners = raceResults.filter((r) => r.status === "fulfilled");
		const losers = raceResults.filter((r) => r.status === "rejected");
		assert.equal(winners.length, 1);
		assert.equal(losers.length, 1);

		const winningOrder = winners[0].value;
		createdOrderIds.push(winningOrder.id);
		assert.equal(winningOrder.voucherCodeSnapshot, raceCode);
		assert.equal(winningOrder.discountIdr, 75_000);
		assert.equal(winningOrder.grandTotalIdr, 350_000);

		// Verify voucher row deletion sets orders.voucher_id to NULL while preserving immutable snapshot
		const raceVoucher = insertedVouchers.find((v) => v.code === raceCode);
		assert.ok(raceVoucher);
		await db.delete(vouchers).where(eq(vouchers.id, raceVoucher.id));

		const [snapshotAfterVoucherDelete] = await db
			.select({
				voucherId: orders.voucherId,
				voucherCodeSnapshot: orders.voucherCodeSnapshot,
				discountIdr: orders.discountIdr,
				grandTotalIdr: orders.grandTotalIdr,
			})
			.from(orders)
			.where(eq(orders.id, winningOrder.id))
			.limit(1);

		assert.equal(snapshotAfterVoucherDelete.voucherId, null);
		assert.equal(snapshotAfterVoucherDelete.voucherCodeSnapshot, raceCode);
		assert.equal(snapshotAfterVoucherDelete.discountIdr, 75_000);
		assert.equal(snapshotAfterVoucherDelete.grandTotalIdr, 350_000);
	} finally {
		if (createdOrderIds.length > 0) {
			await db.delete(orders).where(inArray(orders.id, createdOrderIds));
		}
		if (createdVoucherIds.length > 0) {
			await db.delete(vouchers).where(inArray(vouchers.id, createdVoucherIds));
		}
		if (createdUserIds.length > 0) {
			await db.delete(users).where(inArray(users.id, createdUserIds));
		}
	}
});
