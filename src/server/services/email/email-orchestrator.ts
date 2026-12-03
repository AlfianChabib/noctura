import { desc, eq } from "drizzle-orm";
import type { ReactElement } from "react";
import { render } from "react-email";
import { type Database, db } from "@/db";
import { payments, shipments } from "@/db/schema/logistics";
import { orderItems, orders } from "@/db/schema/orders";
import {
	type DsrEmailRequestType,
	type DsrEmailStatus,
	DsrNotificationEmail,
} from "@/emails/dsr-notification-email";
import {
	OrderConfirmationEmail,
	type OrderConfirmationItem,
} from "@/emails/order-confirmation-email";
import { OrderShippedEmail } from "@/emails/order-shipped-email";
import {
	type RmaEmailRequestType,
	type RmaEmailStatus,
	RmaStatusEmail,
} from "@/emails/rma-status-email";
import { VerificationEmail } from "@/emails/verification-email";
import { env } from "@/env";
import type { PaymentSettledEvent } from "@/server/types/webhooks";
import {
	buildEmailIdempotencyKey,
	type SendEmailOptions,
	type SendEmailResult,
	sendTransactionalEmail,
} from "./email-sender.service";

export interface ExecutionContextLike {
	waitUntil: (promise: Promise<unknown>) => void;
}

export interface UserRegisteredEmailEvent {
	userId: string;
	email: string;
	name: string;
	verificationUrl: string;
	expiresInMinutes?: number;
	idempotencySuffix?: string;
}

export interface PasswordResetEmailEvent {
	userId: string;
	email: string;
	name: string;
	resetUrl: string;
	expiresInMinutes?: number;
}

export interface ShipmentDispatchedEmailEvent {
	orderId: string;
	orderNumber: string;
	customerEmail: string;
	customerName: string;
	courierName: string;
	courierService: string;
	awbNumber: string;
	etd?: string;
	shippedAt: Date | string;
	destinationCity: string;
	requiresLastPhoneDigits?: boolean;
}

export interface RmaStatusChangedEmailEvent {
	rmaNumber: string;
	orderId: string;
	orderNumber: string;
	customerEmail: string;
	customerName: string;
	requestType: RmaEmailRequestType;
	status: RmaEmailStatus;
	originalItemLabel: string;
	replacementItemLabel?: string;
	warehouseReturnAddress?: string;
	returnDeadlineDays?: number;
	exchangeAwbNumber?: string;
	exchangeCourierLabel?: string;
	refundAmountIdr?: number;
	refundChannelLabel?: string;
	refundReference?: string;
	decisionNotes?: string;
}

export interface DsrSubmittedEmailEvent {
	ticketId: string;
	customerEmail: string;
	customerName: string;
	requestType: DsrEmailRequestType;
	status?: DsrEmailStatus;
	submittedAt: Date | string;
	slaDeadlineAt: Date | string;
	slaHours?: number;
	resolutionNotes?: string;
}

export interface OrderConfirmationData {
	orderId: string;
	orderNumber: string;
	customerEmail: string;
	customerName: string;
	paidAt: string;
	paymentMethodLabel: string;
	items: OrderConfirmationItem[];
	subtotalIdr: number;
	discountIdr: number;
	voucherCode?: string;
	shippingCostIdr: number;
	courierLabel: string;
	grandTotalIdr: number;
	shippingAddress: {
		recipientName: string;
		recipientPhone: string;
		addressLine: string;
		subdistrictName: string;
		districtName: string;
		cityName: string;
		provinceName: string;
		postalCode: string;
	};
}

export interface EmailOrchestratorRepository {
	findOrderConfirmationData(
		orderId: string,
	): Promise<OrderConfirmationData | null>;
}

export interface EmailOrchestratorDeps {
	repository?: EmailOrchestratorRepository;
	sendEmail?: (options: SendEmailOptions) => Promise<SendEmailResult>;
	renderEmail?: (element: ReactElement) => Promise<{
		html: string;
		text: string;
	}>;
	getAppBaseUrl?: () => string;
	logger?: Pick<Console, "warn" | "error">;
}

function defaultGetAppBaseUrl(): string {
	const processServerUrl =
		typeof process !== "undefined" ? process.env.SERVER_URL : undefined;
	const processAuthUrl =
		typeof process !== "undefined" ? process.env.BETTER_AUTH_URL : undefined;
	return (
		processServerUrl ||
		processAuthUrl ||
		env.SERVER_URL ||
		env.BETTER_AUTH_URL ||
		"https://noctura.yannn.fun"
	).replace(/\/$/, "");
}

async function defaultRenderEmail(element: ReactElement) {
	const [html, text] = await Promise.all([
		render(element),
		render(element, { plainText: true }),
	]);
	return { html, text };
}

export function createDrizzleEmailOrchestratorRepository(
	database: Database = db,
): EmailOrchestratorRepository {
	return {
		async findOrderConfirmationData(
			orderId: string,
		): Promise<OrderConfirmationData | null> {
			const [orderRow] = await database
				.select()
				.from(orders)
				.where(eq(orders.id, orderId))
				.limit(1);

			if (!orderRow) {
				return null;
			}

			const [itemRows, [paymentRow], [shipmentRow]] = await Promise.all([
				database
					.select()
					.from(orderItems)
					.where(eq(orderItems.orderId, orderId)),
				database
					.select({
						paymentType: payments.paymentType,
						acquiringBank: payments.acquiringBank,
					})
					.from(payments)
					.where(eq(payments.orderId, orderId))
					.orderBy(desc(payments.createdAt))
					.limit(1),
				database
					.select({
						courierCode: shipments.courierCode,
						courierService: shipments.courierService,
					})
					.from(shipments)
					.where(eq(shipments.orderId, orderId))
					.orderBy(desc(shipments.createdAt))
					.limit(1),
			]);

			const paymentMethodLabel = paymentRow?.acquiringBank
				? `${paymentRow.acquiringBank.toUpperCase()} (${paymentRow.paymentType ?? "Online"})`
				: paymentRow?.paymentType
					? paymentRow.paymentType.toUpperCase()
					: "Midtrans";

			const courierLabel = shipmentRow
				? `${shipmentRow.courierCode.toUpperCase()} — ${shipmentRow.courierService}`
				: "Kurir Reguler";

			return {
				orderId: orderRow.id,
				orderNumber: orderRow.orderNumber,
				customerEmail: orderRow.customerEmailSnapshot,
				customerName:
					orderRow.shippingAddressSnapshot.recipientName || "Pelanggan Noctura",
				paidAt: (orderRow.paidAt ?? new Date()).toISOString(),
				paymentMethodLabel,
				items: itemRows.map((item) => ({
					productName: item.productNameSnapshot,
					sku: item.skuSnapshot,
					color: item.colorSnapshot,
					size: item.sizeSnapshot,
					quantity: item.quantity,
					unitPriceIdr: item.unitPriceIdr,
					subtotalIdr: item.subtotalIdr,
				})),
				subtotalIdr: orderRow.subtotalIdr,
				discountIdr: orderRow.discountIdr,
				voucherCode: orderRow.voucherCodeSnapshot ?? undefined,
				shippingCostIdr: orderRow.shippingCostIdr,
				courierLabel,
				grandTotalIdr: orderRow.grandTotalIdr,
				shippingAddress: orderRow.shippingAddressSnapshot,
			};
		},
	};
}

/**
 * Orchestrates transactional email rendering and non-blocking dispatch for domain events.
 */
export function createEmailOrchestrator(deps: EmailOrchestratorDeps = {}) {
	const repository =
		deps.repository ?? createDrizzleEmailOrchestratorRepository(db);
	const sendEmail = deps.sendEmail ?? sendTransactionalEmail;
	const renderEmail = deps.renderEmail ?? defaultRenderEmail;
	const getAppBaseUrl = deps.getAppBaseUrl ?? defaultGetAppBaseUrl;
	const logger = deps.logger ?? console;

	function scheduleNonBlocking(
		label: string,
		task: () => Promise<void>,
		executionCtx?: ExecutionContextLike,
	): Promise<void> {
		const safePromise = task().catch((error) => {
			logger.warn(
				`[Email Orchestrator] Gagal memproses ${label}:`,
				error instanceof Error ? error.message : String(error),
			);
		});

		if (executionCtx && typeof executionCtx.waitUntil === "function") {
			executionCtx.waitUntil(safePromise);
		}

		return safePromise;
	}

	async function renderAndSend(params: {
		to: string;
		subject: string;
		idempotencyKey: string;
		element: ReactElement;
	}) {
		const { html, text } = await renderEmail(params.element);
		const result = await sendEmail({
			to: params.to,
			subject: params.subject,
			idempotencyKey: params.idempotencyKey,
			html,
			text,
		});

		if (!result.success) {
			logger.warn(
				`[Email Orchestrator] Pengiriman gagal (${params.idempotencyKey}): ${result.error.message}`,
			);
		}
		return result;
	}

	return {
		onUserRegistered(
			event: UserRegisteredEmailEvent,
			executionCtx?: ExecutionContextLike,
		) {
			return scheduleNonBlocking(
				"onUserRegistered",
				async () => {
					const appBaseUrl = getAppBaseUrl();
					const entityId = event.idempotencySuffix
						? `${event.userId}-${event.idempotencySuffix}`
						: event.userId;
					await renderAndSend({
						to: event.email,
						subject: "Verifikasi Alamat Email Akun Anda — Noctura",
						idempotencyKey: buildEmailIdempotencyKey(
							"email-verification",
							entityId,
						),
						element: VerificationEmail({
							recipientName: event.name,
							email: event.email,
							mode: "email_verification",
							actionUrl: event.verificationUrl,
							expiresInMinutes: event.expiresInMinutes ?? 60,
							appBaseUrl,
						}),
					});
				},
				executionCtx,
			);
		},

		onPasswordResetRequested(
			event: PasswordResetEmailEvent,
			executionCtx?: ExecutionContextLike,
		) {
			return scheduleNonBlocking(
				"onPasswordResetRequested",
				async () => {
					const appBaseUrl = getAppBaseUrl();
					const bucket = Math.floor(Date.now() / 60_000);
					await renderAndSend({
						to: event.email,
						subject: "Atur Ulang Kata Sandi Akun Anda — Noctura",
						idempotencyKey: buildEmailIdempotencyKey(
							"password-reset",
							`${event.userId}-${bucket}`,
						),
						element: VerificationEmail({
							recipientName: event.name,
							email: event.email,
							mode: "password_reset",
							actionUrl: event.resetUrl,
							expiresInMinutes: event.expiresInMinutes ?? 60,
							appBaseUrl,
						}),
					});
				},
				executionCtx,
			);
		},

		onPaymentSettled(
			event: PaymentSettledEvent,
			executionCtx?: ExecutionContextLike,
		) {
			return scheduleNonBlocking(
				"onPaymentSettled",
				async () => {
					const data = await repository.findOrderConfirmationData(
						event.orderId,
					);
					if (!data) {
						logger.warn(
							`[Email Orchestrator] Order ${event.orderId} tidak ditemukan untuk email konfirmasi.`,
						);
						return;
					}

					const appBaseUrl = getAppBaseUrl();
					await renderAndSend({
						to: data.customerEmail,
						subject: `Konfirmasi Pesanan ${data.orderNumber} — Noctura`,
						idempotencyKey: buildEmailIdempotencyKey(
							"order-confirmation",
							data.orderNumber,
						),
						element: OrderConfirmationEmail({
							...data,
							appBaseUrl,
						}),
					});
				},
				executionCtx,
			);
		},

		onShipmentDispatched(
			event: ShipmentDispatchedEmailEvent,
			executionCtx?: ExecutionContextLike,
		) {
			return scheduleNonBlocking(
				"onShipmentDispatched",
				async () => {
					const appBaseUrl = getAppBaseUrl();
					await renderAndSend({
						to: event.customerEmail,
						subject: `Pesanan ${event.orderNumber} Telah Dikirim (${event.awbNumber}) — Noctura`,
						idempotencyKey: buildEmailIdempotencyKey(
							"shipping-update",
							event.awbNumber,
						),
						element: OrderShippedEmail({
							customerName: event.customerName,
							orderNumber: event.orderNumber,
							courierName: event.courierName,
							courierService: event.courierService,
							awbNumber: event.awbNumber,
							etd: event.etd ?? "2–4 hari kerja",
							shippedAt:
								typeof event.shippedAt === "string"
									? event.shippedAt
									: event.shippedAt.toISOString(),
							destinationCity: event.destinationCity,
							requiresLastPhoneDigits: event.requiresLastPhoneDigits ?? false,
							trackingUrl: `${appBaseUrl}/orders/${event.orderId}`,
							appBaseUrl,
						}),
					});
				},
				executionCtx,
			);
		},

		onRmaStatusChanged(
			event: RmaStatusChangedEmailEvent,
			executionCtx?: ExecutionContextLike,
		) {
			return scheduleNonBlocking(
				"onRmaStatusChanged",
				async () => {
					const appBaseUrl = getAppBaseUrl();
					await renderAndSend({
						to: event.customerEmail,
						subject: `Pembaruan Status Retur ${event.rmaNumber} — Noctura`,
						idempotencyKey: buildEmailIdempotencyKey(
							"rma-status",
							`${event.rmaNumber}-${event.status}`,
						),
						element: RmaStatusEmail({
							customerName: event.customerName,
							rmaNumber: event.rmaNumber,
							orderNumber: event.orderNumber,
							requestType: event.requestType,
							status: event.status,
							originalItemLabel: event.originalItemLabel,
							replacementItemLabel: event.replacementItemLabel,
							warehouseReturnAddress: event.warehouseReturnAddress,
							returnDeadlineDays: event.returnDeadlineDays,
							exchangeAwbNumber: event.exchangeAwbNumber,
							exchangeCourierLabel: event.exchangeCourierLabel,
							refundAmountIdr: event.refundAmountIdr,
							refundChannelLabel: event.refundChannelLabel,
							refundReference: event.refundReference,
							decisionNotes: event.decisionNotes,
							actionUrl: `${appBaseUrl}/orders/${event.orderId}/return`,
							appBaseUrl,
						}),
					});
				},
				executionCtx,
			);
		},

		onDsrSubmitted(
			event: DsrSubmittedEmailEvent,
			executionCtx?: ExecutionContextLike,
		) {
			return scheduleNonBlocking(
				"onDsrSubmitted",
				async () => {
					const appBaseUrl = getAppBaseUrl();
					await renderAndSend({
						to: event.customerEmail,
						subject: `Tanda Terima Permohonan Privasi ${event.ticketId} — Noctura`,
						idempotencyKey: buildEmailIdempotencyKey(
							"dsr-notification",
							event.ticketId,
						),
						element: DsrNotificationEmail({
							customerName: event.customerName,
							ticketId: event.ticketId,
							requestType: event.requestType,
							status: event.status ?? "submitted",
							submittedAt:
								typeof event.submittedAt === "string"
									? event.submittedAt
									: event.submittedAt.toISOString(),
							slaDeadlineAt:
								typeof event.slaDeadlineAt === "string"
									? event.slaDeadlineAt
									: event.slaDeadlineAt.toISOString(),
							slaHours: event.slaHours ?? 72,
							resolutionNotes: event.resolutionNotes,
							privacyCenterUrl: `${appBaseUrl}/privacy`,
							appBaseUrl,
						}),
					});
				},
				executionCtx,
			);
		},
	};
}

export const emailOrchestrator = createEmailOrchestrator();
