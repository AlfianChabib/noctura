import type { Database } from "@/db";
import type { ShippingAddressSnapshot } from "@/db/schema/orders";
import type {
	PrivacyService,
	RequestAuditMetadata,
} from "@/server/types/privacy";
import type {
	CheckoutInput,
	CheckoutResponse,
} from "@/shared/schemas/checkout";
import type {
	ShippingQuoteRequest,
	ShippingQuoteResponse,
} from "@/shared/schemas/shipping";
import type { VoucherService } from "./voucher";

export interface CheckoutActor {
	id: string;
	email: string;
	name?: string | null;
	phone?: string | null;
}

export interface SnapPaymentRequest {
	orderId: string;
	orderNumber: string;
	attempt: number;
	grandTotalIdr: number;
	subtotalIdr: number;
	discountIdr: number;
	shippingCostIdr: number;
	items: Array<{
		variantId: string;
		sku: string;
		name: string;
		unitPriceIdr: number;
		quantity: number;
	}>;
	customer: {
		name: string;
		email: string;
		phone: string;
		shippingAddress: ShippingAddressSnapshot;
	};
	reservedUntil: Date;
}

export interface SnapPaymentResult {
	midtransOrderId: string;
	snapToken: string;
	snapRedirectUrl: string;
	expiresAt: Date;
	rawResponse?: unknown;
}

export interface SnapPaymentGateway {
	createSnapTransaction(input: SnapPaymentRequest): Promise<SnapPaymentResult>;
}

export type ShippingQuoteResolver = (
	input: ShippingQuoteRequest,
) => Promise<ShippingQuoteResponse>;

export interface CheckoutServiceDeps {
	db?: Database;
	voucherService?: Pick<VoucherService, "reserveVoucherForOrder">;
	privacyService?: Pick<PrivacyService, "recordConsentsBatchInTx">;
	resolveShippingQuote?: ShippingQuoteResolver;
	paymentGateway?: SnapPaymentGateway | null;
	now?: () => Date;
	generateOrderNumber?: (referenceTime: Date) => string;
}

export interface CheckoutService {
	createCheckout(
		actor: CheckoutActor,
		input: CheckoutInput,
		idempotencyKey: string,
		auditMeta?: RequestAuditMetadata,
	): Promise<CheckoutResponse>;
}

export interface AggregatedCheckoutItems {
	items: Array<{ variantId: string; quantity: number }>;
	quantityByVariantId: Map<string, number>;
	sortedVariantIds: string[];
	sourcedFromCart: boolean;
	cartId: string | null;
}

export interface AuthoritativeShippingQuote {
	originSubdistrictId: number;
	destinationSubdistrictId: number;
	courierCode: string;
	courierService: string;
	etd: string | null;
	actualWeightGrams: number;
	volumetricWeightGrams: number;
	chargeableWeightGrams: number;
	shippingCostIdr: number;
}
