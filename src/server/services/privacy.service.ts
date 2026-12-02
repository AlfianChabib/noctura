import { and, asc, desc, eq, inArray, isNull, lte } from "drizzle-orm";
import { type Database, db } from "@/db";
import {
	dataSubjectRequests,
	userAddresses,
	userConsents,
	users,
} from "@/db/schema/auth";
import { shipments } from "@/db/schema/logistics";
import { orderItems, orders, returnRequests } from "@/db/schema/orders";
import {
	buildConsentSnapshot,
	buildPortabilityDocument,
	calculateCalendarDeadline72h,
	evaluateDsrSla,
	mapAdminDsrRecordToEscalationItem,
	mapConsentRecordToDto,
	mapDsrRecordToDto,
	normalizeConsentChoices,
} from "@/server/lib/privacy-helpers";
import { buildPaginationMeta } from "@/server/lib/query-utils";
import { ApiDomainError } from "@/server/middleware/error-handler";
import type { DatabaseTransaction } from "@/server/types/common";
import type {
	AdminDsrQueueRecord,
	ConsentLedgerRecord,
	CreateConsentLedgerPersistenceInput,
	CreateDsrPersistenceInput,
	DsrRequestRecord,
	PortabilityDataBundle,
	PrivacyAlertNotifier,
	PrivacyRepository,
	PrivacyService,
	PrivacyServiceDeps,
	RequestAuditMetadata,
} from "@/server/types/privacy";
import {
	ACTIVE_PRIVACY_POLICY_VERSION,
	type AdminDsrQueueItemDto,
	type AdminDsrQueueQuery,
	type AdminDsrQueueResponse,
	type AdminDsrQueueSummary,
	type ConsentChoiceItemInput,
	type ConsentLedgerEntryDto,
	type CreateDsrRequestInput,
	type CreateDsrRequestResponse,
	type CustomerPrivacyOverviewResponse,
	DSR_ESCALATION_HORIZON_HOURS,
	DSR_SLA_CALENDAR_HOURS,
	type DsrEscalationSweepResponse,
	type DsrRequestType,
	ESCALATION_ELIGIBLE_DSR_STATUSES,
	OPEN_DSR_STATUSES,
	type PortabilityExportInput,
	type PortabilityExportResponse,
	type RecordConsentsInput,
	type RecordConsentsResponse,
} from "@/shared/schemas/privacy";
import {
	encryptPortabilityPayload,
	generateOneTimePassphrase,
} from "@/shared/utils/privacy-crypto";
import { emailOrchestrator } from "./email/email-orchestrator";

export function createDrizzlePrivacyRepository(
	database: Database | DatabaseTransaction,
): PrivacyRepository {
	return {
		async runInTransaction<T>(
			callback: (txRepo: PrivacyRepository) => Promise<T>,
		): Promise<T> {
			if (
				"transaction" in database &&
				typeof database.transaction === "function"
			) {
				return (database as Database).transaction(async (tx) => {
					return callback(createDrizzlePrivacyRepository(tx));
				});
			}
			return callback(this);
		},

		async insertConsentEntries(
			entries: readonly CreateConsentLedgerPersistenceInput[],
			tx?: DatabaseTransaction,
		): Promise<ConsentLedgerRecord[]> {
			if (entries.length === 0) return [];
			const executor = tx ?? database;
			return executor
				.insert(userConsents)
				.values(
					entries.map((entry) => ({
						userId: entry.userId,
						consentType: entry.consentType,
						policyVersion: entry.policyVersion,
						granted: entry.granted,
						ipAddress: entry.ipAddress,
						userAgent: entry.userAgent,
						recordedAt: entry.recordedAt,
					})),
				)
				.returning();
		},

		async listUserConsents(userId: string): Promise<ConsentLedgerRecord[]> {
			return database
				.select()
				.from(userConsents)
				.where(eq(userConsents.userId, userId))
				.orderBy(desc(userConsents.recordedAt), desc(userConsents.id));
		},

		async findOpenDsrByUserAndType(
			userId: string,
			requestType: DsrRequestType,
		): Promise<DsrRequestRecord | null> {
			const [row] = await database
				.select()
				.from(dataSubjectRequests)
				.where(
					and(
						eq(dataSubjectRequests.userId, userId),
						eq(dataSubjectRequests.requestType, requestType),
						inArray(dataSubjectRequests.status, [...OPEN_DSR_STATUSES]),
					),
				)
				.orderBy(desc(dataSubjectRequests.createdAt))
				.limit(1);

			return row ?? null;
		},

		async createDsrRequest(
			input: CreateDsrPersistenceInput,
		): Promise<DsrRequestRecord> {
			const [row] = await database
				.insert(dataSubjectRequests)
				.values({
					userId: input.userId,
					requestType: input.requestType,
					status: input.status,
					deadlineAt: input.deadlineAt,
					requestReason: input.requestReason,
					createdAt: input.createdAt,
				})
				.returning();

			return row;
		},

		async listUserDsrRequests(userId: string): Promise<DsrRequestRecord[]> {
			return database
				.select()
				.from(dataSubjectRequests)
				.where(eq(dataSubjectRequests.userId, userId))
				.orderBy(desc(dataSubjectRequests.createdAt));
		},

		async listAllDsrRequestsForAdmin(): Promise<AdminDsrQueueRecord[]> {
			return database
				.select({
					id: dataSubjectRequests.id,
					userId: dataSubjectRequests.userId,
					requestType: dataSubjectRequests.requestType,
					status: dataSubjectRequests.status,
					deadlineAt: dataSubjectRequests.deadlineAt,
					handledBy: dataSubjectRequests.handledBy,
					requestReason: dataSubjectRequests.requestReason,
					resolutionNotes: dataSubjectRequests.resolutionNotes,
					escalationAlertSentAt: dataSubjectRequests.escalationAlertSentAt,
					createdAt: dataSubjectRequests.createdAt,
					completedAt: dataSubjectRequests.completedAt,
					userName: users.name,
					userEmail: users.email,
				})
				.from(dataSubjectRequests)
				.leftJoin(users, eq(dataSubjectRequests.userId, users.id))
				.orderBy(asc(dataSubjectRequests.deadlineAt));
		},

		async findDsrById(dsrId: string): Promise<AdminDsrQueueRecord | null> {
			const [row] = await database
				.select({
					id: dataSubjectRequests.id,
					userId: dataSubjectRequests.userId,
					requestType: dataSubjectRequests.requestType,
					status: dataSubjectRequests.status,
					deadlineAt: dataSubjectRequests.deadlineAt,
					handledBy: dataSubjectRequests.handledBy,
					requestReason: dataSubjectRequests.requestReason,
					resolutionNotes: dataSubjectRequests.resolutionNotes,
					escalationAlertSentAt: dataSubjectRequests.escalationAlertSentAt,
					createdAt: dataSubjectRequests.createdAt,
					completedAt: dataSubjectRequests.completedAt,
					userName: users.name,
					userEmail: users.email,
				})
				.from(dataSubjectRequests)
				.leftJoin(users, eq(dataSubjectRequests.userId, users.id))
				.where(eq(dataSubjectRequests.id, dsrId))
				.limit(1);

			return row ?? null;
		},

		async findEscalationEligibleDsrTickets(
			escalationCutoff: Date,
		): Promise<AdminDsrQueueRecord[]> {
			return database
				.select({
					id: dataSubjectRequests.id,
					userId: dataSubjectRequests.userId,
					requestType: dataSubjectRequests.requestType,
					status: dataSubjectRequests.status,
					deadlineAt: dataSubjectRequests.deadlineAt,
					handledBy: dataSubjectRequests.handledBy,
					requestReason: dataSubjectRequests.requestReason,
					resolutionNotes: dataSubjectRequests.resolutionNotes,
					escalationAlertSentAt: dataSubjectRequests.escalationAlertSentAt,
					createdAt: dataSubjectRequests.createdAt,
					completedAt: dataSubjectRequests.completedAt,
					userName: users.name,
					userEmail: users.email,
				})
				.from(dataSubjectRequests)
				.leftJoin(users, eq(dataSubjectRequests.userId, users.id))
				.where(
					and(
						inArray(dataSubjectRequests.status, [
							...ESCALATION_ELIGIBLE_DSR_STATUSES,
						]),
						lte(dataSubjectRequests.deadlineAt, escalationCutoff),
						isNull(dataSubjectRequests.escalationAlertSentAt),
					),
				)
				.orderBy(asc(dataSubjectRequests.deadlineAt));
		},

		async markDsrEscalationAlertSent(
			ids: readonly string[],
			sentAt: Date,
		): Promise<void> {
			if (ids.length === 0) return;
			await database
				.update(dataSubjectRequests)
				.set({ escalationAlertSentAt: sentAt })
				.where(inArray(dataSubjectRequests.id, [...ids]));
		},

		async loadPortabilityData(
			userId: string,
		): Promise<PortabilityDataBundle | null> {
			const [profile] = await database
				.select({
					id: users.id,
					name: users.name,
					email: users.email,
					emailVerified: users.emailVerified,
					phone: users.phone,
					role: users.role,
					createdAt: users.createdAt,
					updatedAt: users.updatedAt,
				})
				.from(users)
				.where(eq(users.id, userId))
				.limit(1);

			if (!profile) {
				return null;
			}

			const [addresses, consents, orderRows, returnRows, dsrRows] =
				await Promise.all([
					database
						.select({
							id: userAddresses.id,
							label: userAddresses.label,
							recipientName: userAddresses.recipientName,
							recipientPhone: userAddresses.recipientPhone,
							addressLine: userAddresses.addressLine,
							rajaongkirSubdistrictId: userAddresses.rajaongkirSubdistrictId,
							rajaongkirDistrictId: userAddresses.rajaongkirDistrictId,
							provinceName: userAddresses.provinceName,
							cityName: userAddresses.cityName,
							districtName: userAddresses.districtName,
							subdistrictName: userAddresses.subdistrictName,
							postalCode: userAddresses.postalCode,
							isDefault: userAddresses.isDefault,
							createdAt: userAddresses.createdAt,
						})
						.from(userAddresses)
						.where(eq(userAddresses.userId, userId))
						.orderBy(
							desc(userAddresses.isDefault),
							desc(userAddresses.createdAt),
						),
					database
						.select()
						.from(userConsents)
						.where(eq(userConsents.userId, userId))
						.orderBy(desc(userConsents.recordedAt), desc(userConsents.id)),
					database
						.select({
							id: orders.id,
							orderNumber: orders.orderNumber,
							orderStatus: orders.orderStatus,
							paymentStatus: orders.paymentStatus,
							subtotalIdr: orders.subtotalIdr,
							discountIdr: orders.discountIdr,
							shippingCostIdr: orders.shippingCostIdr,
							grandTotalIdr: orders.grandTotalIdr,
							voucherCodeSnapshot: orders.voucherCodeSnapshot,
							customerEmailSnapshot: orders.customerEmailSnapshot,
							shippingAddressSnapshot: orders.shippingAddressSnapshot,
							customerNotes: orders.customerNotes,
							paidAt: orders.paidAt,
							completedAt: orders.completedAt,
							cancelledAt: orders.cancelledAt,
							createdAt: orders.createdAt,
						})
						.from(orders)
						.where(eq(orders.userId, userId))
						.orderBy(desc(orders.createdAt)),
					database
						.select({
							id: returnRequests.id,
							rmaNumber: returnRequests.rmaNumber,
							orderId: returnRequests.orderId,
							requestType: returnRequests.requestType,
							reasonCode: returnRequests.reasonCode,
							reasonDetail: returnRequests.reasonDetail,
							status: returnRequests.status,
							returnCourier: returnRequests.returnCourier,
							returnAwb: returnRequests.returnAwb,
							refundAmountIdr: returnRequests.refundAmountIdr,
							createdAt: returnRequests.createdAt,
							updatedAt: returnRequests.updatedAt,
						})
						.from(returnRequests)
						.where(eq(returnRequests.userId, userId))
						.orderBy(desc(returnRequests.createdAt)),
					database
						.select()
						.from(dataSubjectRequests)
						.where(eq(dataSubjectRequests.userId, userId))
						.orderBy(desc(dataSubjectRequests.createdAt)),
				]);

			const orderIds = orderRows.map((order) => order.id);
			const [orderItemRows, shipmentRows] =
				orderIds.length > 0
					? await Promise.all([
							database
								.select({
									id: orderItems.id,
									orderId: orderItems.orderId,
									skuSnapshot: orderItems.skuSnapshot,
									productNameSnapshot: orderItems.productNameSnapshot,
									colorSnapshot: orderItems.colorSnapshot,
									sizeSnapshot: orderItems.sizeSnapshot,
									unitPriceIdr: orderItems.unitPriceIdr,
									quantity: orderItems.quantity,
									subtotalIdr: orderItems.subtotalIdr,
								})
								.from(orderItems)
								.where(inArray(orderItems.orderId, orderIds)),
							database
								.select({
									id: shipments.id,
									orderId: shipments.orderId,
									direction: shipments.direction,
									courierCode: shipments.courierCode,
									courierService: shipments.courierService,
									awbNumber: shipments.awbNumber,
									shipmentStatus: shipments.shipmentStatus,
									shippedAt: shipments.shippedAt,
									deliveredAt: shipments.deliveredAt,
								})
								.from(shipments)
								.where(inArray(shipments.orderId, orderIds)),
						])
					: [[], []];

			return {
				profile,
				addresses,
				consents,
				orders: orderRows,
				orderItems: orderItemRows,
				shipments: shipmentRows,
				returnRequests: returnRows,
				dsrRequests: dsrRows,
			};
		},
	};
}

export function createDefaultPrivacyAlertNotifier(): PrivacyAlertNotifier {
	return {
		async notifyDsrSubmitted(ticket) {
			console.info("[UU PDP DSR] Permintaan hak subjek data baru diterima", {
				dsrId: ticket.id,
				userId: ticket.userId,
				requestType: ticket.requestType,
				deadlineAt: ticket.deadlineAt,
				remainingHours: ticket.remainingHours,
			});

			if (!ticket.userId) {
				return;
			}

			const [userRow] = await db
				.select({ email: users.email, name: users.name })
				.from(users)
				.where(eq(users.id, ticket.userId))
				.limit(1);

			if (!userRow?.email) {
				return;
			}

			void emailOrchestrator.onDsrSubmitted({
				ticketId: ticket.id,
				customerEmail: userRow.email,
				customerName: userRow.name || "Pelanggan Noctura",
				requestType: ticket.requestType,
				status: ticket.status,
				submittedAt: ticket.createdAt,
				slaDeadlineAt: ticket.deadlineAt,
			});
		},

		async notifyDsrEscalation(tickets, checkedAt) {
			if (tickets.length === 0) return;
			console.warn(
				`[UU PDP SLA ESCALATION] ${tickets.length} tiket DSR mendekati atau melewati batas 72 jam kalender PP 33/2026.`,
				{
					checkedAt: checkedAt.toISOString(),
					tickets: tickets.map((ticket) => ({
						id: ticket.id,
						requestType: ticket.requestType,
						status: ticket.status,
						deadlineAt: ticket.deadlineAt,
						remainingHours: ticket.remainingHours,
						slaState: ticket.slaState,
					})),
				},
			);
		},
	};
}

export function createPrivacyService(
	deps: PrivacyServiceDeps = {},
): PrivacyService {
	const repository = deps.repository ?? createDrizzlePrivacyRepository(db);
	const notifier = deps.notifier ?? createDefaultPrivacyAlertNotifier();
	const now = deps.now ?? (() => new Date());
	const generatePassphrase =
		deps.generatePassphrase ?? (() => generateOneTimePassphrase(24));

	async function recordConsentEntries(
		repo: PrivacyRepository,
		userId: string,
		choices: readonly ConsentChoiceItemInput[],
		auditMeta: RequestAuditMetadata,
		recordedAt: Date,
		tx?: DatabaseTransaction,
	): Promise<ConsentLedgerRecord[]> {
		const normalized = normalizeConsentChoices(choices);
		return repo.insertConsentEntries(
			normalized.map((item) => ({
				userId,
				consentType: item.consentType,
				policyVersion: item.policyVersion,
				granted: item.granted,
				ipAddress: auditMeta.ipAddress,
				userAgent: auditMeta.userAgent,
				recordedAt,
			})),
			tx,
		);
	}

	return {
		async getCustomerPrivacyOverview(
			userId: string,
		): Promise<CustomerPrivacyOverviewResponse> {
			const currentTime = now();
			const [consents, dsrRows] = await Promise.all([
				repository.listUserConsents(userId),
				repository.listUserDsrRequests(userId),
			]);

			return {
				activePolicyVersion: ACTIVE_PRIVACY_POLICY_VERSION,
				slaCalendarHours: DSR_SLA_CALENDAR_HOURS,
				escalationHorizonHours: DSR_ESCALATION_HORIZON_HOURS,
				consentSnapshot: buildConsentSnapshot(consents),
				consentLedger: consents.map(mapConsentRecordToDto),
				dsrRequests: dsrRows.map((row) => mapDsrRecordToDto(row, currentTime)),
			};
		},

		async recordConsents(
			userId: string,
			input: RecordConsentsInput,
			auditMeta: RequestAuditMetadata,
			tx?: DatabaseTransaction,
		): Promise<RecordConsentsResponse> {
			const recordedAt = now();
			const inserted = await recordConsentEntries(
				repository,
				userId,
				input.consents,
				auditMeta,
				recordedAt,
				tx,
			);

			const fullLedger = tx
				? inserted
				: await repository.listUserConsents(userId);

			return {
				recordedCount: inserted.length,
				entries: inserted.map(mapConsentRecordToDto),
				consentSnapshot: buildConsentSnapshot(fullLedger),
			};
		},

		async recordConsentsBatchInTx(
			tx: DatabaseTransaction,
			userId: string,
			choices: readonly ConsentChoiceItemInput[],
			auditMeta: RequestAuditMetadata,
		): Promise<ConsentLedgerEntryDto[]> {
			const recordedAt = now();
			const inserted = await recordConsentEntries(
				repository,
				userId,
				choices,
				auditMeta,
				recordedAt,
				tx,
			);
			return inserted.map(mapConsentRecordToDto);
		},

		async submitDsrRequest(
			userId: string,
			input: CreateDsrRequestInput,
			auditMeta: RequestAuditMetadata,
		): Promise<CreateDsrRequestResponse> {
			const existingOpen = await repository.findOpenDsrByUserAndType(
				userId,
				input.requestType,
			);

			if (existingOpen) {
				throw new ApiDomainError(409, {
					code: "DSR_ALREADY_OPEN",
					message: `Permintaan hak subjek data '${input.requestType}' masih aktif dan sedang diproses (batas SLA hingga ${existingOpen.deadlineAt.toISOString()}).`,
				});
			}

			const createdAt = now();
			const deadlineAt = calculateCalendarDeadline72h(createdAt);

			const { createdTicket, withdrawnRecords } =
				await repository.runInTransaction(async (txRepo) => {
					const created = await txRepo.createDsrRequest({
						userId,
						requestType: input.requestType,
						status: "submitted",
						deadlineAt,
						requestReason: input.reason?.trim() || null,
						createdAt,
					});

					let withdrawn: ConsentLedgerRecord[] = [];
					if (input.requestType === "withdraw_consent") {
						const targets = input.withdrawConsentTypes ?? [
							"marketing_email",
							"marketing_wa",
						];
						withdrawn = await recordConsentEntries(
							txRepo,
							userId,
							targets.map((consentType) => ({
								consentType,
								granted: false,
								policyVersion: ACTIVE_PRIVACY_POLICY_VERSION,
							})),
							auditMeta,
							createdAt,
						);
					}

					return { createdTicket: created, withdrawnRecords: withdrawn };
				});

			const ticketDto = mapDsrRecordToDto(createdTicket, createdAt);

			try {
				await notifier.notifyDsrSubmitted(ticketDto);
			} catch (err) {
				console.error("[PrivacyService] Failed to dispatch DSR notification:", {
					dsrId: ticketDto.id,
					error: err instanceof Error ? err.message : String(err),
				});
			}

			return {
				request: ticketDto,
				...(withdrawnRecords.length > 0
					? {
							withdrawnConsents: withdrawnRecords.map(mapConsentRecordToDto),
						}
					: {}),
			};
		},

		async exportCustomerDataPortability(
			userId: string,
			input: PortabilityExportInput,
		): Promise<PortabilityExportResponse> {
			const exportedAt = now();
			const data = await repository.loadPortabilityData(userId);
			if (!data) {
				throw new ApiDomainError(404, {
					code: "USER_NOT_FOUND",
					message: "Akun pengguna tidak ditemukan untuk ekspor portabilitas.",
				});
			}

			const document = buildPortabilityDocument(data, exportedAt, exportedAt);
			const userSuppliedPassphrase = input.passphrase?.trim();
			const effectivePassphrase =
				userSuppliedPassphrase || generatePassphrase();

			const bundle = await encryptPortabilityPayload(
				document,
				effectivePassphrase,
				{
					exportedAt,
					subjectUserId: userId,
				},
			);

			const datePart = exportedAt.toISOString().slice(0, 10);
			return {
				filename: `noctura-pdp-portability-${datePart}.enc.json`,
				bundle,
				summary: {
					addressCount: data.addresses.length,
					consentLedgerCount: data.consents.length,
					orderCount: data.orders.length,
					returnRequestCount: data.returnRequests.length,
					dsrRequestCount: data.dsrRequests.length,
				},
				...(userSuppliedPassphrase
					? {}
					: { decryptionKey: effectivePassphrase }),
			};
		},

		async exportAdminDsrData(
			dsrId: string,
			input: PortabilityExportInput,
		): Promise<PortabilityExportResponse> {
			const ticket = repository.findDsrById
				? await repository.findDsrById(dsrId)
				: ((await repository.listAllDsrRequestsForAdmin()).find(
						(item) => item.id === dsrId,
					) ?? null);

			if (!ticket) {
				throw new ApiDomainError(404, {
					code: "DSR_NOT_FOUND",
					message: "Tiket permintaan hak subjek data (DSR) tidak ditemukan.",
				});
			}

			if (
				ticket.requestType !== "portability" &&
				ticket.requestType !== "access"
			) {
				throw new ApiDomainError(400, {
					code: "INVALID_DSR_TYPE",
					message:
						"Ekspor salinan data JSON terenkripsi hanya berlaku untuk tiket DSR bertipe 'access' atau 'portability'.",
				});
			}

			if (!ticket.userId) {
				throw new ApiDomainError(409, {
					code: "DSR_USER_UNLINKED",
					message:
						"Subjek data pada tiket DSR ini telah dianonimkan atau tidak lagi terhubung ke akun aktif.",
				});
			}

			return this.exportCustomerDataPortability(ticket.userId, input);
		},

		async listAdminDsrQueue(
			query: AdminDsrQueueQuery,
		): Promise<AdminDsrQueueResponse> {
			const currentTime = now();
			const allRecords = await repository.listAllDsrRequestsForAdmin();

			const summary: AdminDsrQueueSummary = {
				totalActive: 0,
				warning24hCount: 0,
				breachedCount: 0,
				healthyCount: 0,
				totalAll: allRecords.length,
				resolvedCount: 0,
			};

			const enriched: AdminDsrQueueItemDto[] = allRecords.map((row) => {
				const dto = mapDsrRecordToDto(row, currentTime);
				if (dto.slaState !== "resolved") {
					summary.totalActive += 1;
					if (dto.slaState === "breached") summary.breachedCount += 1;
					else if (dto.slaState === "warning_24h") summary.warning24hCount += 1;
					else summary.healthyCount += 1;
				} else {
					summary.resolvedCount = (summary.resolvedCount ?? 0) + 1;
				}
				return {
					...dto,
					userName: row.userName,
					userEmail: row.userEmail,
				};
			});

			const normalizedSearch = query.search?.trim().toLowerCase();

			const filtered = enriched.filter((item) => {
				if (query.status === "active") {
					if (item.slaState === "resolved") return false;
				} else if (query.status !== "all" && item.status !== query.status) {
					return false;
				}

				if (query.slaState !== "all" && item.slaState !== query.slaState) {
					return false;
				}

				if (
					query.requestType &&
					query.requestType !== "all" &&
					item.requestType !== query.requestType
				) {
					return false;
				}

				if (normalizedSearch) {
					const haystack = [
						item.id,
						item.userName ?? "",
						item.userEmail ?? "",
						item.userId ?? "",
						item.requestReason ?? "",
					]
						.join(" ")
						.toLowerCase();
					if (!haystack.includes(normalizedSearch)) {
						return false;
					}
				}

				return true;
			});

			const sortMode = query.sort ?? "deadline_asc";
			// Urgent active tickets (closest deadline first) always surface before resolved history in default mode.
			filtered.sort((a, b) => {
				if (sortMode === "created_desc") {
					return (
						new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
					);
				}
				if (sortMode === "created_asc") {
					return (
						new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
					);
				}

				const aResolved = a.slaState === "resolved" ? 1 : 0;
				const bResolved = b.slaState === "resolved" ? 1 : 0;
				if (aResolved !== bResolved) return aResolved - bResolved;

				const diff =
					new Date(a.deadlineAt).getTime() - new Date(b.deadlineAt).getTime();
				return sortMode === "deadline_desc" ? -diff : diff;
			});

			const total = filtered.length;
			const offset = (query.page - 1) * query.limit;
			const items = filtered.slice(offset, offset + query.limit);

			return {
				items,
				summary,
				pagination: buildPaginationMeta(query.page, query.limit, total),
			};
		},

		async runSlaEscalationCheck(
			options = {},
		): Promise<DsrEscalationSweepResponse> {
			const runId = crypto.randomUUID();
			const checkedAt = now();
			const dryRun = Boolean(options.dryRun);
			const horizonHours = options.horizonHours ?? DSR_ESCALATION_HORIZON_HOURS;
			const cutoff = new Date(
				checkedAt.getTime() + horizonHours * 60 * 60 * 1000,
			);

			const candidates =
				await repository.findEscalationEligibleDsrTickets(cutoff);
			const eligibleTickets = candidates.filter(
				(ticket) =>
					evaluateDsrSla(ticket, checkedAt, horizonHours).isEscalationDue,
			);

			const ticketSummaries = eligibleTickets.map((ticket) =>
				mapAdminDsrRecordToEscalationItem(ticket, checkedAt),
			);

			let escalatedCount = 0;
			if (!dryRun && eligibleTickets.length > 0) {
				await notifier.notifyDsrEscalation(ticketSummaries, checkedAt);
				await repository.markDsrEscalationAlertSent(
					eligibleTickets.map((ticket) => ticket.id),
					checkedAt,
				);
				escalatedCount = eligibleTickets.length;
			}

			return {
				runId,
				dryRun,
				checkedAt: checkedAt.toISOString(),
				eligibleCount: ticketSummaries.length,
				escalatedCount,
				tickets: ticketSummaries,
			};
		},
	};
}

export const privacyService = createPrivacyService();
