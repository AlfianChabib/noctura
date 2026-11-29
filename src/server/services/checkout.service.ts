import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { db } from "@/db";
import { userAddresses } from "@/db/schema/auth";
import { products, productVariants, stockMovements } from "@/db/schema/catalog";
import { payments, shipments } from "@/db/schema/logistics";
import {
	cartItems,
	carts,
	orderItems,
	orders,
	type ShippingAddressSnapshot,
} from "@/db/schema/orders";
import type {
	AggregatedCheckoutItems,
	AuthoritativeShippingQuote,
	CheckoutActor,
	CheckoutService,
	CheckoutServiceDeps,
} from "@/server/types/checkout";
import type {
	CheckoutInput,
	CheckoutOrderResponse,
	CheckoutResponse,
	InsufficientStockVariant,
} from "@/shared/schemas/checkout";
import type { ShippingQuoteRequest } from "@/shared/schemas/shipping";
import { computeAvailableStock } from "@/shared/utils/stock";
import {
	aggregateCheckoutItems,
	defaultGenerateOrderNumber,
	mapOrderItemRow,
	mapPaymentRow,
	mapShipmentRow,
} from "../lib/checkout-helpers";
import { isUniqueConstraintViolation } from "../lib/pg-errors";
import { ApiDomainError } from "../middleware/error-handler";
import { shippingService } from "./shipping.service";
import { voucherService } from "./voucher.service";

export const DEFAULT_RESERVATION_TTL_MS = 24 * 60 * 60 * 1000;
export const FLASH_SALE_RESERVATION_TTL_MS = 15 * 60 * 1000;

export function createCheckoutService(
	deps: CheckoutServiceDeps = {},
): CheckoutService {
	const database = deps.db ?? db;
	const voucherSvc = deps.voucherService ?? voucherService;
	const resolveShippingQuote =
		deps.resolveShippingQuote ??
		((quoteInput: ShippingQuoteRequest) =>
			shippingService.getShippingQuote(quoteInput));
	const paymentGateway = deps.paymentGateway ?? null;
	const now = deps.now ?? (() => new Date());
	const generateOrderNumber =
		deps.generateOrderNumber ?? defaultGenerateOrderNumber;

	async function resolveShippingAddressSnapshot(
		userId: string,
		input: CheckoutInput,
	): Promise<ShippingAddressSnapshot> {
		if (input.shippingAddress) {
			return {
				recipientName: input.shippingAddress.recipientName,
				recipientPhone: input.shippingAddress.recipientPhone,
				addressLine: input.shippingAddress.addressLine,
				rajaongkirSubdistrictId: input.shippingAddress.rajaongkirSubdistrictId,
				...(input.shippingAddress.rajaongkirDistrictId !== undefined
					? {
							rajaongkirDistrictId: input.shippingAddress.rajaongkirDistrictId,
						}
					: {}),
				provinceName: input.shippingAddress.provinceName,
				cityName: input.shippingAddress.cityName,
				districtName: input.shippingAddress.districtName,
				subdistrictName: input.shippingAddress.subdistrictName,
				postalCode: input.shippingAddress.postalCode,
				pinPointLat: input.shippingAddress.pinPointLat ?? null,
				pinPointLng: input.shippingAddress.pinPointLng ?? null,
			};
		}

		if (!input.addressId) {
			throw new HTTPException(400, {
				message: "Alamat pengiriman wajib dipilih.",
			});
		}

		const [addressRow] = await database
			.select()
			.from(userAddresses)
			.where(
				and(
					eq(userAddresses.id, input.addressId),
					eq(userAddresses.userId, userId),
				),
			)
			.limit(1);

		if (!addressRow) {
			throw new HTTPException(404, {
				message: "Alamat pengiriman tidak ditemukan.",
			});
		}

		return {
			recipientName: addressRow.recipientName,
			recipientPhone: addressRow.recipientPhone,
			addressLine: addressRow.addressLine,
			rajaongkirSubdistrictId: addressRow.rajaongkirSubdistrictId,
			...(addressRow.rajaongkirDistrictId !== null
				? { rajaongkirDistrictId: addressRow.rajaongkirDistrictId }
				: {}),
			provinceName: addressRow.provinceName,
			cityName: addressRow.cityName,
			districtName: addressRow.districtName,
			subdistrictName: addressRow.subdistrictName,
			postalCode: addressRow.postalCode,
			pinPointLat:
				addressRow.pinPointLat !== null ? Number(addressRow.pinPointLat) : null,
			pinPointLng:
				addressRow.pinPointLng !== null ? Number(addressRow.pinPointLng) : null,
		};
	}

	async function loadCheckoutItems(
		userId: string,
		input: CheckoutInput,
	): Promise<AggregatedCheckoutItems> {
		if (input.items && input.items.length > 0) {
			const aggregated = aggregateCheckoutItems(input.items);
			return {
				...aggregated,
				sourcedFromCart: false,
				cartId: null,
			};
		}

		const [cart] = await database
			.select({ id: carts.id })
			.from(carts)
			.where(eq(carts.userId, userId))
			.limit(1);

		if (!cart) {
			throw new ApiDomainError(400, {
				code: "EMPTY_CART",
				message: "Keranjang belanja Anda kosong.",
			});
		}

		const rows = await database
			.select({
				variantId: cartItems.variantId,
				quantity: cartItems.quantity,
			})
			.from(cartItems)
			.where(eq(cartItems.cartId, cart.id));

		const aggregated = aggregateCheckoutItems(rows);
		return {
			...aggregated,
			sourcedFromCart: true,
			cartId: cart.id,
		};
	}

	async function resolveAuthoritativeShipping(
		destinationSubdistrictId: number,
		items: Array<{ variantId: string; quantity: number }>,
		courierCode: CheckoutInput["courierCode"],
		courierService: string,
	): Promise<AuthoritativeShippingQuote> {
		const quote = await resolveShippingQuote({
			destinationSubdistrictId,
			items,
			couriers: [courierCode],
		});

		const normalizedCourier = courierCode.trim().toLowerCase();
		const normalizedService = courierService.trim().toUpperCase();

		const matchedRate = quote.rates.find(
			(rate) =>
				rate.courierCode.trim().toLowerCase() === normalizedCourier &&
				rate.service.trim().toUpperCase() === normalizedService,
		);

		if (!matchedRate) {
			throw new ApiDomainError(422, {
				code: "SHIPPING_SERVICE_UNAVAILABLE",
				message: `Layanan kurir ${courierCode.toUpperCase()} (${courierService}) tidak tersedia untuk tujuan ini.`,
			});
		}

		return {
			originSubdistrictId: quote.originSubdistrictId,
			destinationSubdistrictId: quote.destinationSubdistrictId,
			courierCode: matchedRate.courierCode,
			courierService: matchedRate.service,
			etd: matchedRate.etd.trim() || null,
			actualWeightGrams: quote.weightSummary.actualWeightGrams,
			volumetricWeightGrams: matchedRate.volumetricWeightGrams,
			chargeableWeightGrams: matchedRate.chargeableWeightGrams,
			shippingCostIdr: matchedRate.costIdr,
		};
	}

	async function hydrateOrderResponse(
		orderRow: typeof orders.$inferSelect,
	): Promise<CheckoutOrderResponse> {
		const [itemRows, shipmentRows, paymentRows] = await Promise.all([
			database
				.select()
				.from(orderItems)
				.where(eq(orderItems.orderId, orderRow.id)),
			database
				.select()
				.from(shipments)
				.where(
					and(
						eq(shipments.orderId, orderRow.id),
						eq(shipments.direction, "outbound"),
					),
				)
				.orderBy(asc(shipments.createdAt))
				.limit(1),
			database
				.select()
				.from(payments)
				.where(eq(payments.orderId, orderRow.id))
				.orderBy(desc(payments.createdAt))
				.limit(1),
		]);

		const outboundShipment = shipmentRows[0];
		if (!outboundShipment) {
			throw new HTTPException(500, {
				message: "Data pengiriman pesanan tidak ditemukan.",
			});
		}

		return {
			id: orderRow.id,
			orderNumber: orderRow.orderNumber,
			idempotencyKey: orderRow.idempotencyKey ?? "",
			userId: orderRow.userId,
			orderStatus: orderRow.orderStatus,
			paymentStatus: orderRow.paymentStatus,
			subtotalIdr: orderRow.subtotalIdr,
			discountIdr: orderRow.discountIdr,
			shippingCostIdr: orderRow.shippingCostIdr,
			grandTotalIdr: orderRow.grandTotalIdr,
			voucherId: orderRow.voucherId,
			voucherCodeSnapshot: orderRow.voucherCodeSnapshot,
			customerEmailSnapshot: orderRow.customerEmailSnapshot,
			shippingAddressSnapshot: orderRow.shippingAddressSnapshot,
			customerNotes: orderRow.customerNotes,
			reservedUntil: orderRow.reservedUntil.toISOString(),
			createdAt: orderRow.createdAt.toISOString(),
			items: itemRows.map(mapOrderItemRow),
			shipment: mapShipmentRow(outboundShipment),
			payment: paymentRows[0] ? mapPaymentRow(paymentRows[0]) : null,
		};
	}

	async function initiatePaymentIfNeeded(
		order: CheckoutOrderResponse,
		actor: CheckoutActor,
	): Promise<CheckoutOrderResponse> {
		if (
			!paymentGateway ||
			order.payment !== null ||
			order.orderStatus !== "pending_payment"
		) {
			return order;
		}

		const reservedUntilDate = new Date(order.reservedUntil);
		if (reservedUntilDate <= now()) {
			return order;
		}

		const snapResult = await paymentGateway.createSnapTransaction({
			orderId: order.id,
			orderNumber: order.orderNumber,
			attempt: 1,
			grandTotalIdr: order.grandTotalIdr,
			subtotalIdr: order.subtotalIdr,
			discountIdr: order.discountIdr,
			shippingCostIdr: order.shippingCostIdr,
			items: order.items.map((item) => ({
				variantId: item.variantId,
				sku: item.skuSnapshot,
				name: item.productNameSnapshot,
				unitPriceIdr: item.unitPriceIdr,
				quantity: item.quantity,
			})),
			customer: {
				name: actor.name?.trim() || order.shippingAddressSnapshot.recipientName,
				email: order.customerEmailSnapshot,
				phone:
					actor.phone?.trim() || order.shippingAddressSnapshot.recipientPhone,
				shippingAddress: order.shippingAddressSnapshot,
			},
			reservedUntil: reservedUntilDate,
		});

		const [insertedPayment] = await database
			.insert(payments)
			.values({
				orderId: order.id,
				midtransOrderId: snapResult.midtransOrderId,
				snapToken: snapResult.snapToken,
				snapRedirectUrl: snapResult.snapRedirectUrl,
				grossAmountIdr: order.grandTotalIdr,
				midtransStatus: "initiated",
				expiresAt: snapResult.expiresAt,
				rawResponse: snapResult.rawResponse ?? null,
			})
			.onConflictDoNothing({ target: payments.midtransOrderId })
			.returning();

		if (insertedPayment) {
			return {
				...order,
				payment: mapPaymentRow(insertedPayment),
			};
		}

		const [existingPayment] = await database
			.select()
			.from(payments)
			.where(eq(payments.midtransOrderId, snapResult.midtransOrderId))
			.limit(1);

		return {
			...order,
			payment: existingPayment ? mapPaymentRow(existingPayment) : null,
		};
	}

	async function replayExistingOrder(
		idempotencyKey: string,
		actor: CheckoutActor,
	): Promise<CheckoutResponse | null> {
		const [existingOrder] = await database
			.select()
			.from(orders)
			.where(eq(orders.idempotencyKey, idempotencyKey))
			.limit(1);

		if (!existingOrder) {
			return null;
		}

		if (existingOrder.userId !== actor.id) {
			throw new ApiDomainError(409, {
				code: "IDEMPOTENCY_CONFLICT",
				message: "Header Idempotency-Key sudah digunakan oleh pesanan lain.",
			});
		}

		const hydrated = await hydrateOrderResponse(existingOrder);
		const withPayment = await initiatePaymentIfNeeded(hydrated, actor);

		return {
			idempotentReplay: true,
			order: withPayment,
		};
	}

	return {
		async createCheckout(
			actor: CheckoutActor,
			input: CheckoutInput,
			idempotencyKey: string,
		): Promise<CheckoutResponse> {
			const normalizedKey = idempotencyKey.trim();

			const existingReplay = await replayExistingOrder(normalizedKey, actor);
			if (existingReplay) {
				return existingReplay;
			}

			const [shippingAddressSnapshot, checkoutItems] = await Promise.all([
				resolveShippingAddressSnapshot(actor.id, input),
				loadCheckoutItems(actor.id, input),
			]);

			const authoritativeShipping = await resolveAuthoritativeShipping(
				shippingAddressSnapshot.rajaongkirSubdistrictId,
				checkoutItems.items,
				input.courierCode,
				input.courierService,
			);

			let createdOrder: CheckoutOrderResponse;

			try {
				createdOrder = await database.transaction(async (tx) => {
					const lockedVariants = await tx
						.select()
						.from(productVariants)
						.where(inArray(productVariants.id, checkoutItems.sortedVariantIds))
						.orderBy(asc(productVariants.id))
						.for("update");

					const variantMap = new Map(
						lockedVariants.map((variant) => [variant.id, variant]),
					);

					const productIds = Array.from(
						new Set(lockedVariants.map((variant) => variant.productId)),
					);
					const productRows =
						productIds.length > 0
							? await tx
									.select({
										id: products.id,
										name: products.name,
										status: products.status,
									})
									.from(products)
									.where(inArray(products.id, productIds))
							: [];
					const productMap = new Map(
						productRows.map((product) => [product.id, product]),
					);

					const insufficientVariants: InsufficientStockVariant[] = [];
					const resolvedItems: Array<{
						variant: typeof productVariants.$inferSelect;
						productName: string;
						quantity: number;
						lineSubtotalIdr: number;
					}> = [];

					for (const variantId of checkoutItems.sortedVariantIds) {
						const requestedQuantity =
							checkoutItems.quantityByVariantId.get(variantId) ?? 0;
						const variant = variantMap.get(variantId);
						const product = variant
							? productMap.get(variant.productId)
							: undefined;

						if (!variant?.isActive || product?.status !== "published") {
							insufficientVariants.push({
								variantId,
								sku: variant?.sku ?? null,
								productName: product?.name ?? null,
								colorName: variant?.colorName ?? null,
								sizeLabel: variant?.sizeLabel ?? null,
								requestedQuantity,
								availableQuantity: 0,
								reason: "unavailable",
							});
							continue;
						}

						const availableQuantity = computeAvailableStock(
							variant.stockQuantity,
							variant.reservedQuantity,
						);

						if (availableQuantity < requestedQuantity) {
							insufficientVariants.push({
								variantId: variant.id,
								sku: variant.sku,
								productName: product.name,
								colorName: variant.colorName,
								sizeLabel: variant.sizeLabel,
								requestedQuantity,
								availableQuantity,
								reason:
									availableQuantity <= 0
										? "out_of_stock"
										: "insufficient_stock",
							});
							continue;
						}

						resolvedItems.push({
							variant,
							productName: product.name,
							quantity: requestedQuantity,
							lineSubtotalIdr: variant.priceIdr * requestedQuantity,
						});
					}

					if (insufficientVariants.length > 0) {
						const skuSummary = insufficientVariants
							.map((item) => item.sku ?? item.variantId)
							.join(", ");
						throw new ApiDomainError(409, {
							code: "INSUFFICIENT_STOCK",
							message: `Stok tidak mencukupi untuk varian: ${skuSummary}.`,
							details: { insufficientVariants },
						});
					}

					const referenceTime = now();
					const reservationTtlMs = input.isFlashSale
						? FLASH_SALE_RESERVATION_TTL_MS
						: DEFAULT_RESERVATION_TTL_MS;
					const reservedUntil = new Date(
						referenceTime.getTime() + reservationTtlMs,
					);

					let subtotalIdr = 0;
					for (const item of resolvedItems) {
						subtotalIdr += item.lineSubtotalIdr;

						await tx
							.update(productVariants)
							.set({
								reservedQuantity: sql`${productVariants.reservedQuantity} + ${item.quantity}`,
								updatedAt: referenceTime,
							})
							.where(eq(productVariants.id, item.variant.id));
					}

					const shippingCostIdr = authoritativeShipping.shippingCostIdr;
					let voucherId: string | null = null;
					let voucherCodeSnapshot: string | null = null;
					let discountIdr = 0;
					let grandTotalIdr = subtotalIdr + shippingCostIdr;

					if (input.voucherCode) {
						const voucherSnapshot = await voucherSvc.reserveVoucherForOrder(
							tx,
							{
								code: input.voucherCode,
								userId: actor.id,
								subtotalIdr,
								shippingCostIdr,
							},
						);
						voucherId = voucherSnapshot.voucherId;
						voucherCodeSnapshot = voucherSnapshot.voucherCodeSnapshot;
						discountIdr = voucherSnapshot.discountIdr;
						grandTotalIdr = voucherSnapshot.grandTotalIdr;
					}

					const orderNumber = generateOrderNumber(referenceTime);

					const [insertedOrder] = await tx
						.insert(orders)
						.values({
							orderNumber,
							idempotencyKey: normalizedKey,
							userId: actor.id,
							voucherId,
							orderStatus: "pending_payment",
							paymentStatus: "unpaid",
							subtotalIdr,
							discountIdr,
							shippingCostIdr,
							grandTotalIdr,
							voucherCodeSnapshot,
							customerEmailSnapshot: actor.email,
							shippingAddressSnapshot,
							customerNotes: input.customerNotes ?? null,
							reservedUntil,
							createdAt: referenceTime,
							updatedAt: referenceTime,
						})
						.returning();

					const insertedOrderItems = await tx
						.insert(orderItems)
						.values(
							resolvedItems.map((item) => ({
								orderId: insertedOrder.id,
								variantId: item.variant.id,
								skuSnapshot: item.variant.sku,
								productNameSnapshot: item.productName,
								colorSnapshot: item.variant.colorName,
								sizeSnapshot: item.variant.sizeLabel,
								unitPriceIdr: item.variant.priceIdr,
								quantity: item.quantity,
								subtotalIdr: item.lineSubtotalIdr,
								weightGramsSnapshot: item.variant.weightGrams,
								dimensionsCmSnapshot: {
									lengthCm: item.variant.lengthCm,
									widthCm: item.variant.widthCm,
									heightCm: item.variant.heightCm,
								},
							})),
						)
						.returning();

					const [insertedShipment] = await tx
						.insert(shipments)
						.values({
							orderId: insertedOrder.id,
							direction: "outbound",
							originSubdistrictId: authoritativeShipping.originSubdistrictId,
							destinationSubdistrictId:
								authoritativeShipping.destinationSubdistrictId,
							courierCode: authoritativeShipping.courierCode,
							courierService: authoritativeShipping.courierService,
							etd: authoritativeShipping.etd,
							actualWeightGrams: authoritativeShipping.actualWeightGrams,
							volumetricWeightGrams:
								authoritativeShipping.volumetricWeightGrams,
							chargeableWeightGrams:
								authoritativeShipping.chargeableWeightGrams,
							shippingCostIdr: authoritativeShipping.shippingCostIdr,
							shipmentStatus: "preparing",
							createdAt: referenceTime,
							updatedAt: referenceTime,
						})
						.returning();

					await tx.insert(stockMovements).values(
						resolvedItems.map((item) => ({
							variantId: item.variant.id,
							movementType: "reserve" as const,
							quantityDelta: -item.quantity,
							referenceType: "order",
							referenceId: insertedOrder.id,
							actorId: actor.id,
							notes: `Reserved at checkout (${orderNumber})`,
							createdAt: referenceTime,
						})),
					);

					if (checkoutItems.sourcedFromCart && checkoutItems.cartId) {
						await tx
							.delete(cartItems)
							.where(
								and(
									eq(cartItems.cartId, checkoutItems.cartId),
									inArray(cartItems.variantId, checkoutItems.sortedVariantIds),
								),
							);
					}

					return {
						id: insertedOrder.id,
						orderNumber: insertedOrder.orderNumber,
						idempotencyKey: insertedOrder.idempotencyKey ?? normalizedKey,
						userId: insertedOrder.userId,
						orderStatus: insertedOrder.orderStatus,
						paymentStatus: insertedOrder.paymentStatus,
						subtotalIdr: insertedOrder.subtotalIdr,
						discountIdr: insertedOrder.discountIdr,
						shippingCostIdr: insertedOrder.shippingCostIdr,
						grandTotalIdr: insertedOrder.grandTotalIdr,
						voucherId: insertedOrder.voucherId,
						voucherCodeSnapshot: insertedOrder.voucherCodeSnapshot,
						customerEmailSnapshot: insertedOrder.customerEmailSnapshot,
						shippingAddressSnapshot: insertedOrder.shippingAddressSnapshot,
						customerNotes: insertedOrder.customerNotes,
						reservedUntil: insertedOrder.reservedUntil.toISOString(),
						createdAt: insertedOrder.createdAt.toISOString(),
						items: insertedOrderItems.map(mapOrderItemRow),
						shipment: mapShipmentRow(insertedShipment),
						payment: null,
					};
				});
			} catch (error) {
				if (isUniqueConstraintViolation(error, "orders_idempotency_key_uq")) {
					const raceReplay = await replayExistingOrder(normalizedKey, actor);
					if (raceReplay) {
						return raceReplay;
					}
				}
				throw error;
			}

			// External Snap token request runs AFTER PostgreSQL transaction commits
			// so row-level FOR UPDATE locks are never held over HTTP network latency.
			const orderWithPayment = await initiatePaymentIfNeeded(
				createdOrder,
				actor,
			);

			return {
				idempotentReplay: false,
				order: orderWithPayment,
			};
		},
	};
}

export const checkoutService = createCheckoutService();
