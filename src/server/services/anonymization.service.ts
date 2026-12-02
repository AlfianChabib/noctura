import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { type Database, db } from "@/db";
import {
	accounts,
	dataSubjectRequests,
	sessions,
	userAddresses,
	users,
	verifications,
} from "@/db/schema/auth";
import { shipments } from "@/db/schema/logistics";
import { carts, orders, returnRequests, wishlists } from "@/db/schema/orders";
import {
	ANONYMIZED_BAN_REASON,
	ANONYMIZED_USER_NAME,
	buildAnonymizationAuditNote,
	buildAnonymizedEmail,
	buildAnonymizedOrderEmail,
	evaluateOrderMaskingEligibility,
	isAnonymizedEmail,
	isShippingAddressSnapshotMasked,
	isTerminalRmaStatus,
	mapAdminDsrRecordToItemDto,
	maskShippingAddressSnapshot,
} from "@/server/lib/anonymization-helpers";
import { ApiDomainError } from "@/server/middleware/error-handler";
import type {
	AnonymizationOrderRecord,
	AnonymizationRepository,
	AnonymizationService,
	AnonymizationServiceDeps,
	AnonymizationUserRecord,
	AnonymizeUserAccountOptions,
	DeletedPersonalAuthCounts,
} from "@/server/types/anonymization";
import type { DatabaseTransaction, ServiceActor } from "@/server/types/common";
import type {
	AdminDsrQueueRecord,
	DsrRequestRecord,
} from "@/server/types/privacy";
import {
	type AnonymizationAuditSummary,
	type AnonymizeAccountResponse,
	type DsrStatus,
	type MaskExpiredOrdersResponse,
	OPEN_DSR_STATUSES,
	type UpdateAdminDsrResponse,
	type UpdateAdminDsrStatusInput,
} from "@/shared/schemas/privacy";

type OrderQueryRow = {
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
};

async function hydrateOrderMaskingContext(
	database: Database | DatabaseTransaction,
	orderRows: readonly OrderQueryRow[],
): Promise<AnonymizationOrderRecord[]> {
	if (orderRows.length === 0) return [];

	const orderIds = orderRows.map((row) => row.id);
	const [shipmentRows, rmaRows] = await Promise.all([
		database
			.select({
				orderId: shipments.orderId,
				deliveredAt: shipments.deliveredAt,
				createdAt: shipments.createdAt,
			})
			.from(shipments)
			.where(
				and(
					inArray(shipments.orderId, orderIds),
					eq(shipments.direction, "outbound"),
				),
			)
			.orderBy(desc(shipments.createdAt)),
		database
			.select({
				orderId: returnRequests.orderId,
				status: returnRequests.status,
			})
			.from(returnRequests)
			.where(inArray(returnRequests.orderId, orderIds)),
	]);

	const deliveredAtByOrderId = new Map<string, Date | null>();
	for (const shipment of shipmentRows) {
		if (!deliveredAtByOrderId.has(shipment.orderId)) {
			deliveredAtByOrderId.set(shipment.orderId, shipment.deliveredAt);
		}
	}

	const openRmaOrderIds = new Set<string>();
	for (const rma of rmaRows) {
		if (!isTerminalRmaStatus(rma.status)) {
			openRmaOrderIds.add(rma.orderId);
		}
	}

	return orderRows.map((row) => ({
		...row,
		outboundDeliveredAt: deliveredAtByOrderId.get(row.id) ?? null,
		hasOpenRma: openRmaOrderIds.has(row.id),
	}));
}

export function createDrizzleAnonymizationRepository(
	database: Database | DatabaseTransaction,
): AnonymizationRepository {
	return {
		async runInTransaction<T>(
			callback: (txRepo: AnonymizationRepository) => Promise<T>,
		): Promise<T> {
			if (
				"transaction" in database &&
				typeof database.transaction === "function"
			) {
				return (database as Database).transaction(async (tx) => {
					return callback(createDrizzleAnonymizationRepository(tx));
				});
			}
			return callback(this);
		},

		async findUserByIdForUpdate(
			userId: string,
		): Promise<AnonymizationUserRecord | null> {
			const [row] = await database
				.select({
					id: users.id,
					name: users.name,
					email: users.email,
					phone: users.phone,
					image: users.image,
					role: users.role,
					banned: users.banned,
					deletedAt: users.deletedAt,
				})
				.from(users)
				.where(eq(users.id, userId))
				.for("update")
				.limit(1);

			return row ?? null;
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

		async findOpenErasureDsrByUserId(
			userId: string,
		): Promise<DsrRequestRecord[]> {
			return database
				.select()
				.from(dataSubjectRequests)
				.where(
					and(
						eq(dataSubjectRequests.userId, userId),
						eq(dataSubjectRequests.requestType, "erasure"),
						inArray(dataSubjectRequests.status, [...OPEN_DSR_STATUSES]),
					),
				);
		},

		async listOrdersForUserAnonymization(
			userId: string,
		): Promise<AnonymizationOrderRecord[]> {
			const orderRows = await database
				.select({
					id: orders.id,
					orderNumber: orders.orderNumber,
					userId: orders.userId,
					orderStatus: orders.orderStatus,
					paymentStatus: orders.paymentStatus,
					customerEmailSnapshot: orders.customerEmailSnapshot,
					shippingAddressSnapshot: orders.shippingAddressSnapshot,
					customerNotes: orders.customerNotes,
					paidAt: orders.paidAt,
					completedAt: orders.completedAt,
					cancelledAt: orders.cancelledAt,
				})
				.from(orders)
				.where(eq(orders.userId, userId));

			return hydrateOrderMaskingContext(database, orderRows);
		},

		async listUnlinkedMaskCandidateOrders(): Promise<
			AnonymizationOrderRecord[]
		> {
			const orderRows = await database
				.select({
					id: orders.id,
					orderNumber: orders.orderNumber,
					userId: orders.userId,
					orderStatus: orders.orderStatus,
					paymentStatus: orders.paymentStatus,
					customerEmailSnapshot: orders.customerEmailSnapshot,
					shippingAddressSnapshot: orders.shippingAddressSnapshot,
					customerNotes: orders.customerNotes,
					paidAt: orders.paidAt,
					completedAt: orders.completedAt,
					cancelledAt: orders.cancelledAt,
				})
				.from(orders)
				.where(
					and(
						isNull(orders.userId),
						inArray(orders.orderStatus, [
							"completed",
							"delivered",
							"returned",
							"cancelled",
						]),
					),
				);

			const unmasked = orderRows.filter(
				(row) => !isShippingAddressSnapshotMasked(row.shippingAddressSnapshot),
			);
			return hydrateOrderMaskingContext(database, unmasked);
		},

		async unlinkOrderUserAndOptionallyMask(input): Promise<void> {
			await database
				.update(orders)
				.set({
					userId: null,
					...(input.maskPii
						? {
								shippingAddressSnapshot: input.maskedAddressSnapshot,
								customerEmailSnapshot: input.maskedEmail,
								customerNotes: null,
							}
						: {}),
					updatedAt: input.updatedAt,
				})
				.where(eq(orders.id, input.orderId));
		},

		async maskHistoricalOrder(input): Promise<void> {
			await database
				.update(orders)
				.set({
					shippingAddressSnapshot: input.maskedAddressSnapshot,
					customerEmailSnapshot: input.maskedEmail,
					customerNotes: null,
					updatedAt: input.updatedAt,
				})
				.where(eq(orders.id, input.orderId));
		},

		async unlinkReturnRequestsByUserId(
			userId: string,
			updatedAt: Date,
		): Promise<number> {
			const updated = await database
				.update(returnRequests)
				.set({ userId: null, updatedAt })
				.where(eq(returnRequests.userId, userId))
				.returning({ id: returnRequests.id });
			return updated.length;
		},

		async deleteUserPersonalAuthData(
			userId: string,
			originalEmail: string,
		): Promise<DeletedPersonalAuthCounts> {
			const [
				deletedSessions,
				deletedAccounts,
				deletedAddresses,
				deletedCarts,
				deletedWishlists,
				deletedVerifications,
			] = await Promise.all([
				database
					.delete(sessions)
					.where(eq(sessions.userId, userId))
					.returning({ id: sessions.id }),
				database
					.delete(accounts)
					.where(eq(accounts.userId, userId))
					.returning({ id: accounts.id }),
				database
					.delete(userAddresses)
					.where(eq(userAddresses.userId, userId))
					.returning({ id: userAddresses.id }),
				database
					.delete(carts)
					.where(eq(carts.userId, userId))
					.returning({ id: carts.id }),
				database
					.delete(wishlists)
					.where(eq(wishlists.userId, userId))
					.returning({ id: wishlists.id }),
				originalEmail
					? database
							.delete(verifications)
							.where(eq(verifications.identifier, originalEmail))
							.returning({ id: verifications.id })
					: Promise.resolve([]),
			]);

			return {
				deletedSessionsCount: deletedSessions.length,
				deletedAccountsCount: deletedAccounts.length,
				deletedAddressesCount: deletedAddresses.length,
				deletedCartsCount: deletedCarts.length,
				deletedWishlistsCount: deletedWishlists.length,
				deletedVerificationsCount: deletedVerifications.length,
			};
		},

		async pseudonymizeUserRow(input): Promise<void> {
			await database
				.update(users)
				.set({
					name: input.anonymizedName,
					email: input.anonymizedEmail,
					emailVerified: false,
					phone: null,
					image: null,
					banned: true,
					banReason: input.banReason,
					banExpires: null,
					deletedAt: input.deletedAt,
					updatedAt: input.deletedAt,
				})
				.where(eq(users.id, input.userId));
		},

		async completeDsrTickets(input): Promise<AdminDsrQueueRecord[]> {
			if (input.ids.length === 0) return [];
			await database
				.update(dataSubjectRequests)
				.set({
					status: "completed",
					handledBy: input.handledBy,
					resolutionNotes: input.resolutionNotes,
					completedAt: input.completedAt,
				})
				.where(inArray(dataSubjectRequests.id, [...input.ids]));

			const updatedRows = await Promise.all(
				input.ids.map((id) => this.findDsrById(id)),
			);
			return updatedRows.filter(
				(row): row is AdminDsrQueueRecord => row !== null,
			);
		},

		async updateDsrStatus(input): Promise<AdminDsrQueueRecord | null> {
			const [updated] = await database
				.update(dataSubjectRequests)
				.set({
					status: input.status,
					handledBy: input.handledBy,
					...(input.resolutionNotes !== null
						? { resolutionNotes: input.resolutionNotes }
						: {}),
					...(input.completedAt !== null
						? { completedAt: input.completedAt }
						: {}),
				})
				.where(eq(dataSubjectRequests.id, input.dsrId))
				.returning({ id: dataSubjectRequests.id });

			if (!updated) return null;
			return this.findDsrById(updated.id);
		},
	};
}

export function createAnonymizationService(
	deps: AnonymizationServiceDeps = {},
): AnonymizationService {
	const repository =
		deps.repository ?? createDrizzleAnonymizationRepository(db);
	const now = deps.now ?? (() => new Date());

	async function executeAnonymization(
		userId: string,
		options: AnonymizeUserAccountOptions = {},
	): Promise<AnonymizeAccountResponse> {
		if (options.actorId && options.actorId === userId) {
			throw new ApiDomainError(400, {
				code: "CANNOT_ANONYMIZE_SELF",
				message:
					"Administrator tidak dapat menganonimkan akunnya sendiri melalui endpoint operasional.",
			});
		}

		const executedAt = now();
		const anonymizedEmail = buildAnonymizedEmail(userId);

		return repository.runInTransaction(async (txRepo) => {
			const targetUser = await txRepo.findUserByIdForUpdate(userId);
			if (!targetUser) {
				throw new ApiDomainError(404, {
					code: "USER_NOT_FOUND",
					message: "Akun pengguna tidak ditemukan.",
				});
			}

			if (
				targetUser.deletedAt !== null ||
				isAnonymizedEmail(targetUser.email)
			) {
				throw new ApiDomainError(409, {
					code: "ACCOUNT_ALREADY_ANONYMIZED",
					message:
						"Akun pengguna ini sudah dianonimkan secara permanen sebelumnya.",
				});
			}

			const targetDsrIds: string[] = [];
			if (options.dsrRequestId) {
				const explicitDsr = await txRepo.findDsrById(options.dsrRequestId);
				if (!explicitDsr) {
					throw new ApiDomainError(404, {
						code: "DSR_NOT_FOUND",
						message: "Tiket permintaan hak subjek data (DSR) tidak ditemukan.",
					});
				}
				if (explicitDsr.userId !== userId) {
					throw new ApiDomainError(400, {
						code: "DSR_USER_MISMATCH",
						message: "Tiket DSR tidak terkait dengan akun pengguna target.",
					});
				}
				if (explicitDsr.requestType !== "erasure") {
					throw new ApiDomainError(400, {
						code: "INVALID_DSR_TYPE",
						message:
							"Anonimisasi akun hanya dapat dieksekusi untuk tiket DSR bertipe 'erasure'.",
					});
				}
				if (
					explicitDsr.status === "completed" ||
					explicitDsr.status === "rejected"
				) {
					throw new ApiDomainError(409, {
						code: "DSR_ALREADY_FINALIZED",
						message: `Tiket DSR ini sudah berstatus '${explicitDsr.status}'.`,
					});
				}
				targetDsrIds.push(explicitDsr.id);
			}

			const openErasureTickets =
				await txRepo.findOpenErasureDsrByUserId(userId);
			for (const ticket of openErasureTickets) {
				if (!targetDsrIds.includes(ticket.id)) {
					targetDsrIds.push(ticket.id);
				}
			}

			// 1. Unlink orders (ON DELETE SET NULL semantics) & mask eligible post-H+7 historical orders.
			//    Financial rows (orders, order_items, payments, payment_refunds, shipments) are NEVER deleted.
			const userOrders = await txRepo.listOrdersForUserAnonymization(userId);
			let maskedOrdersCount = 0;
			let retainedUnmaskedOrdersCount = 0;

			for (const order of userOrders) {
				const eligibility = evaluateOrderMaskingEligibility(order, executedAt);
				if (eligibility.eligible) {
					await txRepo.unlinkOrderUserAndOptionallyMask({
						orderId: order.id,
						maskPii: true,
						maskedEmail: anonymizedEmail,
						maskedAddressSnapshot: maskShippingAddressSnapshot(
							order.shippingAddressSnapshot,
						),
						updatedAt: executedAt,
					});
					maskedOrdersCount += 1;
				} else {
					await txRepo.unlinkOrderUserAndOptionallyMask({
						orderId: order.id,
						maskPii: false,
						updatedAt: executedAt,
					});
					retainedUnmaskedOrdersCount += 1;
				}
			}

			// 2. Unlink return_requests user reference while preserving RMA & refund financial trail.
			const unlinkedReturnRequestsCount =
				await txRepo.unlinkReturnRequestsByUserId(userId, executedAt);

			// 3. Revoke sessions, OAuth/credential accounts, addresses, carts, wishlists & verifications.
			const deletedCounts = await txRepo.deleteUserPersonalAuthData(
				userId,
				targetUser.email,
			);

			// 4. Permanently pseudonymize users table & lock Better Auth access.
			await txRepo.pseudonymizeUserRow({
				userId,
				anonymizedName: ANONYMIZED_USER_NAME,
				anonymizedEmail,
				banReason: ANONYMIZED_BAN_REASON,
				deletedAt: executedAt,
			});

			const audit: AnonymizationAuditSummary = {
				...deletedCounts,
				unlinkedOrdersCount: userOrders.length,
				maskedOrdersCount,
				retainedUnmaskedOrdersCount,
				unlinkedReturnRequestsCount,
				completedDsrIds: targetDsrIds,
			};

			// 5. Mark erasure DSR ticket(s) completed with technical audit notes (without leaking old PII).
			const auditNote = buildAnonymizationAuditNote(
				audit,
				options.resolutionNotes,
			);
			const completedTickets = await txRepo.completeDsrTickets({
				ids: targetDsrIds,
				handledBy: options.actorId ?? null,
				resolutionNotes: auditNote,
				completedAt: executedAt,
			});

			const primaryTicket =
				(options.dsrRequestId
					? completedTickets.find((t) => t.id === options.dsrRequestId)
					: completedTickets[0]) ?? null;

			return {
				userId,
				anonymizedEmail,
				deletedAt: executedAt.toISOString(),
				dsrTicket: primaryTicket
					? mapAdminDsrRecordToItemDto(primaryTicket, executedAt)
					: null,
				audit,
			};
		});
	}

	return {
		anonymizeUserAccount: executeAnonymization,

		async anonymizeByDsrRequest(
			dsrId: string,
			options: { actorId: string; resolutionNotes?: string },
		): Promise<AnonymizeAccountResponse> {
			const ticket = await repository.findDsrById(dsrId);
			if (!ticket) {
				throw new ApiDomainError(404, {
					code: "DSR_NOT_FOUND",
					message: "Tiket permintaan hak subjek data (DSR) tidak ditemukan.",
				});
			}

			if (ticket.requestType !== "erasure") {
				throw new ApiDomainError(400, {
					code: "INVALID_DSR_TYPE",
					message:
						"Endpoint anonimisasi hanya berlaku untuk tiket DSR bertipe 'erasure'.",
				});
			}

			if (!ticket.userId) {
				throw new ApiDomainError(409, {
					code: "DSR_USER_UNLINKED",
					message:
						"Tiket DSR ini tidak lagi memiliki tautan user aktif atau akunnya telah dianonimkan.",
				});
			}

			return executeAnonymization(ticket.userId, {
				actorId: options.actorId,
				dsrRequestId: dsrId,
				resolutionNotes: options.resolutionNotes,
			});
		},

		async updateDsrTicketStatus(
			dsrId: string,
			input: UpdateAdminDsrStatusInput,
			actor: Pick<ServiceActor, "id" | "role">,
		): Promise<UpdateAdminDsrResponse> {
			const existing = await repository.findDsrById(dsrId);
			if (!existing) {
				throw new ApiDomainError(404, {
					code: "DSR_NOT_FOUND",
					message: "Tiket permintaan hak subjek data (DSR) tidak ditemukan.",
				});
			}

			if (existing.status === "completed" || existing.status === "rejected") {
				throw new ApiDomainError(409, {
					code: "DSR_ALREADY_FINALIZED",
					message: `Tiket DSR ini sudah berstatus final '${existing.status}'.`,
				});
			}

			if (existing.requestType === "erasure" && input.status === "completed") {
				throw new ApiDomainError(400, {
					code: "ERASURE_REQUIRES_ANONYMIZATION",
					message:
						"Tiket 'erasure' wajib diselesaikan melalui endpoint anonimisasi akun agar PII pengguna terhapus sesuai UU PDP.",
				});
			}

			const currentTime = now();
			const completedAt: Date | null =
				input.status === "completed" || input.status === "rejected"
					? currentTime
					: null;

			const updated = await repository.updateDsrStatus({
				dsrId,
				status: input.status as DsrStatus,
				handledBy: actor.id,
				resolutionNotes: input.resolutionNotes?.trim() || null,
				completedAt,
			});

			if (!updated) {
				throw new ApiDomainError(404, {
					code: "DSR_NOT_FOUND",
					message: "Tiket DSR gagal diperbarui karena tidak ditemukan.",
				});
			}

			return {
				request: mapAdminDsrRecordToItemDto(updated, currentTime),
			};
		},

		async sweepDeferredOrderMasking(
			options = {},
		): Promise<MaskExpiredOrdersResponse> {
			const checkedAt = now();
			const dryRun = Boolean(options.dryRun);
			const candidates = await repository.listUnlinkedMaskCandidateOrders();

			const eligibleOrders = candidates.filter(
				(order) =>
					!isShippingAddressSnapshotMasked(order.shippingAddressSnapshot) &&
					evaluateOrderMaskingEligibility(order, checkedAt).eligible,
			);

			if (!dryRun) {
				for (const order of eligibleOrders) {
					const maskedEmail = isAnonymizedEmail(order.customerEmailSnapshot)
						? order.customerEmailSnapshot
						: buildAnonymizedOrderEmail(order.id);
					await repository.maskHistoricalOrder({
						orderId: order.id,
						maskedEmail,
						maskedAddressSnapshot: maskShippingAddressSnapshot(
							order.shippingAddressSnapshot,
						),
						updatedAt: checkedAt,
					});
				}
			}

			return {
				dryRun,
				checkedAt: checkedAt.toISOString(),
				scannedCount: candidates.length,
				maskedCount: eligibleOrders.length,
				maskedOrderNumbers: eligibleOrders.map((o) => o.orderNumber),
			};
		},
	};
}

export const anonymizationService = createAnonymizationService();

export async function anonymizeUserAccount(
	userId: string,
	options?: AnonymizeUserAccountOptions,
): Promise<AnonymizeAccountResponse> {
	return anonymizationService.anonymizeUserAccount(userId, options);
}
