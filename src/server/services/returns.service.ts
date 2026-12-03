import {
	and,
	asc,
	count,
	desc,
	eq,
	exists,
	ilike,
	inArray,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import { type Database, db } from "@/db";
import { productVariants, stockMovements } from "@/db/schema/catalog";
import { paymentRefunds, payments, shipments } from "@/db/schema/logistics";
import { orderItems, orders, returnRequests } from "@/db/schema/orders";
import { isStaffRole } from "@/lib/auth-access";
import { formatSafeErrorForLog } from "@/server/lib/log-sanitizer";
import { lockProductVariantsAscending } from "@/server/lib/order-stock-mutations";
import {
	buildPaginationMeta,
	escapeLikePattern,
} from "@/server/lib/query-utils";
import { evaluateRefundChannel } from "@/server/lib/refund-helpers";
import {
	assertRmaWindowEligibility,
	buildExchangeOutboundShipmentInput,
	defaultGenerateRmaNumber,
	isBlockingRmaStatus,
	mapReturnRecordToDto,
	mapVariantToReplacementOption,
} from "@/server/lib/returns-helpers";
import { ApiDomainError } from "@/server/middleware/error-handler";
import type { ServiceActor } from "@/server/types/common";
import type {
	CreateReturnRequestPersistenceInput,
	ExchangeOutboundShipmentCreateInput,
	ReturnsExchangeShipmentRecord,
	ReturnsOrderItemRecord,
	ReturnsOrderRecord,
	ReturnsOutboundShipmentRecord,
	ReturnsRecord,
	ReturnsRepository,
	ReturnsService,
	ReturnsServiceDeps,
	ReturnsVariantRecord,
} from "@/server/types/returns";
import { evaluateReturnWindow } from "@/shared/schemas/orders";
import {
	ADMIN_RETURNS_TAB_MAP,
	type AdminReturnsListResponse,
	type AdminReturnsQuery,
	type AdminReturnsTabCounts,
	type CreateRmaRequestInput,
	NON_REAPPLYABLE_RMA_STATUSES,
	type OrderReturnsContextResponse,
	type QcRmaInspectionInput,
	type ReplacementVariantOption,
	type ReviewRmaRequestInput,
	type RmaActionResponse,
	type RmaRequestDto,
	type RmaStatus,
	type ShipBackRmaInput,
	serializeReturnWindow,
} from "@/shared/schemas/returns";
import { computeAvailableStock } from "@/shared/utils/stock";
import { emailOrchestrator } from "./email/email-orchestrator";

export function createDrizzleReturnsRepository(
	database: Database,
): ReturnsRepository {
	return {
		async findOrderById(orderId: string): Promise<ReturnsOrderRecord | null> {
			const [row] = await database
				.select({
					id: orders.id,
					orderNumber: orders.orderNumber,
					userId: orders.userId,
					orderStatus: orders.orderStatus,
					shippingAddressSnapshot: orders.shippingAddressSnapshot,
				})
				.from(orders)
				.where(eq(orders.id, orderId))
				.limit(1);

			return row ?? null;
		},

		async findOrdersByIds(
			orderIds: readonly string[],
		): Promise<Array<{ id: string; orderNumber: string }>> {
			if (orderIds.length === 0) return [];
			return database
				.select({ id: orders.id, orderNumber: orders.orderNumber })
				.from(orders)
				.where(inArray(orders.id, [...orderIds]));
		},

		async findOutboundShipmentByOrderId(
			orderId: string,
		): Promise<ReturnsOutboundShipmentRecord | null> {
			const [row] = await database
				.select({
					id: shipments.id,
					orderId: shipments.orderId,
					originSubdistrictId: shipments.originSubdistrictId,
					destinationSubdistrictId: shipments.destinationSubdistrictId,
					courierCode: shipments.courierCode,
					courierService: shipments.courierService,
					etd: shipments.etd,
					deliveredAt: shipments.deliveredAt,
				})
				.from(shipments)
				.where(
					and(
						eq(shipments.orderId, orderId),
						eq(shipments.direction, "outbound"),
					),
				)
				.limit(1);

			return row ?? null;
		},

		async findOrderItemsByOrderId(
			orderId: string,
		): Promise<ReturnsOrderItemRecord[]> {
			return database
				.select({
					id: orderItems.id,
					orderId: orderItems.orderId,
					variantId: orderItems.variantId,
					skuSnapshot: orderItems.skuSnapshot,
					productNameSnapshot: orderItems.productNameSnapshot,
					colorSnapshot: orderItems.colorSnapshot,
					sizeSnapshot: orderItems.sizeSnapshot,
					unitPriceIdr: orderItems.unitPriceIdr,
					quantity: orderItems.quantity,
					subtotalIdr: orderItems.subtotalIdr,
				})
				.from(orderItems)
				.where(eq(orderItems.orderId, orderId));
		},

		async findOrderItemsByIds(
			orderItemIds: readonly string[],
		): Promise<ReturnsOrderItemRecord[]> {
			if (orderItemIds.length === 0) return [];
			return database
				.select({
					id: orderItems.id,
					orderId: orderItems.orderId,
					variantId: orderItems.variantId,
					skuSnapshot: orderItems.skuSnapshot,
					productNameSnapshot: orderItems.productNameSnapshot,
					colorSnapshot: orderItems.colorSnapshot,
					sizeSnapshot: orderItems.sizeSnapshot,
					unitPriceIdr: orderItems.unitPriceIdr,
					quantity: orderItems.quantity,
					subtotalIdr: orderItems.subtotalIdr,
				})
				.from(orderItems)
				.where(inArray(orderItems.id, [...orderItemIds]));
		},

		async findOrderItemById(
			orderItemId: string,
		): Promise<ReturnsOrderItemRecord | null> {
			const [row] = await database
				.select({
					id: orderItems.id,
					orderId: orderItems.orderId,
					variantId: orderItems.variantId,
					skuSnapshot: orderItems.skuSnapshot,
					productNameSnapshot: orderItems.productNameSnapshot,
					colorSnapshot: orderItems.colorSnapshot,
					sizeSnapshot: orderItems.sizeSnapshot,
					unitPriceIdr: orderItems.unitPriceIdr,
					quantity: orderItems.quantity,
					subtotalIdr: orderItems.subtotalIdr,
				})
				.from(orderItems)
				.where(eq(orderItems.id, orderItemId))
				.limit(1);

			return row ?? null;
		},

		async findVariantsByIds(
			variantIds: readonly string[],
		): Promise<ReturnsVariantRecord[]> {
			if (variantIds.length === 0) return [];
			return database
				.select({
					id: productVariants.id,
					productId: productVariants.productId,
					sku: productVariants.sku,
					colorName: productVariants.colorName,
					colorHex: productVariants.colorHex,
					sizeLabel: productVariants.sizeLabel,
					sizeSortOrder: productVariants.sizeSortOrder,
					priceIdr: productVariants.priceIdr,
					stockQuantity: productVariants.stockQuantity,
					reservedQuantity: productVariants.reservedQuantity,
					weightGrams: productVariants.weightGrams,
					lengthCm: productVariants.lengthCm,
					widthCm: productVariants.widthCm,
					heightCm: productVariants.heightCm,
					isActive: productVariants.isActive,
				})
				.from(productVariants)
				.where(inArray(productVariants.id, [...variantIds]));
		},

		async findSiblingVariantsByProductIds(
			productIds: readonly string[],
		): Promise<ReturnsVariantRecord[]> {
			if (productIds.length === 0) return [];
			return database
				.select({
					id: productVariants.id,
					productId: productVariants.productId,
					sku: productVariants.sku,
					colorName: productVariants.colorName,
					colorHex: productVariants.colorHex,
					sizeLabel: productVariants.sizeLabel,
					sizeSortOrder: productVariants.sizeSortOrder,
					priceIdr: productVariants.priceIdr,
					stockQuantity: productVariants.stockQuantity,
					reservedQuantity: productVariants.reservedQuantity,
					weightGrams: productVariants.weightGrams,
					lengthCm: productVariants.lengthCm,
					widthCm: productVariants.widthCm,
					heightCm: productVariants.heightCm,
					isActive: productVariants.isActive,
				})
				.from(productVariants)
				.where(
					and(
						inArray(productVariants.productId, [...productIds]),
						eq(productVariants.isActive, true),
					),
				);
		},

		async findReturnById(returnId: string): Promise<ReturnsRecord | null> {
			const [row] = await database
				.select()
				.from(returnRequests)
				.where(eq(returnRequests.id, returnId))
				.limit(1);
			return row ?? null;
		},

		async findReturnsByOrderId(orderId: string): Promise<ReturnsRecord[]> {
			return database
				.select()
				.from(returnRequests)
				.where(eq(returnRequests.orderId, orderId))
				.orderBy(desc(returnRequests.createdAt));
		},

		async findExchangeShipmentsByReturnIds(
			returnIds: readonly string[],
		): Promise<ReturnsExchangeShipmentRecord[]> {
			if (returnIds.length === 0) return [];
			return database
				.select({
					id: shipments.id,
					returnRequestId: shipments.returnRequestId,
					direction: shipments.direction,
					shipmentStatus: shipments.shipmentStatus,
					courierCode: shipments.courierCode,
					courierService: shipments.courierService,
					awbNumber: shipments.awbNumber,
					shippedAt: shipments.shippedAt,
					deliveredAt: shipments.deliveredAt,
				})
				.from(shipments)
				.where(
					and(
						inArray(shipments.returnRequestId, [...returnIds]),
						eq(shipments.direction, "exchange_outbound"),
					),
				);
		},

		async findRefundsByReturnIds(returnIds: readonly string[]) {
			if (returnIds.length === 0) return [];
			return database
				.select()
				.from(paymentRefunds)
				.where(inArray(paymentRefunds.returnRequestId, [...returnIds]))
				.orderBy(desc(paymentRefunds.createdAt));
		},

		async findSettledPaymentByOrderId(orderId: string) {
			const [row] = await database
				.select({
					id: payments.id,
					orderId: payments.orderId,
					midtransOrderId: payments.midtransOrderId,
					midtransTransactionId: payments.midtransTransactionId,
					paymentType: payments.paymentType,
					acquiringBank: payments.acquiringBank,
					grossAmountIdr: payments.grossAmountIdr,
					midtransStatus: payments.midtransStatus,
					settledAt: payments.settledAt,
					createdAt: payments.createdAt,
				})
				.from(payments)
				.where(
					and(
						eq(payments.orderId, orderId),
						inArray(payments.midtransStatus, [
							"settlement",
							"capture",
							"partial_refund",
							"refund",
						]),
					),
				)
				.orderBy(desc(payments.settledAt), desc(payments.createdAt))
				.limit(1);

			return row ?? null;
		},

		async findOrderEmailContext(orderId: string) {
			const [orderRow] = await database
				.select({
					orderNumber: orders.orderNumber,
					customerEmailSnapshot: orders.customerEmailSnapshot,
					shippingAddressSnapshot: orders.shippingAddressSnapshot,
				})
				.from(orders)
				.where(eq(orders.id, orderId))
				.limit(1);

			if (!orderRow?.customerEmailSnapshot) {
				return null;
			}

			return {
				orderNumber: orderRow.orderNumber,
				customerEmail: orderRow.customerEmailSnapshot,
				customerName:
					orderRow.shippingAddressSnapshot.recipientName || "Pelanggan Noctura",
			};
		},

		async listAdminReturns(query: AdminReturnsQuery): Promise<{
			rows: ReturnsRecord[];
			total: number;
			countsByStatus?: Array<{ status: RmaStatus; total: number }>;
		}> {
			const conditions: SQL[] = [];
			if (query.tab && query.tab !== "all") {
				const mappedStatuses = ADMIN_RETURNS_TAB_MAP[query.tab];
				conditions.push(inArray(returnRequests.status, [...mappedStatuses]));
			} else if (query.status) {
				conditions.push(eq(returnRequests.status, query.status));
			}
			if (query.requestType) {
				conditions.push(eq(returnRequests.requestType, query.requestType));
			}
			if (query.search) {
				const pattern = `%${escapeLikePattern(query.search)}%`;
				const searchPredicate = or(
					ilike(returnRequests.rmaNumber, pattern),
					exists(
						database
							.select({ id: orders.id })
							.from(orders)
							.where(
								and(
									eq(orders.id, returnRequests.orderId),
									ilike(orders.orderNumber, pattern),
								),
							),
					),
					exists(
						database
							.select({ id: orderItems.id })
							.from(orderItems)
							.where(
								and(
									eq(orderItems.id, returnRequests.orderItemId),
									or(
										ilike(orderItems.skuSnapshot, pattern),
										ilike(orderItems.productNameSnapshot, pattern),
									),
								),
							),
					),
				);
				if (searchPredicate) {
					conditions.push(searchPredicate);
				}
			}

			const whereClause =
				conditions.length > 0 ? and(...conditions) : undefined;
			const offset = (query.page - 1) * query.limit;
			const orderByCols =
				query.sort === "created_asc"
					? [asc(returnRequests.createdAt), asc(returnRequests.id)]
					: query.sort === "updated_desc"
						? [desc(returnRequests.updatedAt), desc(returnRequests.id)]
						: [desc(returnRequests.createdAt), desc(returnRequests.id)];

			const [countRows, rows, groupedCounts] = await Promise.all([
				database
					.select({ total: count() })
					.from(returnRequests)
					.where(whereClause),
				database
					.select()
					.from(returnRequests)
					.where(whereClause)
					.orderBy(...orderByCols)
					.limit(query.limit)
					.offset(offset),
				database
					.select({
						status: returnRequests.status,
						total: count(),
					})
					.from(returnRequests)
					.groupBy(returnRequests.status),
			]);

			return {
				rows,
				total: Number(countRows[0]?.total ?? 0),
				countsByStatus: groupedCounts.map((row) => ({
					status: row.status,
					total: Number(row.total) || 0,
				})),
			};
		},

		async createReturnRequest(
			input: CreateReturnRequestPersistenceInput,
		): Promise<ReturnsRecord> {
			return database.transaction(async (tx) => {
				const [lockedItem] = await tx
					.select({ id: orderItems.id })
					.from(orderItems)
					.where(eq(orderItems.id, input.orderItemId))
					.for("update");

				if (!lockedItem) {
					throw new ApiDomainError(404, {
						code: "ORDER_ITEM_NOT_FOUND",
						message: "Item pesanan tidak ditemukan.",
					});
				}

				const [existingRma] = await tx
					.select({
						id: returnRequests.id,
						rmaNumber: returnRequests.rmaNumber,
					})
					.from(returnRequests)
					.where(
						and(
							eq(returnRequests.orderItemId, input.orderItemId),
							inArray(returnRequests.status, [...NON_REAPPLYABLE_RMA_STATUSES]),
						),
					)
					.limit(1);

				if (existingRma) {
					throw new ApiDomainError(409, {
						code: "DUPLICATE_ACTIVE_RMA",
						message: `Item ini sudah memiliki pengajuan retur aktif/tercatat (${existingRma.rmaNumber}).`,
					});
				}

				const [created] = await tx
					.insert(returnRequests)
					.values({
						rmaNumber: input.rmaNumber,
						orderId: input.orderId,
						orderItemId: input.orderItemId,
						userId: input.userId,
						requestType: input.requestType,
						reasonCode: input.reasonCode,
						reasonDetail: input.reasonDetail,
						replacementVariantId: input.replacementVariantId,
						evidenceUrls: input.evidenceUrls,
						status: "requested",
						refundAmountIdr: input.refundAmountIdr,
						createdAt: input.now,
						updatedAt: input.now,
					})
					.returning();

				return created;
			});
		},

		async updateShipBack(params: {
			returnId: string;
			returnCourier: string;
			returnAwb: string;
			now: Date;
		}): Promise<ReturnsRecord> {
			return database.transaction(async (tx) => {
				const [locked] = await tx
					.select()
					.from(returnRequests)
					.where(eq(returnRequests.id, params.returnId))
					.for("update");

				if (!locked) {
					throw new ApiDomainError(404, {
						code: "RMA_NOT_FOUND",
						message: "Tiket retur tidak ditemukan.",
					});
				}

				if (locked.status !== "approved") {
					throw new ApiDomainError(409, {
						code: "INVALID_RMA_STATUS",
						message: `Nomor resi pengiriman balik hanya dapat diisi setelah pengajuan disetujui CS (status saat ini: ${locked.status}).`,
					});
				}

				const [updated] = await tx
					.update(returnRequests)
					.set({
						returnCourier: params.returnCourier,
						returnAwb: params.returnAwb,
						status: "item_shipped_back",
						updatedAt: params.now,
					})
					.where(eq(returnRequests.id, params.returnId))
					.returning();

				return updated;
			});
		},

		async switchExchangeToRefund(params: {
			returnId: string;
			refundAmountIdr: number;
			now: Date;
		}): Promise<ReturnsRecord> {
			return database.transaction(async (tx) => {
				const [locked] = await tx
					.select()
					.from(returnRequests)
					.where(eq(returnRequests.id, params.returnId))
					.for("update");

				if (!locked) {
					throw new ApiDomainError(404, {
						code: "RMA_NOT_FOUND",
						message: "Tiket retur tidak ditemukan.",
					});
				}

				if (locked.status !== "requested") {
					throw new ApiDomainError(409, {
						code: "INVALID_RMA_STATUS",
						message: `Peralihan ke jalur refund hanya dapat dilakukan saat pengajuan masih menunggu review CS (status saat ini: ${locked.status}).`,
					});
				}

				if (locked.requestType !== "size_exchange") {
					throw new ApiDomainError(409, {
						code: "ALREADY_REFUND_REQUEST",
						message: "Pengajuan RMA ini sudah berjenis refund.",
					});
				}

				const [updated] = await tx
					.update(returnRequests)
					.set({
						requestType: "refund",
						replacementVariantId: null,
						refundAmountIdr: params.refundAmountIdr,
						updatedAt: params.now,
					})
					.where(eq(returnRequests.id, params.returnId))
					.returning();

				return updated;
			});
		},

		async approveReturnWithSoftReserve(params: {
			returnId: string;
			reviewerId: string;
			notes: string | null;
			now: Date;
		}): Promise<ReturnsRecord> {
			return database.transaction(async (tx) => {
				const [lockedRma] = await tx
					.select()
					.from(returnRequests)
					.where(eq(returnRequests.id, params.returnId))
					.for("update");

				if (!lockedRma) {
					throw new ApiDomainError(404, {
						code: "RMA_NOT_FOUND",
						message: "Tiket retur tidak ditemukan.",
					});
				}

				if (lockedRma.status !== "requested") {
					throw new ApiDomainError(409, {
						code: "INVALID_RMA_STATUS",
						message: `Tiket retur tidak dapat disetujui karena berstatus '${lockedRma.status}'.`,
					});
				}

				if (lockedRma.requestType === "size_exchange") {
					if (!lockedRma.replacementVariantId) {
						throw new ApiDomainError(400, {
							code: "MISSING_REPLACEMENT_VARIANT",
							message:
								"Varian pengganti tidak tercatat pada tiket tukar ukuran.",
						});
					}

					const [replacementVariant] = await tx
						.select()
						.from(productVariants)
						.where(eq(productVariants.id, lockedRma.replacementVariantId))
						.for("update");

					if (!replacementVariant?.isActive) {
						throw new ApiDomainError(409, {
							code: "REPLACEMENT_OUT_OF_STOCK",
							message:
								"Varian ukuran pengganti sudah tidak aktif. Tawarkan pembeli untuk beralih ke jalur refund.",
							details: {
								offerRefundSwitch: true,
								replacementVariantId: lockedRma.replacementVariantId,
							},
						});
					}

					const available = computeAvailableStock(
						replacementVariant.stockQuantity,
						replacementVariant.reservedQuantity,
					);
					if (available < 1) {
						throw new ApiDomainError(409, {
							code: "REPLACEMENT_OUT_OF_STOCK",
							message: `Stok varian pengganti ${replacementVariant.sku} kosong. Tawarkan pembeli untuk beralih ke jalur refund.`,
							details: {
								offerRefundSwitch: true,
								replacementVariantId: replacementVariant.id,
								sku: replacementVariant.sku,
								availableQuantity: available,
							},
						});
					}

					await tx
						.update(productVariants)
						.set({
							reservedQuantity: sql`${productVariants.reservedQuantity} + 1`,
							updatedAt: params.now,
						})
						.where(eq(productVariants.id, replacementVariant.id));

					await tx.insert(stockMovements).values({
						variantId: replacementVariant.id,
						movementType: "reserve",
						quantityDelta: -1,
						referenceType: "return",
						referenceId: lockedRma.id,
						actorId: params.reviewerId,
						notes: `RMA soft-reserve (${lockedRma.rmaNumber})`,
						createdAt: params.now,
					});
				}

				const [updatedRma] = await tx
					.update(returnRequests)
					.set({
						status: "approved",
						reviewedBy: params.reviewerId,
						qcNotes: params.notes ?? lockedRma.qcNotes,
						updatedAt: params.now,
					})
					.where(eq(returnRequests.id, lockedRma.id))
					.returning();

				return updatedRma;
			});
		},

		async rejectReturnRequest(params: {
			returnId: string;
			reviewerId: string;
			notes: string;
			now: Date;
		}): Promise<ReturnsRecord> {
			return database.transaction(async (tx) => {
				const [lockedRma] = await tx
					.select()
					.from(returnRequests)
					.where(eq(returnRequests.id, params.returnId))
					.for("update");

				if (!lockedRma) {
					throw new ApiDomainError(404, {
						code: "RMA_NOT_FOUND",
						message: "Tiket retur tidak ditemukan.",
					});
				}

				if (lockedRma.status !== "requested") {
					throw new ApiDomainError(409, {
						code: "INVALID_RMA_STATUS",
						message: `Tiket retur hanya dapat ditolak saat berstatus 'requested' (status saat ini: ${lockedRma.status}).`,
					});
				}

				const [updatedRma] = await tx
					.update(returnRequests)
					.set({
						status: "rejected",
						reviewedBy: params.reviewerId,
						qcNotes: params.notes,
						updatedAt: params.now,
					})
					.where(eq(returnRequests.id, lockedRma.id))
					.returning();

				return updatedRma;
			});
		},

		async completeQcInspection(params: {
			returnId: string;
			reviewerId: string;
			qcResult: "qc_passed" | "qc_failed";
			qcNotes: string | null;
			qcEvidenceUrls?: string[];
			restockReturnedItem: boolean;
			exchangeShipmentInput?: ExchangeOutboundShipmentCreateInput;
			now: Date;
		}): Promise<{
			returnRecord: ReturnsRecord;
			exchangeShipment: ReturnsExchangeShipmentRecord | null;
		}> {
			return database.transaction(async (tx) => {
				const [lockedRma] = await tx
					.select()
					.from(returnRequests)
					.where(eq(returnRequests.id, params.returnId))
					.for("update");

				if (!lockedRma) {
					throw new ApiDomainError(404, {
						code: "RMA_NOT_FOUND",
						message: "Tiket retur tidak ditemukan.",
					});
				}

				if (lockedRma.status !== "item_shipped_back") {
					throw new ApiDomainError(409, {
						code: "INVALID_RMA_STATUS",
						message: `Inspeksi QC hanya dapat diproses ketika barang sudah dikirim balik oleh pembeli (status saat ini: ${lockedRma.status}).`,
					});
				}

				const [orderItem] = await tx
					.select()
					.from(orderItems)
					.where(eq(orderItems.id, lockedRma.orderItemId))
					.limit(1);

				if (!orderItem) {
					throw new ApiDomainError(404, {
						code: "ORDER_ITEM_NOT_FOUND",
						message: "Item pesanan terkait RMA tidak ditemukan.",
					});
				}

				const variantsToLock = [orderItem.variantId];
				if (lockedRma.replacementVariantId) {
					variantsToLock.push(lockedRma.replacementVariantId);
				}
				await lockProductVariantsAscending(tx, variantsToLock);

				if (params.qcResult === "qc_failed") {
					if (
						lockedRma.requestType === "size_exchange" &&
						lockedRma.replacementVariantId
					) {
						await tx
							.update(productVariants)
							.set({
								reservedQuantity: sql`GREATEST(0, ${productVariants.reservedQuantity} - 1)`,
								updatedAt: params.now,
							})
							.where(eq(productVariants.id, lockedRma.replacementVariantId));

						await tx.insert(stockMovements).values({
							variantId: lockedRma.replacementVariantId,
							movementType: "release",
							quantityDelta: 1,
							referenceType: "return",
							referenceId: lockedRma.id,
							actorId: params.reviewerId,
							notes: `RMA soft-reserve released on QC fail (${lockedRma.rmaNumber})`,
							createdAt: params.now,
						});
					}

					const [updatedRma] = await tx
						.update(returnRequests)
						.set({
							status: "qc_failed",
							qcNotes: params.qcNotes,
							qcEvidenceUrls: params.qcEvidenceUrls ?? [],
							reviewedBy: params.reviewerId,
							updatedAt: params.now,
						})
						.where(eq(returnRequests.id, lockedRma.id))
						.returning();

					return { returnRecord: updatedRma, exchangeShipment: null };
				}

				// qc_passed branch
				if (params.restockReturnedItem) {
					await tx
						.update(productVariants)
						.set({
							stockQuantity: sql`${productVariants.stockQuantity} + 1`,
							updatedAt: params.now,
						})
						.where(eq(productVariants.id, orderItem.variantId));

					await tx.insert(stockMovements).values({
						variantId: orderItem.variantId,
						movementType: "return_restock",
						quantityDelta: 1,
						referenceType: "return",
						referenceId: lockedRma.id,
						actorId: params.reviewerId,
						notes: `RMA return restock (${lockedRma.rmaNumber})`,
						createdAt: params.now,
					});
				}

				if (lockedRma.requestType === "refund") {
					const [updatedRma] = await tx
						.update(returnRequests)
						.set({
							status: "qc_passed",
							qcNotes: params.qcNotes ?? lockedRma.qcNotes,
							qcEvidenceUrls: params.qcEvidenceUrls ?? [],
							reviewedBy: params.reviewerId,
							updatedAt: params.now,
						})
						.where(eq(returnRequests.id, lockedRma.id))
						.returning();

					return { returnRecord: updatedRma, exchangeShipment: null };
				}

				// qc_passed on size_exchange: commit replacement soft-reserve & create exchange_outbound shipment
				if (!lockedRma.replacementVariantId || !params.exchangeShipmentInput) {
					throw new ApiDomainError(400, {
						code: "MISSING_EXCHANGE_SHIPMENT_DATA",
						message:
							"Data varian pengganti dan pengiriman pengganti diperlukan untuk menyelesaikan tukar ukuran.",
					});
				}

				await tx
					.update(productVariants)
					.set({
						stockQuantity: sql`${productVariants.stockQuantity} - 1`,
						reservedQuantity: sql`${productVariants.reservedQuantity} - 1`,
						updatedAt: params.now,
					})
					.where(eq(productVariants.id, lockedRma.replacementVariantId));

				await tx.insert(stockMovements).values({
					variantId: lockedRma.replacementVariantId,
					movementType: "commit",
					quantityDelta: -1,
					referenceType: "return",
					referenceId: lockedRma.id,
					actorId: params.reviewerId,
					notes: `RMA size exchange committed (${lockedRma.rmaNumber})`,
					createdAt: params.now,
				});

				const shipInput = params.exchangeShipmentInput;
				const hasAwb = Boolean(shipInput.awbNumber);
				const [createdShipment] = await tx
					.insert(shipments)
					.values({
						orderId: lockedRma.orderId,
						returnRequestId: lockedRma.id,
						direction: "exchange_outbound",
						originSubdistrictId: shipInput.originSubdistrictId,
						destinationSubdistrictId: shipInput.destinationSubdistrictId,
						courierCode: shipInput.courierCode,
						courierService: shipInput.courierService,
						etd: shipInput.etd,
						actualWeightGrams: shipInput.actualWeightGrams,
						volumetricWeightGrams: shipInput.volumetricWeightGrams,
						chargeableWeightGrams: shipInput.chargeableWeightGrams,
						shippingCostIdr: 0,
						awbNumber: shipInput.awbNumber,
						shipmentStatus: hasAwb ? "in_transit" : "preparing",
						shippedAt: hasAwb ? params.now : null,
						createdAt: params.now,
						updatedAt: params.now,
					})
					.returning({
						id: shipments.id,
						returnRequestId: shipments.returnRequestId,
						direction: shipments.direction,
						shipmentStatus: shipments.shipmentStatus,
						courierCode: shipments.courierCode,
						courierService: shipments.courierService,
						awbNumber: shipments.awbNumber,
						shippedAt: shipments.shippedAt,
						deliveredAt: shipments.deliveredAt,
					});

				const [updatedRma] = await tx
					.update(returnRequests)
					.set({
						status: "exchange_shipped",
						qcNotes: params.qcNotes ?? lockedRma.qcNotes,
						qcEvidenceUrls: params.qcEvidenceUrls ?? [],
						reviewedBy: params.reviewerId,
						updatedAt: params.now,
					})
					.where(eq(returnRequests.id, lockedRma.id))
					.returning();

				return {
					returnRecord: updatedRma,
					exchangeShipment: createdShipment,
				};
			});
		},
	};
}

function mapReturnStatusesToTabCounts(
	countsByStatus: ReadonlyArray<{ status: RmaStatus; total: number }>,
): AdminReturnsTabCounts {
	const counts: AdminReturnsTabCounts = {
		all: 0,
		requested: 0,
		approved: 0,
		item_shipped_back: 0,
		qc_passed: 0,
		qc_failed: 0,
		completed: 0,
	};

	for (const row of countsByStatus) {
		const rowTotal = Number(row.total) || 0;
		counts.all += rowTotal;
		for (const [tab, statuses] of Object.entries(
			ADMIN_RETURNS_TAB_MAP,
		) as Array<
			[Exclude<keyof AdminReturnsTabCounts, "all">, readonly RmaStatus[]]
		>) {
			if (statuses.includes(row.status)) {
				counts[tab] += rowTotal;
			}
		}
	}

	return counts;
}

export function createReturnsService(
	deps: ReturnsServiceDeps = {},
): ReturnsService {
	const repository = deps.repository ?? createDrizzleReturnsRepository(db);
	const emailDispatcher = deps.emailOrchestrator ?? emailOrchestrator;
	const now = deps.now ?? (() => new Date());
	const generateRmaNumber = deps.generateRmaNumber ?? defaultGenerateRmaNumber;

	function dispatchRmaStatusEmail(hydrated: RmaRequestDto): void {
		if (
			hydrated.status !== "approved" &&
			hydrated.status !== "rejected" &&
			hydrated.status !== "qc_passed" &&
			hydrated.status !== "qc_failed" &&
			hydrated.status !== "exchange_shipped" &&
			hydrated.status !== "refunded"
		) {
			return;
		}

		const notifyStatus = hydrated.status;
		void (async () => {
			let emailContext = repository.findOrderEmailContext
				? await repository.findOrderEmailContext(hydrated.orderId)
				: null;

			if (!emailContext && !deps.repository) {
				const [orderRow] = await db
					.select({
						orderNumber: orders.orderNumber,
						customerEmailSnapshot: orders.customerEmailSnapshot,
						shippingAddressSnapshot: orders.shippingAddressSnapshot,
					})
					.from(orders)
					.where(eq(orders.id, hydrated.orderId))
					.limit(1);

				if (orderRow?.customerEmailSnapshot) {
					emailContext = {
						orderNumber: orderRow.orderNumber,
						customerEmail: orderRow.customerEmailSnapshot,
						customerName:
							orderRow.shippingAddressSnapshot.recipientName ||
							"Pelanggan Noctura",
					};
				}
			}

			if (!emailContext?.customerEmail) {
				return;
			}

			await emailDispatcher.onRmaStatusChanged({
				rmaNumber: hydrated.rmaNumber,
				orderId: hydrated.orderId,
				orderNumber: emailContext.orderNumber,
				customerEmail: emailContext.customerEmail,
				customerName: emailContext.customerName,
				requestType: hydrated.requestType,
				status: notifyStatus,
				originalItemLabel: hydrated.orderItem
					? `${hydrated.orderItem.productNameSnapshot} — ${hydrated.orderItem.colorSnapshot} · ${hydrated.orderItem.sizeSnapshot}`
					: "Produk Noctura",
				replacementItemLabel: hydrated.replacementVariant
					? `${hydrated.replacementVariant.colorName} · ${hydrated.replacementVariant.sizeLabel}`
					: undefined,
				warehouseReturnAddress:
					notifyStatus === "approved"
						? "Noctura Atelier Warehouse (RMA Dept) — Indonesia"
						: undefined,
				returnDeadlineDays: notifyStatus === "approved" ? 5 : undefined,
				exchangeAwbNumber: hydrated.exchangeShipment?.awbNumber ?? undefined,
				exchangeCourierLabel: hydrated.exchangeShipment
					? `${hydrated.exchangeShipment.courierCode.toUpperCase()} — ${hydrated.exchangeShipment.courierService}`
					: undefined,
				refundAmountIdr: hydrated.refundAmountIdr ?? undefined,
				decisionNotes: hydrated.qcNotes ?? undefined,
			});
		})().catch((err) => {
			console.warn(
				"[ReturnsService] Gagal mengirim email pembaruan RMA:",
				formatSafeErrorForLog(err),
			);
		});
	}

	async function loadAuthorizedOrder(
		orderId: string,
		actor: ServiceActor,
		allowStaff: boolean,
	): Promise<ReturnsOrderRecord> {
		const order = await repository.findOrderById(orderId);
		if (!order) {
			throw new ApiDomainError(404, {
				code: "ORDER_NOT_FOUND",
				message: "Pesanan tidak ditemukan.",
			});
		}

		const isOwner = order.userId !== null && order.userId === actor.id;
		const staffAuthorized = allowStaff && isStaffRole(actor.role);
		if (!isOwner && !staffAuthorized) {
			throw new ApiDomainError(403, {
				code: "FORBIDDEN",
				message: "Anda tidak memiliki izin mengakses data retur pesanan ini.",
			});
		}

		return order;
	}

	async function hydrateReturnRecords(
		records: readonly ReturnsRecord[],
	): Promise<RmaRequestDto[]> {
		if (records.length === 0) return [];

		const orderIds = Array.from(new Set(records.map((r) => r.orderId)));
		const orderItemIds = Array.from(new Set(records.map((r) => r.orderItemId)));
		const replacementVariantIds = Array.from(
			new Set(
				records
					.map((r) => r.replacementVariantId)
					.filter((id): id is string => Boolean(id)),
			),
		);
		const returnIds = records.map((r) => r.id);

		const [orderRows, itemRows, variantRows, shipmentRows, refundRows] =
			await Promise.all([
				repository.findOrdersByIds(orderIds),
				repository.findOrderItemsByIds(orderItemIds),
				repository.findVariantsByIds(replacementVariantIds),
				repository.findExchangeShipmentsByReturnIds(returnIds),
				repository.findRefundsByReturnIds
					? repository.findRefundsByReturnIds(returnIds)
					: Promise.resolve([]),
			]);

		const orderById = new Map(orderRows.map((o) => [o.id, o]));
		const itemById = new Map(itemRows.map((i) => [i.id, i]));
		const variantById = new Map(variantRows.map((v) => [v.id, v]));
		const shipmentByReturnId = new Map(
			shipmentRows
				.filter(
					(
						s,
					): s is ReturnsExchangeShipmentRecord & { returnRequestId: string } =>
						Boolean(s.returnRequestId),
				)
				.map((s) => [s.returnRequestId, s]),
		);
		const refundByReturnId = new Map<string, (typeof refundRows)[number]>();
		for (const refund of refundRows) {
			if (
				refund.returnRequestId &&
				!refundByReturnId.has(refund.returnRequestId)
			) {
				refundByReturnId.set(refund.returnRequestId, refund);
			}
		}

		return records.map((record) =>
			mapReturnRecordToDto(record, {
				orderNumber: orderById.get(record.orderId)?.orderNumber ?? null,
				orderItem: itemById.get(record.orderItemId) ?? null,
				replacementVariant: record.replacementVariantId
					? (variantById.get(record.replacementVariantId) ?? null)
					: null,
				exchangeShipment: shipmentByReturnId.get(record.id) ?? null,
				refund: refundByReturnId.get(record.id) ?? null,
			}),
		);
	}

	async function hydrateSingleReturn(
		record: ReturnsRecord,
	): Promise<RmaRequestDto> {
		const [dto] = await hydrateReturnRecords([record]);
		if (!dto) {
			throw new ApiDomainError(500, {
				code: "RMA_HYDRATION_FAILED",
				message: "Gagal memuat detail tiket retur.",
			});
		}
		return dto;
	}

	return {
		async getOrderReturnsContext(
			orderId: string,
			actor: ServiceActor,
		): Promise<OrderReturnsContextResponse> {
			const order = await loadAuthorizedOrder(orderId, actor, true);
			const [outboundShipment, items, existingReturns, settledPayment] =
				await Promise.all([
					repository.findOutboundShipmentByOrderId(order.id),
					repository.findOrderItemsByOrderId(order.id),
					repository.findReturnsByOrderId(order.id),
					repository.findSettledPaymentByOrderId
						? repository.findSettledPaymentByOrderId(order.id)
						: Promise.resolve(null),
				]);

			const referenceTime = now();
			const windowEval = evaluateReturnWindow(
				order.orderStatus,
				outboundShipment?.deliveredAt,
				referenceTime,
			);

			const itemVariants = await repository.findVariantsByIds(
				items.map((item) => item.variantId),
			);
			const productIdByVariantId = new Map(
				itemVariants.map((v) => [v.id, v.productId]),
			);
			const productIds = Array.from(
				new Set(itemVariants.map((v) => v.productId)),
			);
			const siblingVariants =
				await repository.findSiblingVariantsByProductIds(productIds);

			const variantsByProductId = new Map<string, ReturnsVariantRecord[]>();
			for (const variant of siblingVariants) {
				const bucket = variantsByProductId.get(variant.productId) ?? [];
				bucket.push(variant);
				variantsByProductId.set(variant.productId, bucket);
			}

			const replacementOptionsByOrderItemId: Record<
				string,
				ReplacementVariantOption[]
			> = {};
			for (const item of items) {
				const productId = productIdByVariantId.get(item.variantId);
				const siblings = productId
					? (variantsByProductId.get(productId) ?? [])
					: [];
				replacementOptionsByOrderItemId[item.id] = siblings
					.filter((variant) => variant.id !== item.variantId)
					.sort((a, b) => a.sizeSortOrder - b.sizeSortOrder)
					.map(mapVariantToReplacementOption);
			}

			const blockedItemIds = new Set(
				existingReturns
					.filter((rma) => isBlockingRmaStatus(rma.status))
					.map((rma) => rma.orderItemId),
			);

			const eligibleOrderItemIds = windowEval.eligible
				? items
						.filter((item) => !blockedItemIds.has(item.id))
						.map((item) => item.id)
				: [];

			const hydratedReturns = await hydrateReturnRecords(existingReturns);

			return {
				orderId: order.id,
				orderNumber: order.orderNumber,
				orderStatus: order.orderStatus,
				returnWindow: serializeReturnWindow(windowEval),
				returns: hydratedReturns,
				replacementOptionsByOrderItemId,
				eligibleOrderItemIds,
				refundChannelEvaluation: settledPayment
					? evaluateRefundChannel(settledPayment, referenceTime)
					: null,
			};
		},

		async submitReturnRequest(
			orderId: string,
			input: CreateRmaRequestInput,
			actor: ServiceActor,
		): Promise<RmaActionResponse> {
			const order = await loadAuthorizedOrder(orderId, actor, false);
			const referenceTime = now();
			const [outboundShipment, orderItemsList, existingReturns] =
				await Promise.all([
					repository.findOutboundShipmentByOrderId(order.id),
					repository.findOrderItemsByOrderId(order.id),
					repository.findReturnsByOrderId(order.id),
				]);

			assertRmaWindowEligibility(order, outboundShipment, referenceTime);

			const targetItem = orderItemsList.find(
				(item) => item.id === input.orderItemId,
			);
			if (!targetItem) {
				throw new ApiDomainError(404, {
					code: "ORDER_ITEM_NOT_FOUND",
					message: "Item pesanan tidak ditemukan pada pesanan ini.",
				});
			}

			const existingBlockingRma = existingReturns.find(
				(rma) =>
					rma.orderItemId === targetItem.id && isBlockingRmaStatus(rma.status),
			);
			if (existingBlockingRma) {
				throw new ApiDomainError(409, {
					code: "DUPLICATE_ACTIVE_RMA",
					message: `Item ${targetItem.productNameSnapshot} (${targetItem.sizeSnapshot}) sudah memiliki pengajuan retur aktif (${existingBlockingRma.rmaNumber}).`,
				});
			}

			let validatedReplacementVariantId: string | null = null;
			if (input.requestType === "size_exchange") {
				if (!input.replacementVariantId) {
					throw new ApiDomainError(400, {
						code: "MISSING_REPLACEMENT_VARIANT",
						message: "Pilih varian ukuran pengganti untuk tukar ukuran.",
					});
				}
				if (input.replacementVariantId === targetItem.variantId) {
					throw new ApiDomainError(400, {
						code: "SAME_VARIANT_SELECTED",
						message:
							"Varian pengganti harus berbeda dari ukuran/varian yang sudah dibeli.",
					});
				}

				const variants = await repository.findVariantsByIds([
					targetItem.variantId,
					input.replacementVariantId,
				]);
				const originalVariant = variants.find(
					(v) => v.id === targetItem.variantId,
				);
				const replacementVariant = variants.find(
					(v) => v.id === input.replacementVariantId,
				);

				if (!replacementVariant?.isActive) {
					throw new ApiDomainError(404, {
						code: "REPLACEMENT_VARIANT_NOT_FOUND",
						message:
							"Varian ukuran pengganti tidak ditemukan atau tidak aktif.",
					});
				}

				if (
					originalVariant &&
					replacementVariant.productId !== originalVariant.productId
				) {
					throw new ApiDomainError(400, {
						code: "PRODUCT_MISMATCH",
						message:
							"Tukar ukuran hanya berlaku untuk varian dari produk yang sama.",
					});
				}

				const available = computeAvailableStock(
					replacementVariant.stockQuantity,
					replacementVariant.reservedQuantity,
				);
				if (available < 1) {
					throw new ApiDomainError(409, {
						code: "REPLACEMENT_OUT_OF_STOCK",
						message: `Stok ukuran pengganti ${replacementVariant.sizeLabel} (${replacementVariant.colorName}) sedang kosong. Anda dapat memilih jalur refund.`,
						details: {
							offerRefundSwitch: true,
							replacementVariantId: replacementVariant.id,
						},
					});
				}

				validatedReplacementVariantId = replacementVariant.id;
			}

			const created = await repository.createReturnRequest({
				rmaNumber: generateRmaNumber(referenceTime),
				orderId: order.id,
				orderItemId: targetItem.id,
				userId: actor.id,
				requestType: input.requestType,
				reasonCode: input.reasonCode,
				reasonDetail: input.reasonDetail?.trim() || null,
				replacementVariantId: validatedReplacementVariantId,
				evidenceUrls: input.evidenceUrls,
				refundAmountIdr:
					input.requestType === "refund" ? targetItem.subtotalIdr : null,
				now: referenceTime,
			});

			return {
				returnRequest: await hydrateSingleReturn(created),
			};
		},

		async submitShipBack(
			returnId: string,
			input: ShipBackRmaInput,
			actor: ServiceActor,
		): Promise<RmaActionResponse> {
			const existing = await repository.findReturnById(returnId);
			if (!existing) {
				throw new ApiDomainError(404, {
					code: "RMA_NOT_FOUND",
					message: "Tiket retur tidak ditemukan.",
				});
			}

			if (existing.userId !== actor.id) {
				throw new ApiDomainError(403, {
					code: "FORBIDDEN",
					message: "Anda tidak memiliki izin memperbarui tiket retur ini.",
				});
			}

			const updated = await repository.updateShipBack({
				returnId,
				returnCourier: input.returnCourier,
				returnAwb: input.returnAwb,
				now: now(),
			});

			return {
				returnRequest: await hydrateSingleReturn(updated),
			};
		},

		async switchExchangeToRefund(
			returnId: string,
			actor: ServiceActor,
		): Promise<RmaActionResponse> {
			const existing = await repository.findReturnById(returnId);
			if (!existing) {
				throw new ApiDomainError(404, {
					code: "RMA_NOT_FOUND",
					message: "Tiket retur tidak ditemukan.",
				});
			}

			if (existing.userId !== actor.id) {
				throw new ApiDomainError(403, {
					code: "FORBIDDEN",
					message: "Anda tidak memiliki izin mengubah tiket retur ini.",
				});
			}

			const orderItem = await repository.findOrderItemById(
				existing.orderItemId,
			);
			if (!orderItem) {
				throw new ApiDomainError(404, {
					code: "ORDER_ITEM_NOT_FOUND",
					message: "Item pesanan terkait RMA tidak ditemukan.",
				});
			}

			const updated = await repository.switchExchangeToRefund({
				returnId,
				refundAmountIdr: orderItem.subtotalIdr,
				now: now(),
			});

			return {
				returnRequest: await hydrateSingleReturn(updated),
			};
		},

		async listAdminReturns(
			query: AdminReturnsQuery,
		): Promise<AdminReturnsListResponse> {
			const { rows, total, countsByStatus } =
				await repository.listAdminReturns(query);
			const items = await hydrateReturnRecords(rows);
			const tabCounts = mapReturnStatusesToTabCounts(
				countsByStatus ??
					rows.map((row) => ({
						status: row.status,
						total: 1,
					})),
			);
			return {
				items,
				pagination: buildPaginationMeta(query.page, query.limit, total),
				tabCounts,
			};
		},

		async getAdminReturnById(returnId: string): Promise<RmaRequestDto> {
			const existing = await repository.findReturnById(returnId);
			if (!existing) {
				throw new ApiDomainError(404, {
					code: "RMA_NOT_FOUND",
					message: "Tiket retur tidak ditemukan.",
				});
			}
			return hydrateSingleReturn(existing);
		},

		async reviewReturnRequest(
			returnId: string,
			input: ReviewRmaRequestInput,
			actor: ServiceActor,
		): Promise<RmaActionResponse> {
			const referenceTime = now();
			if (input.action === "reject") {
				const updated = await repository.rejectReturnRequest({
					returnId,
					reviewerId: actor.id,
					notes: input.notes ?? "Pengajuan ditolak oleh Customer Service.",
					now: referenceTime,
				});
				const hydrated = await hydrateSingleReturn(updated);
				dispatchRmaStatusEmail(hydrated);
				return {
					returnRequest: hydrated,
				};
			}

			const updated = await repository.approveReturnWithSoftReserve({
				returnId,
				reviewerId: actor.id,
				notes: input.notes?.trim() || null,
				now: referenceTime,
			});

			const hydrated = await hydrateSingleReturn(updated);
			dispatchRmaStatusEmail(hydrated);
			return {
				returnRequest: hydrated,
			};
		},

		async completeQcInspection(
			returnId: string,
			input: QcRmaInspectionInput,
			actor: ServiceActor,
		): Promise<RmaActionResponse> {
			const existing = await repository.findReturnById(returnId);
			if (!existing) {
				throw new ApiDomainError(404, {
					code: "RMA_NOT_FOUND",
					message: "Tiket retur tidak ditemukan.",
				});
			}

			let exchangeShipmentInput:
				| ExchangeOutboundShipmentCreateInput
				| undefined;
			if (
				input.qcResult === "qc_passed" &&
				existing.requestType === "size_exchange"
			) {
				if (!existing.replacementVariantId) {
					throw new ApiDomainError(400, {
						code: "MISSING_REPLACEMENT_VARIANT",
						message: "Varian pengganti tidak ditemukan pada tiket retur.",
					});
				}

				const [outboundShipment, variants] = await Promise.all([
					repository.findOutboundShipmentByOrderId(existing.orderId),
					repository.findVariantsByIds([existing.replacementVariantId]),
				]);

				if (!outboundShipment) {
					throw new ApiDomainError(404, {
						code: "OUTBOUND_SHIPMENT_NOT_FOUND",
						message: "Data pengiriman asal pesanan tidak ditemukan.",
					});
				}

				const replacementVariant = variants[0];
				if (!replacementVariant) {
					throw new ApiDomainError(404, {
						code: "REPLACEMENT_VARIANT_NOT_FOUND",
						message: "Varian pengganti tidak ditemukan di katalog.",
					});
				}

				exchangeShipmentInput = buildExchangeOutboundShipmentInput({
					outboundShipment,
					replacementVariant,
					courierCode: input.exchangeCourierCode,
					courierService: input.exchangeCourierService,
					awbNumber: input.exchangeAwbNumber,
				});
			}

			const { returnRecord } = await repository.completeQcInspection({
				returnId,
				reviewerId: actor.id,
				qcResult: input.qcResult,
				qcNotes: input.qcNotes?.trim() || null,
				qcEvidenceUrls: input.qcEvidenceUrls ?? [],
				restockReturnedItem: input.restockReturnedItem,
				exchangeShipmentInput,
				now: now(),
			});

			const hydrated = await hydrateSingleReturn(returnRecord);
			dispatchRmaStatusEmail(hydrated);

			return {
				returnRequest: hydrated,
			};
		},
	};
}

export const returnsService = createReturnsService();
