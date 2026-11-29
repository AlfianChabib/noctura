import { and, eq, isNull, lt, ne, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { type Database, db } from "@/db";
import { orders, vouchers } from "@/db/schema/orders";
import { formatIdr } from "@/lib/format";
import {
	calculateVoucherDiscount,
	type VoucherOrderSnapshot,
	type VoucherValidateInput,
	type VoucherValidateResponse,
} from "@/shared/schemas/voucher";

export type DatabaseTransaction = Parameters<
	Parameters<Database["transaction"]>[0]
>[0];

type VoucherExecutor = Database | DatabaseTransaction;
type VoucherRecord = typeof vouchers.$inferSelect;

export interface VoucherServiceDeps {
	db?: Database;
	now?: () => Date;
}

export interface ReserveVoucherInput {
	code: string;
	userId: string;
	subtotalIdr: number;
	shippingCostIdr: number;
}

export interface VoucherService {
	validateVoucher(
		input: VoucherValidateInput,
		userId: string,
	): Promise<VoucherValidateResponse>;
	reserveVoucherForOrder(
		tx: DatabaseTransaction,
		input: ReserveVoucherInput,
	): Promise<VoucherOrderSnapshot>;
}

function normalizeVoucherCode(code: string): string {
	return code.trim().toUpperCase();
}

async function countActiveUserOrdersForVoucher(
	executor: VoucherExecutor,
	voucherId: string,
	userId: string,
): Promise<number> {
	const [row] = await executor
		.select({
			count: sql<number>`count(*)::int`,
		})
		.from(orders)
		.where(
			and(
				eq(orders.voucherId, voucherId),
				eq(orders.userId, userId),
				ne(orders.orderStatus, "cancelled"),
			),
		);

	return row?.count ?? 0;
}

function assertVoucherEligibility(params: {
	voucher: VoucherRecord | undefined;
	requestedCode: string;
	userUsageCount: number;
	subtotalIdr: number;
	referenceTime: Date;
}): asserts params is {
	voucher: VoucherRecord;
	requestedCode: string;
	userUsageCount: number;
	subtotalIdr: number;
	referenceTime: Date;
} {
	const { voucher, requestedCode, userUsageCount, subtotalIdr, referenceTime } =
		params;

	if (!voucher) {
		throw new HTTPException(404, {
			message: `Kode voucher "${requestedCode}" tidak ditemukan.`,
		});
	}

	if (!voucher.isActive) {
		throw new HTTPException(422, {
			message: `Kode voucher "${voucher.code}" sedang tidak aktif.`,
		});
	}

	if (referenceTime < voucher.startsAt) {
		throw new HTTPException(422, {
			message: `Kode voucher "${voucher.code}" belum berlaku.`,
		});
	}

	if (referenceTime > voucher.endsAt) {
		throw new HTTPException(422, {
			message: `Kode voucher "${voucher.code}" sudah kedaluwarsa.`,
		});
	}

	if (voucher.usageLimit !== null && voucher.usedCount >= voucher.usageLimit) {
		throw new HTTPException(422, {
			message: `Kuota penggunaan voucher "${voucher.code}" sudah habis.`,
		});
	}

	if (subtotalIdr < voucher.minOrderIdr) {
		throw new HTTPException(422, {
			message: `Minimal belanja ${formatIdr(voucher.minOrderIdr)} untuk menggunakan voucher "${voucher.code}".`,
		});
	}

	if (userUsageCount >= voucher.usagePerUser) {
		throw new HTTPException(422, {
			message: `Anda sudah mencapai batas penggunaan untuk voucher "${voucher.code}".`,
		});
	}
}

export function createVoucherService(
	deps: VoucherServiceDeps = {},
): VoucherService {
	const database = deps.db ?? db;
	const now = deps.now ?? (() => new Date());

	async function evaluateVoucher(
		executor: VoucherExecutor,
		params: {
			code: string;
			userId: string;
			subtotalIdr: number;
			shippingCostIdr: number;
			lockForUpdate: boolean;
		},
	) {
		const normalizedCode = normalizeVoucherCode(params.code);
		const referenceTime = now();

		const baseQuery = executor
			.select()
			.from(vouchers)
			.where(eq(vouchers.code, normalizedCode))
			.limit(1);

		const [voucher] = params.lockForUpdate
			? await baseQuery.for("update")
			: await baseQuery;

		const userUsageCount = voucher
			? await countActiveUserOrdersForVoucher(
					executor,
					voucher.id,
					params.userId,
				)
			: 0;

		assertVoucherEligibility({
			voucher,
			requestedCode: normalizedCode,
			userUsageCount,
			subtotalIdr: params.subtotalIdr,
			referenceTime,
		});

		const { discountIdr, grandTotalIdr } = calculateVoucherDiscount({
			discountType: voucher.discountType,
			discountValue: voucher.discountValue,
			maxDiscountIdr: voucher.maxDiscountIdr,
			subtotalIdr: params.subtotalIdr,
			shippingCostIdr: params.shippingCostIdr,
		});

		return {
			voucher,
			userUsageCount,
			referenceTime,
			discountIdr,
			grandTotalIdr,
		};
	}

	return {
		async validateVoucher(
			input: VoucherValidateInput,
			userId: string,
		): Promise<VoucherValidateResponse> {
			const { voucher, userUsageCount, discountIdr, grandTotalIdr } =
				await evaluateVoucher(database, {
					code: input.code,
					userId,
					subtotalIdr: input.subtotalIdr,
					shippingCostIdr: input.shippingCostIdr,
					lockForUpdate: false,
				});

			const remainingGlobalQuota =
				voucher.usageLimit !== null
					? Math.max(0, voucher.usageLimit - voucher.usedCount)
					: null;
			const remainingUserQuota = Math.max(
				0,
				voucher.usagePerUser - userUsageCount,
			);

			return {
				valid: true,
				voucherId: voucher.id,
				code: voucher.code,
				discountType: voucher.discountType,
				discountValue: voucher.discountValue,
				minOrderIdr: voucher.minOrderIdr,
				maxDiscountIdr: voucher.maxDiscountIdr,
				subtotalIdr: input.subtotalIdr,
				shippingCostIdr: input.shippingCostIdr,
				discountIdr,
				grandTotalIdr,
				remainingGlobalQuota,
				remainingUserQuota,
				endsAt: voucher.endsAt.toISOString(),
			};
		},

		async reserveVoucherForOrder(
			tx: DatabaseTransaction,
			input: ReserveVoucherInput,
		): Promise<VoucherOrderSnapshot> {
			const { voucher, referenceTime, discountIdr, grandTotalIdr } =
				await evaluateVoucher(tx, {
					code: input.code,
					userId: input.userId,
					subtotalIdr: input.subtotalIdr,
					shippingCostIdr: input.shippingCostIdr,
					lockForUpdate: true,
				});

			const [updated] = await tx
				.update(vouchers)
				.set({
					usedCount: sql`${vouchers.usedCount} + 1`,
					updatedAt: referenceTime,
				})
				.where(
					and(
						eq(vouchers.id, voucher.id),
						or(
							isNull(vouchers.usageLimit),
							lt(vouchers.usedCount, vouchers.usageLimit),
						),
					),
				)
				.returning({ id: vouchers.id });

			if (!updated) {
				throw new HTTPException(409, {
					message: `Kuota penggunaan voucher "${voucher.code}" baru saja habis.`,
				});
			}

			return {
				voucherId: voucher.id,
				voucherCodeSnapshot: voucher.code,
				discountType: voucher.discountType,
				discountIdr,
				grandTotalIdr,
			};
		},
	};
}

export const voucherService = createVoucherService();
