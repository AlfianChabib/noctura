import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { createEmailOrchestrator } from "@/server/services/email/email-orchestrator";
import type { ExecutionContextLike } from "@/server/types/common";
import type { OrderConfirmationData } from "@/server/types/email/email-orchestrator";
import type { SendEmailOptions } from "@/server/types/email/email-sender";

const silentLogger = {
	warn: () => {},
	error: () => {},
};

const sampleOrderData: OrderConfirmationData = {
	orderId: "8f3c6a74-5e2b-4d4a-9f18-9d2a1b4e5c10",
	orderNumber: "INV-261202-0042",
	customerEmail: "raka@example.id",
	customerName: "Raka Pratama",
	paidAt: "2026-12-02T11:15:00.000Z",
	paymentMethodLabel: "BCA Virtual Account",
	items: [
		{
			productName: "Noctura Structured Wool Overcoat",
			sku: "NOC-OW-001-BLK-M",
			color: "Obsidian Black",
			size: "M",
			quantity: 1,
			unitPriceIdr: 2490000,
			subtotalIdr: 2490000,
		},
	],
	subtotalIdr: 2490000,
	discountIdr: 0,
	shippingCostIdr: 25000,
	courierLabel: "JNE — REG",
	grandTotalIdr: 2515000,
	shippingAddress: {
		recipientName: "Raka Pratama",
		recipientPhone: "081298765432",
		addressLine: "Jl. Kemang Timur No. 45",
		subdistrictName: "Bangka",
		districtName: "Mampang Prapatan",
		cityName: "Jakarta Selatan",
		provinceName: "DKI Jakarta",
		postalCode: "12730",
	},
};

test("emailOrchestrator dispatches all 6 transactional triggers with deterministic idempotency keys", async () => {
	const sent: SendEmailOptions[] = [];

	const orchestrator = createEmailOrchestrator({
		repository: {
			async findOrderConfirmationData(orderId) {
				return orderId === sampleOrderData.orderId ? sampleOrderData : null;
			},
		},
		sendEmail: async (options) => {
			sent.push(options);
			return {
				success: true,
				emailId: `email_${sent.length}`,
				idempotencyKey: options.idempotencyKey,
			};
		},
		getAppBaseUrl: () => "https://noctura.yannn.fun",
		logger: silentLogger,
	});

	await orchestrator.onUserRegistered({
		userId: "user-123",
		email: "nadia@example.id",
		name: "Nadia",
		verificationUrl: "https://noctura.yannn.fun/verify?token=abc",
	});

	await orchestrator.onPasswordResetRequested({
		userId: "user-123",
		email: "nadia@example.id",
		name: "Nadia",
		resetUrl: "https://noctura.yannn.fun/reset?token=xyz",
	});

	await orchestrator.onPaymentSettled({
		orderId: sampleOrderData.orderId,
		orderNumber: sampleOrderData.orderNumber,
		paymentId: "pay-1",
		midtransOrderId: "INV-261202-0042-A1",
		customerEmail: sampleOrderData.customerEmail,
		grandTotalIdr: 2515000,
		paidAt: new Date("2026-12-02T11:15:00.000Z"),
	});

	await orchestrator.onShipmentDispatched({
		orderId: sampleOrderData.orderId,
		orderNumber: sampleOrderData.orderNumber,
		customerEmail: "raka@example.id",
		customerName: "Raka Pratama",
		courierName: "JNE",
		courierService: "REG",
		awbNumber: "JNE0123456789012",
		shippedAt: "2026-12-02T14:30:00.000Z",
		destinationCity: "Jakarta Selatan",
		requiresLastPhoneDigits: true,
	});

	await orchestrator.onRmaStatusChanged({
		rmaNumber: "RMA-261202-0008",
		orderId: sampleOrderData.orderId,
		orderNumber: sampleOrderData.orderNumber,
		customerEmail: "raka@example.id",
		customerName: "Raka Pratama",
		requestType: "size_exchange",
		status: "approved",
		originalItemLabel: "Wool Overcoat — M",
	});

	await orchestrator.onDsrSubmitted({
		ticketId: "DSR-261202-91F4",
		customerEmail: "sinta@example.id",
		customerName: "Sinta",
		requestType: "portability",
		submittedAt: "2026-12-02T10:00:00.000Z",
		slaDeadlineAt: "2026-12-05T10:00:00.000Z",
	});

	assert.equal(sent.length, 6);
	assert.equal(sent[0]?.idempotencyKey, "email-verification/user-123");
	assert.match(sent[1]?.idempotencyKey ?? "", /^password-reset\/user-123-\d+$/);
	assert.equal(sent[2]?.idempotencyKey, "order-confirmation/INV-261202-0042");
	assert.equal(sent[3]?.idempotencyKey, "shipping-update/JNE0123456789012");
	assert.equal(sent[4]?.idempotencyKey, "rma-status/RMA-261202-0008-approved");
	assert.equal(sent[5]?.idempotencyKey, "dsr-notification/DSR-261202-91F4");

	for (const item of sent) {
		assert.ok(item.html?.includes("<!DOCTYPE html"));
		assert.ok((item.text?.trim().length ?? 0) > 20);
	}
});

test("emailOrchestrator delegates background promise to executionCtx.waitUntil and swallows errors", async () => {
	const waitedPromises: Promise<unknown>[] = [];
	const mockCtx: ExecutionContextLike = {
		waitUntil(p) {
			waitedPromises.push(p);
		},
	};

	const orchestrator = createEmailOrchestrator({
		repository: {
			async findOrderConfirmationData() {
				throw new Error("DB connection transient error");
			},
		},
		sendEmail: async () => {
			throw new Error("Resend unreachable");
		},
		logger: silentLogger,
	});

	await orchestrator.onPaymentSettled(
		{
			orderId: "missing-order",
			orderNumber: "INV-000",
			paymentId: "pay-0",
			midtransOrderId: "INV-000-A1",
			customerEmail: "missing@example.id",
			grandTotalIdr: 100000,
			paidAt: new Date(),
		},
		mockCtx,
	);

	assert.equal(waitedPromises.length, 1);
	const firstPromise = waitedPromises[0];
	assert.ok(firstPromise);
	await assert.doesNotReject(() => firstPromise);
});

test("emailOrchestrator appends optional idempotencySuffix for verification resends", async () => {
	const keys: string[] = [];
	const orchestrator = createEmailOrchestrator({
		sendEmail: async (options) => {
			keys.push(options.idempotencyKey);
			return {
				success: true,
				emailId: "email_suffix",
				idempotencyKey: options.idempotencyKey,
			};
		},
		logger: silentLogger,
	});

	await orchestrator.onUserRegistered({
		userId: "user-abc",
		email: "nadia@example.id",
		name: "Nadia",
		verificationUrl: "https://noctura.yannn.fun/verify?token=t1",
		idempotencySuffix: "tokensig12345678",
	});

	assert.deepEqual(keys, ["email-verification/user-abc-tokensig12345678"]);
});
