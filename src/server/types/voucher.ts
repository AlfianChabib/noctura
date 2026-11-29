import type { Database } from "@/db";
import type { vouchers } from "@/db/schema/orders";
import type {
	VoucherOrderSnapshot,
	VoucherValidateInput,
	VoucherValidateResponse,
} from "@/shared/schemas/voucher";
import type { DatabaseTransaction } from "./common";

export type VoucherExecutor = Database | DatabaseTransaction;
export type VoucherRecord = typeof vouchers.$inferSelect;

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
