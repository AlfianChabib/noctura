import type { orders, ShippingAddressSnapshot } from "@/db/schema/orders";
import type { ServiceActor } from "@/server/types/common";
import type {
	AdminDsrQueueRecord,
	DsrRequestRecord,
} from "@/server/types/privacy";
import type { OrderStatus } from "@/shared/schemas/orders";
import type {
	AnonymizationAuditSummary,
	AnonymizeAccountResponse,
	DsrStatus,
	MaskExpiredOrdersResponse,
	UpdateAdminDsrResponse,
	UpdateAdminDsrStatusInput,
} from "@/shared/schemas/privacy";

type PaymentStatus = typeof orders.$inferSelect.paymentStatus;

export interface AnonymizationUserRecord {
	id: string;
	name: string;
	email: string;
	phone: string | null;
	image: string | null;
	role: string;
	banned: boolean;
	deletedAt: Date | null;
}

export interface AnonymizationOrderQueryRow {
	id: string;
	orderNumber: string;
	userId: string | null;
	orderStatus: AnonymizationOrderRecord["orderStatus"];
	paymentStatus: AnonymizationOrderRecord["paymentStatus"];
	customerEmailSnapshot: string;
	shippingAddressSnapshot: AnonymizationOrderRecord["shippingAddressSnapshot"];
	customerNotes: string | null;
	paidAt: Date | null;
	completedAt: Date | null;
	cancelledAt: Date | null;
}

export interface AnonymizationOrderRecord {
	id: string;
	orderNumber: string;
	userId: string | null;
	orderStatus: OrderStatus;
	paymentStatus: PaymentStatus;
	customerEmailSnapshot: string;
	shippingAddressSnapshot: ShippingAddressSnapshot;
	customerNotes: string | null;
	paidAt: Date | null;
	completedAt: Date | null;
	cancelledAt: Date | null;
	outboundDeliveredAt: Date | null;
	hasOpenRma: boolean;
}

export interface DeletedPersonalAuthCounts {
	deletedSessionsCount: number;
	deletedAccountsCount: number;
	deletedAddressesCount: number;
	deletedCartsCount: number;
	deletedWishlistsCount: number;
	deletedVerificationsCount: number;
}

export interface AnonymizeUserAccountOptions {
	actorId?: string | null;
	dsrRequestId?: string;
	resolutionNotes?: string;
}

export interface OrderMaskingEvaluation {
	eligible: boolean;
	reason:
		| "eligible"
		| "open_rma"
		| "active_order_lifecycle"
		| "missing_delivery_timestamp"
		| "within_return_window"
		| "unsettled_payment";
}

export interface AnonymizationRepository {
	runInTransaction<T>(
		callback: (txRepo: AnonymizationRepository) => Promise<T>,
	): Promise<T>;
	findUserByIdForUpdate(
		userId: string,
	): Promise<AnonymizationUserRecord | null>;
	findDsrById(dsrId: string): Promise<AdminDsrQueueRecord | null>;
	findOpenErasureDsrByUserId(userId: string): Promise<DsrRequestRecord[]>;
	listOrdersForUserAnonymization(
		userId: string,
	): Promise<AnonymizationOrderRecord[]>;
	listUnlinkedMaskCandidateOrders(): Promise<AnonymizationOrderRecord[]>;
	unlinkOrderUserAndOptionallyMask(input: {
		orderId: string;
		maskPii: boolean;
		maskedEmail?: string;
		maskedAddressSnapshot?: ShippingAddressSnapshot;
		updatedAt: Date;
	}): Promise<void>;
	maskHistoricalOrder(input: {
		orderId: string;
		maskedEmail: string;
		maskedAddressSnapshot: ShippingAddressSnapshot;
		updatedAt: Date;
	}): Promise<void>;
	unlinkReturnRequestsByUserId(
		userId: string,
		updatedAt: Date,
	): Promise<number>;
	deleteUserPersonalAuthData(
		userId: string,
		originalEmail: string,
	): Promise<DeletedPersonalAuthCounts>;
	pseudonymizeUserRow(input: {
		userId: string;
		anonymizedName: string;
		anonymizedEmail: string;
		banReason: string;
		deletedAt: Date;
	}): Promise<void>;
	completeDsrTickets(input: {
		ids: readonly string[];
		handledBy: string | null;
		resolutionNotes: string;
		completedAt: Date;
	}): Promise<AdminDsrQueueRecord[]>;
	updateDsrStatus(input: {
		dsrId: string;
		status: DsrStatus;
		handledBy: string;
		resolutionNotes: string | null;
		completedAt: Date | null;
	}): Promise<AdminDsrQueueRecord | null>;
}

export interface AnonymizationService {
	anonymizeUserAccount(
		userId: string,
		options?: AnonymizeUserAccountOptions,
	): Promise<AnonymizeAccountResponse>;
	anonymizeByDsrRequest(
		dsrId: string,
		options: { actorId: string; resolutionNotes?: string },
	): Promise<AnonymizeAccountResponse>;
	updateDsrTicketStatus(
		dsrId: string,
		input: UpdateAdminDsrStatusInput,
		actor: Pick<ServiceActor, "id" | "role">,
	): Promise<UpdateAdminDsrResponse>;
	sweepDeferredOrderMasking(options?: {
		dryRun?: boolean;
	}): Promise<MaskExpiredOrdersResponse>;
}

export interface AnonymizationServiceDeps {
	repository?: AnonymizationRepository;
	now?: () => Date;
}

export type { AnonymizationAuditSummary };
