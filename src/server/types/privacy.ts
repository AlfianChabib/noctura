import type { ShippingAddressSnapshot } from "@/db/schema/orders";
import type { DatabaseTransaction } from "@/server/types/common";
import type {
	AdminDsrQueueQuery,
	AdminDsrQueueResponse,
	ConsentChoiceItemInput,
	ConsentLedgerEntryDto,
	ConsentType,
	CreateDsrRequestInput,
	CreateDsrRequestResponse,
	CustomerPrivacyOverviewResponse,
	DsrEscalationSweepItem,
	DsrEscalationSweepResponse,
	DsrRequestDto,
	DsrRequestType,
	DsrStatus,
	PortabilityExportInput,
	PortabilityExportResponse,
	RecordConsentsInput,
	RecordConsentsResponse,
} from "@/shared/schemas/privacy";

export interface RequestAuditMetadata {
	ipAddress: string;
	userAgent: string;
}

export interface ConsentLedgerRecord {
	id: string;
	userId: string | null;
	consentType: ConsentType;
	policyVersion: string;
	granted: boolean;
	ipAddress: string;
	userAgent: string;
	recordedAt: Date;
}

export interface CreateConsentLedgerPersistenceInput {
	userId: string;
	consentType: ConsentType;
	policyVersion: string;
	granted: boolean;
	ipAddress: string;
	userAgent: string;
	recordedAt: Date;
}

export interface DsrRequestRecord {
	id: string;
	userId: string | null;
	requestType: DsrRequestType;
	status: DsrStatus;
	deadlineAt: Date;
	handledBy: string | null;
	requestReason: string | null;
	resolutionNotes: string | null;
	escalationAlertSentAt: Date | null;
	createdAt: Date;
	completedAt: Date | null;
}

export interface AdminDsrQueueRecord extends DsrRequestRecord {
	userName: string | null;
	userEmail: string | null;
}

export interface CreateDsrPersistenceInput {
	userId: string;
	requestType: DsrRequestType;
	status: DsrStatus;
	deadlineAt: Date;
	requestReason: string | null;
	createdAt: Date;
}

export interface PortabilityUserProfileRecord {
	id: string;
	name: string;
	email: string;
	emailVerified: boolean;
	phone: string | null;
	role: string;
	createdAt: Date;
	updatedAt: Date;
}

export interface PortabilityAddressRecord {
	id: string;
	label: string;
	recipientName: string;
	recipientPhone: string;
	addressLine: string;
	rajaongkirSubdistrictId: number;
	rajaongkirDistrictId: number | null;
	provinceName: string;
	cityName: string;
	districtName: string;
	subdistrictName: string;
	postalCode: string;
	isDefault: boolean;
	createdAt: Date;
}

export interface PortabilityOrderItemRecord {
	id: string;
	orderId: string;
	skuSnapshot: string;
	productNameSnapshot: string;
	colorSnapshot: string;
	sizeSnapshot: string;
	unitPriceIdr: number;
	quantity: number;
	subtotalIdr: number;
}

export interface PortabilityShipmentRecord {
	id: string;
	orderId: string;
	direction: string;
	courierCode: string;
	courierService: string;
	awbNumber: string | null;
	shipmentStatus: string;
	shippedAt: Date | null;
	deliveredAt: Date | null;
}

export interface PortabilityOrderRecord {
	id: string;
	orderNumber: string;
	orderStatus: string;
	paymentStatus: string;
	subtotalIdr: number;
	discountIdr: number;
	shippingCostIdr: number;
	grandTotalIdr: number;
	voucherCodeSnapshot: string | null;
	customerEmailSnapshot: string;
	shippingAddressSnapshot: ShippingAddressSnapshot;
	customerNotes: string | null;
	paidAt: Date | null;
	completedAt: Date | null;
	cancelledAt: Date | null;
	createdAt: Date;
}

export interface PortabilityReturnRecord {
	id: string;
	rmaNumber: string;
	orderId: string;
	requestType: string;
	reasonCode: string;
	reasonDetail: string | null;
	status: string;
	returnCourier: string | null;
	returnAwb: string | null;
	refundAmountIdr: number | null;
	createdAt: Date;
	updatedAt: Date;
}

export interface PortabilityDataBundle {
	profile: PortabilityUserProfileRecord;
	addresses: PortabilityAddressRecord[];
	consents: ConsentLedgerRecord[];
	orders: PortabilityOrderRecord[];
	orderItems: PortabilityOrderItemRecord[];
	shipments: PortabilityShipmentRecord[];
	returnRequests: PortabilityReturnRecord[];
	dsrRequests: DsrRequestRecord[];
}

export interface PrivacyRepository {
	runInTransaction<T>(
		callback: (txRepo: PrivacyRepository) => Promise<T>,
	): Promise<T>;
	insertConsentEntries(
		entries: readonly CreateConsentLedgerPersistenceInput[],
		tx?: DatabaseTransaction,
	): Promise<ConsentLedgerRecord[]>;
	listUserConsents(userId: string): Promise<ConsentLedgerRecord[]>;
	findOpenDsrByUserAndType(
		userId: string,
		requestType: DsrRequestType,
	): Promise<DsrRequestRecord | null>;
	createDsrRequest(input: CreateDsrPersistenceInput): Promise<DsrRequestRecord>;
	listUserDsrRequests(userId: string): Promise<DsrRequestRecord[]>;
	listAllDsrRequestsForAdmin(): Promise<AdminDsrQueueRecord[]>;
	findDsrById?(dsrId: string): Promise<AdminDsrQueueRecord | null>;
	findEscalationEligibleDsrTickets(
		escalationCutoff: Date,
	): Promise<AdminDsrQueueRecord[]>;
	markDsrEscalationAlertSent(
		ids: readonly string[],
		sentAt: Date,
	): Promise<void>;
	loadPortabilityData(userId: string): Promise<PortabilityDataBundle | null>;
}

export interface PrivacyAlertNotifier {
	notifyDsrSubmitted(ticket: DsrRequestDto): Promise<void>;
	notifyDsrEscalation(
		tickets: readonly DsrEscalationSweepItem[],
		checkedAt: Date,
	): Promise<void>;
}

export interface PrivacyService {
	getCustomerPrivacyOverview(
		userId: string,
	): Promise<CustomerPrivacyOverviewResponse>;
	recordConsents(
		userId: string,
		input: RecordConsentsInput,
		auditMeta: RequestAuditMetadata,
		tx?: DatabaseTransaction,
	): Promise<RecordConsentsResponse>;
	recordConsentsBatchInTx(
		tx: DatabaseTransaction,
		userId: string,
		choices: readonly ConsentChoiceItemInput[],
		auditMeta: RequestAuditMetadata,
	): Promise<ConsentLedgerEntryDto[]>;
	submitDsrRequest(
		userId: string,
		input: CreateDsrRequestInput,
		auditMeta: RequestAuditMetadata,
	): Promise<CreateDsrRequestResponse>;
	exportCustomerDataPortability(
		userId: string,
		input: PortabilityExportInput,
	): Promise<PortabilityExportResponse>;
	exportAdminDsrData(
		dsrId: string,
		input: PortabilityExportInput,
	): Promise<PortabilityExportResponse>;
	listAdminDsrQueue(query: AdminDsrQueueQuery): Promise<AdminDsrQueueResponse>;
	runSlaEscalationCheck(options?: {
		dryRun?: boolean;
		horizonHours?: number;
	}): Promise<DsrEscalationSweepResponse>;
}

export interface PrivacyServiceDeps {
	repository?: PrivacyRepository;
	notifier?: PrivacyAlertNotifier;
	now?: () => Date;
	generatePassphrase?: () => string;
}

export interface DsrEscalationLogger {
	info(message: string, meta?: Record<string, unknown>): void;
	warn(message: string, meta?: Record<string, unknown>): void;
	error(message: string, meta?: Record<string, unknown>): void;
}

export interface DsrEscalationRunOptions {
	dryRun?: boolean;
	horizonHours?: number;
}

export interface DsrEscalationWorkerDeps {
	privacyService?: Pick<PrivacyService, "runSlaEscalationCheck">;
	logger?: DsrEscalationLogger;
}

export interface DsrEscalationWorker {
	run(options?: DsrEscalationRunOptions): Promise<DsrEscalationSweepResponse>;
}
