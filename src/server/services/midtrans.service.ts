import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { payments } from "@/db/schema/logistics";
import { orderItems, orders } from "@/db/schema/orders";
import { env } from "@/env";
import type {
	CheckoutActor,
	SnapPaymentRequest,
	SnapPaymentResult,
} from "@/server/types/checkout";
import type {
	MidtransCancelResult,
	MidtransConfig,
	MidtransRefundRequest,
	MidtransRefundResult,
	MidtransService,
	MidtransServiceDeps,
	MidtransSnapAddress,
	MidtransSnapItemDetail,
	MidtransSnapTransactionPayload,
} from "@/server/types/midtrans";
import {
	MIDTRANS_ITEM_ID_MAX_LENGTH,
	MIDTRANS_ITEM_NAME_MAX_LENGTH,
	MIDTRANS_ORDER_ID_MAX_LENGTH,
	midtransCancelApiResponseSchema,
	midtransErrorResponseSchema,
	midtransRefundApiResponseSchema,
	midtransSnapApiResponseSchema,
	type RetryPaymentResponse,
} from "@/shared/schemas/payment";
import {
	buildSnapPaymentRequest,
	persistSnapPayment,
} from "../lib/checkout-helpers";
import { ApiDomainError } from "../middleware/error-handler";

export const MIDTRANS_SANDBOX_SNAP_API_URL =
	"https://app.sandbox.midtrans.com/snap/v1/transactions";
export const MIDTRANS_PRODUCTION_SNAP_API_URL =
	"https://app.midtrans.com/snap/v1/transactions";
export const MIDTRANS_SANDBOX_CORE_API_BASE_URL =
	"https://api.sandbox.midtrans.com/v2";
export const MIDTRANS_PRODUCTION_CORE_API_BASE_URL =
	"https://api.midtrans.com/v2";
export const MIDTRANS_TIMEOUT_MS = 15_000;
export const MIDTRANS_MAX_FETCH_ATTEMPTS = 2;

const RESERVED_ITEM_IDS = new Set(["SHIPPING", "DISCOUNT"]);
const MIDTRANS_ORDER_ID_REGEX = /^[A-Za-z0-9._~-]+$/;
const ATTEMPT_SUFFIX_REGEX = /-A(\d+)$/;

function defaultGetConfig(): Partial<MidtransConfig> {
	return {
		isProduction: env.MIDTRANS_IS_PRODUCTION,
		serverKey: env.MIDTRANS_SERVER_KEY,
	};
}

export function resolveMidtransSnapApiUrl(
	config: Partial<MidtransConfig>,
): string {
	const overrideUrl = config.snapApiUrl?.trim();
	if (overrideUrl) {
		return overrideUrl;
	}
	return config.isProduction
		? MIDTRANS_PRODUCTION_SNAP_API_URL
		: MIDTRANS_SANDBOX_SNAP_API_URL;
}

export function resolveMidtransCoreApiBaseUrl(
	config: Partial<MidtransConfig>,
): string {
	const overrideUrl = config.coreApiBaseUrl?.trim();
	if (overrideUrl) {
		return overrideUrl.replace(/\/+$/, "");
	}
	return config.isProduction
		? MIDTRANS_PRODUCTION_CORE_API_BASE_URL
		: MIDTRANS_SANDBOX_CORE_API_BASE_URL;
}

export function resolveMidtransServerKey(
	config: Partial<MidtransConfig>,
): string {
	const serverKey = config.serverKey?.trim();
	if (!serverKey) {
		throw new ApiDomainError(500, {
			code: "MIDTRANS_NOT_CONFIGURED",
			message:
				"Integrasi Midtrans belum dikonfigurasi (MIDTRANS_SERVER_KEY kosong).",
		});
	}
	return serverKey;
}

export function buildMidtransBasicAuthHeader(serverKey: string): string {
	const raw = `${serverKey}:`;
	const encoded =
		typeof Buffer !== "undefined"
			? Buffer.from(raw, "utf8").toString("base64")
			: btoa(raw);
	return `Basic ${encoded}`;
}

/**
 * Strips pipe characters (`|`) rejected by Alfamart OTC and truncates to Midtrans' 50-char limit.
 */
export function sanitizeSnapItemName(rawName: string): string {
	const sanitized = rawName.replace(/\|+/g, " ").replace(/\s+/g, " ").trim();
	if (!sanitized) {
		return "Produk Noctura";
	}
	return sanitized.slice(0, MIDTRANS_ITEM_NAME_MAX_LENGTH);
}

export function formatMidtransOrderId(
	orderNumber: string,
	attempt: number,
): string {
	const cleanOrderNumber = orderNumber.trim();
	if (!Number.isInteger(attempt) || attempt < 1) {
		throw new ApiDomainError(400, {
			code: "INVALID_PAYMENT_ATTEMPT",
			message: "Nomor upaya pembayaran Midtrans tidak valid.",
		});
	}

	const candidate = `${cleanOrderNumber}-A${attempt}`;
	if (
		candidate.length > MIDTRANS_ORDER_ID_MAX_LENGTH ||
		!MIDTRANS_ORDER_ID_REGEX.test(candidate)
	) {
		throw new ApiDomainError(400, {
			code: "INVALID_MIDTRANS_ORDER_ID",
			message: `Format Midtrans order_id '${candidate}' melebihi batas 50 karakter atau mengandung karakter tidak valid.`,
		});
	}

	return candidate;
}

function buildUniqueSnapItemId(rawSku: string, usedIds: Set<string>): string {
	const cleaned = rawSku
		.trim()
		.replace(/[^A-Za-z0-9._~-]/g, "-")
		.slice(0, MIDTRANS_ITEM_ID_MAX_LENGTH);
	const baseId =
		cleaned && !RESERVED_ITEM_IDS.has(cleaned.toUpperCase()) ? cleaned : "ITEM";

	if (!usedIds.has(baseId)) {
		usedIds.add(baseId);
		return baseId;
	}

	let counter = 2;
	while (true) {
		const suffix = `-${counter}`;
		const candidate = `${baseId.slice(0, MIDTRANS_ITEM_ID_MAX_LENGTH - suffix.length)}${suffix}`;
		if (
			!usedIds.has(candidate) &&
			!RESERVED_ITEM_IDS.has(candidate.toUpperCase())
		) {
			usedIds.add(candidate);
			return candidate;
		}
		counter += 1;
	}
}

function splitCustomerName(fullName: string): {
	firstName: string;
	lastName?: string;
} {
	const parts = fullName.trim().replace(/\s+/g, " ").split(" ").filter(Boolean);
	if (parts.length === 0) {
		return { firstName: "Pelanggan" };
	}
	const [first, ...rest] = parts;
	const firstName = first.slice(0, 50);
	const lastName = rest.join(" ").slice(0, 50);
	return lastName ? { firstName, lastName } : { firstName };
}

function formatMidtransTimestamp(date: Date): string {
	const wibDate = new Date(date.getTime() + 7 * 60 * 60 * 1000);
	const yyyy = wibDate.getUTCFullYear();
	const mm = String(wibDate.getUTCMonth() + 1).padStart(2, "0");
	const dd = String(wibDate.getUTCDate()).padStart(2, "0");
	const hh = String(wibDate.getUTCHours()).padStart(2, "0");
	const min = String(wibDate.getUTCMinutes()).padStart(2, "0");
	const ss = String(wibDate.getUTCSeconds()).padStart(2, "0");
	return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss} +0700`;
}

function buildMidtransAddress(params: {
	name: string;
	email: string;
	phone: string;
	addressLine: string;
	cityName: string;
	postalCode: string;
}): MidtransSnapAddress {
	const { firstName, lastName } = splitCustomerName(params.name);
	return {
		first_name: firstName,
		...(lastName ? { last_name: lastName } : {}),
		email: params.email,
		phone: params.phone,
		address: params.addressLine.trim(),
		city: params.cityName.trim(),
		postal_code: params.postalCode.trim(),
		country_code: "IDN",
	};
}

/**
 * Constructs a reconciled Midtrans Snap payload matching OTC (Alfamart) and BNPL (Akulaku/Kredivo) rules.
 */
export function buildSnapTransactionPayload(
	input: SnapPaymentRequest,
	referenceTime: Date,
): {
	midtransOrderId: string;
	expiresAt: Date;
	payload: MidtransSnapTransactionPayload;
} {
	const midtransOrderId = formatMidtransOrderId(
		input.orderNumber,
		input.attempt,
	);
	const grossAmount = Math.trunc(input.grandTotalIdr);

	if (!Number.isInteger(grossAmount) || grossAmount <= 0) {
		throw new ApiDomainError(422, {
			code: "INVALID_PAYMENT_AMOUNT",
			message:
				"Total pembayaran harus lebih dari Rp 0 untuk diproses melalui Midtrans Snap.",
		});
	}

	const usedItemIds = new Set<string>();
	const itemDetails: MidtransSnapItemDetail[] = input.items.map((item) => ({
		id: buildUniqueSnapItemId(item.sku, usedItemIds),
		price: Math.trunc(item.unitPriceIdr),
		quantity: Math.trunc(item.quantity),
		name: sanitizeSnapItemName(item.name),
	}));

	itemDetails.push({
		id: "SHIPPING",
		price: Math.trunc(input.shippingCostIdr),
		quantity: 1,
		name: "Ongkos Kirim",
	});

	const discountIdr = Math.trunc(input.discountIdr);
	if (discountIdr > 0) {
		itemDetails.push({
			id: "DISCOUNT",
			price: -discountIdr,
			quantity: 1,
			name: "Diskon Voucher",
		});
	}

	const itemsTotal = itemDetails.reduce(
		(sum, item) => sum + item.price * item.quantity,
		0,
	);

	if (itemsTotal !== grossAmount) {
		throw new ApiDomainError(500, {
			code: "PAYMENT_AMOUNT_MISMATCH",
			message: `Rekonsiliasi nominal Midtrans gagal: item_details=${itemsTotal} tidak sama dengan gross_amount=${grossAmount}.`,
		});
	}

	const remainingMs = input.reservedUntil.getTime() - referenceTime.getTime();
	if (remainingMs <= 0) {
		throw new ApiDomainError(409, {
			code: "RESERVATION_EXPIRED",
			message: "Batas waktu pembayaran pesanan telah berakhir.",
		});
	}

	const durationMinutes = Math.max(1, Math.ceil(remainingMs / 60_000));
	const expiresAt = new Date(
		Math.min(
			input.reservedUntil.getTime(),
			referenceTime.getTime() + durationMinutes * 60_000,
		),
	);

	const { shippingAddress } = input.customer;
	const { firstName, lastName } = splitCustomerName(input.customer.name);
	const formattedShippingAddress = buildMidtransAddress({
		name: shippingAddress.recipientName,
		email: input.customer.email,
		phone: shippingAddress.recipientPhone,
		addressLine: shippingAddress.addressLine,
		cityName: shippingAddress.cityName,
		postalCode: shippingAddress.postalCode,
	});
	const formattedBillingAddress = buildMidtransAddress({
		name: input.customer.name || shippingAddress.recipientName,
		email: input.customer.email,
		phone: input.customer.phone || shippingAddress.recipientPhone,
		addressLine: shippingAddress.addressLine,
		cityName: shippingAddress.cityName,
		postalCode: shippingAddress.postalCode,
	});

	return {
		midtransOrderId,
		expiresAt,
		payload: {
			transaction_details: {
				order_id: midtransOrderId,
				gross_amount: grossAmount,
			},
			item_details: itemDetails,
			customer_details: {
				first_name: firstName,
				...(lastName ? { last_name: lastName } : {}),
				email: input.customer.email.trim(),
				phone: input.customer.phone.trim(),
				billing_address: formattedBillingAddress,
				shipping_address: formattedShippingAddress,
			},
			expiry: {
				start_time: formatMidtransTimestamp(referenceTime),
				unit: "minute",
				duration: durationMinutes,
			},
		},
	};
}

export function computeNextPaymentAttempt(
	existingPayments: ReadonlyArray<
		Pick<typeof payments.$inferSelect, "midtransOrderId">
	>,
): number {
	let highestAttempt = 0;
	for (const payment of existingPayments) {
		const match = ATTEMPT_SUFFIX_REGEX.exec(payment.midtransOrderId);
		if (match?.[1]) {
			const parsed = Number.parseInt(match[1], 10);
			if (Number.isFinite(parsed) && parsed > highestAttempt) {
				highestAttempt = parsed;
			}
		}
	}
	return Math.max(highestAttempt, existingPayments.length) + 1;
}

export function createMidtransService(
	deps: MidtransServiceDeps = {},
): MidtransService {
	const database = deps.db ?? db;
	const fetchFn = deps.fetchFn ?? fetch;
	const getConfig = deps.getConfig ?? defaultGetConfig;
	const now = deps.now ?? (() => new Date());

	async function createSnapTransaction(
		input: SnapPaymentRequest,
	): Promise<SnapPaymentResult> {
		const config = getConfig();
		const serverKey = resolveMidtransServerKey(config);
		const snapApiUrl = resolveMidtransSnapApiUrl(config);
		const referenceTime = now();

		const { midtransOrderId, expiresAt, payload } = buildSnapTransactionPayload(
			input,
			referenceTime,
		);

		let response: Response | undefined;
		let lastNetworkError: unknown;
		for (
			let attempt = 1;
			attempt <= MIDTRANS_MAX_FETCH_ATTEMPTS;
			attempt += 1
		) {
			try {
				response = await fetchFn(snapApiUrl, {
					method: "POST",
					headers: {
						Accept: "application/json",
						"Content-Type": "application/json",
						Authorization: buildMidtransBasicAuthHeader(serverKey),
					},
					body: JSON.stringify(payload),
					signal: AbortSignal.timeout(MIDTRANS_TIMEOUT_MS),
				});
				break;
			} catch (error) {
				lastNetworkError = error;
				if (attempt >= MIDTRANS_MAX_FETCH_ATTEMPTS) {
					const isTimeout =
						error instanceof Error &&
						(error.name === "TimeoutError" || error.name === "AbortError");
					throw new ApiDomainError(isTimeout ? 504 : 502, {
						code: isTimeout ? "MIDTRANS_TIMEOUT" : "MIDTRANS_UNREACHABLE",
						message: isTimeout
							? "Permintaan ke Midtrans Snap API melebihi batas waktu."
							: "Gagal menghubungi layanan pembayaran Midtrans Snap.",
						cause: error,
					});
				}
			}
		}

		if (!response) {
			throw new ApiDomainError(502, {
				code: "MIDTRANS_UNREACHABLE",
				message: "Gagal menghubungi layanan pembayaran Midtrans Snap.",
				cause: lastNetworkError,
			});
		}

		const rawBody: unknown = await response.json().catch(() => null);

		if (!response.ok) {
			const parsedErr = midtransErrorResponseSchema.safeParse(rawBody);
			const upstreamMessage = parsedErr.success
				? parsedErr.data.error_messages?.join("; ") ||
					parsedErr.data.status_message ||
					`Midtrans mengembalikan status HTTP ${response.status}.`
				: `Midtrans mengembalikan status HTTP ${response.status}.`;

			throw new ApiDomainError(502, {
				code: "MIDTRANS_API_ERROR",
				message: `Gagal membuat transaksi pembayaran Midtrans: ${upstreamMessage}`,
			});
		}

		const parsedSuccess = midtransSnapApiResponseSchema.safeParse(rawBody);
		if (!parsedSuccess.success) {
			throw new ApiDomainError(502, {
				code: "MIDTRANS_INVALID_RESPONSE",
				message:
					"Respons Midtrans Snap API tidak memuat token atau redirect_url yang valid.",
			});
		}

		return {
			midtransOrderId,
			snapToken: parsedSuccess.data.token,
			snapRedirectUrl: parsedSuccess.data.redirect_url,
			expiresAt,
			rawResponse: parsedSuccess.data,
		};
	}

	async function retryOrderPayment(
		orderId: string,
		actor: CheckoutActor,
	): Promise<RetryPaymentResponse> {
		const [orderRow] = await database
			.select()
			.from(orders)
			.where(and(eq(orders.id, orderId), eq(orders.userId, actor.id)))
			.limit(1);

		if (!orderRow) {
			throw new ApiDomainError(404, {
				code: "ORDER_NOT_FOUND",
				message: "Pesanan tidak ditemukan.",
			});
		}

		if (
			orderRow.orderStatus !== "pending_payment" ||
			orderRow.paymentStatus === "paid"
		) {
			throw new ApiDomainError(409, {
				code: "ORDER_NOT_PAYABLE",
				message: "Pesanan tidak lagi dalam status menunggu pembayaran.",
			});
		}

		if (orderRow.reservedUntil <= now()) {
			throw new ApiDomainError(409, {
				code: "RESERVATION_EXPIRED",
				message: "Batas waktu pembayaran pesanan telah berakhir.",
			});
		}

		const [existingPayments, itemRows] = await Promise.all([
			database
				.select()
				.from(payments)
				.where(eq(payments.orderId, orderRow.id))
				.orderBy(desc(payments.createdAt)),
			database
				.select()
				.from(orderItems)
				.where(eq(orderItems.orderId, orderRow.id)),
		]);

		const hasSettledPayment = existingPayments.some(
			(payment) =>
				payment.midtransStatus === "settlement" ||
				payment.midtransStatus === "capture",
		);
		if (hasSettledPayment) {
			throw new ApiDomainError(409, {
				code: "ORDER_ALREADY_PAID",
				message: "Pembayaran untuk pesanan ini sudah berhasil diselesaikan.",
			});
		}

		if (itemRows.length === 0) {
			throw new ApiDomainError(500, {
				code: "ORDER_ITEMS_MISSING",
				message: "Detail item pesanan tidak ditemukan.",
			});
		}

		const nextAttempt = computeNextPaymentAttempt(existingPayments);
		const snapRequest = buildSnapPaymentRequest({
			order: orderRow,
			items: itemRows,
			actor,
			attempt: nextAttempt,
			reservedUntil: orderRow.reservedUntil,
		});

		const snapResult = await createSnapTransaction(snapRequest);

		const { payment, inserted } = await persistSnapPayment(database, {
			orderId: orderRow.id,
			grossAmountIdr: orderRow.grandTotalIdr,
			snapResult,
		});

		if (!inserted || !payment) {
			throw new ApiDomainError(409, {
				code: "PAYMENT_RETRY_CONFLICT",
				message:
					"Permintaan pembuatan ulang token pembayaran sedang diproses. Silakan coba kembali.",
			});
		}

		return {
			orderId: orderRow.id,
			orderNumber: orderRow.orderNumber,
			orderStatus: orderRow.orderStatus,
			paymentStatus: orderRow.paymentStatus,
			reservedUntil: orderRow.reservedUntil.toISOString(),
			attempt: nextAttempt,
			payment,
		};
	}

	type CoreApiPostResult =
		| {
				ok: true;
				httpStatus: number;
				rawBody: unknown;
		  }
		| {
				ok: false;
				message: string;
		  };

	async function postMidtransCoreApi(
		pathSegment: string,
		body: unknown | undefined,
		timeoutMessage: string,
	): Promise<CoreApiPostResult> {
		const config = getConfig();
		const serverKey = config.serverKey?.trim();
		if (!serverKey) {
			return {
				ok: false,
				message:
					"Integrasi Midtrans belum dikonfigurasi (MIDTRANS_SERVER_KEY kosong).",
			};
		}

		const baseUrl = resolveMidtransCoreApiBaseUrl(config);
		const url = `${baseUrl}/${pathSegment}`;

		try {
			const response = await fetchFn(url, {
				method: "POST",
				headers: {
					Accept: "application/json",
					"Content-Type": "application/json",
					Authorization: buildMidtransBasicAuthHeader(serverKey),
				},
				...(body !== undefined ? { body: JSON.stringify(body) } : {}),
				signal: AbortSignal.timeout(MIDTRANS_TIMEOUT_MS),
			});

			const rawBody: unknown = await response.json().catch(() => null);
			return {
				ok: true,
				httpStatus: response.status,
				rawBody,
			};
		} catch (error) {
			const isTimeout =
				error instanceof Error &&
				(error.name === "TimeoutError" || error.name === "AbortError");
			return {
				ok: false,
				message: isTimeout
					? timeoutMessage
					: error instanceof Error
						? error.message
						: "Gagal menghubungi Midtrans Core API.",
			};
		}
	}

	async function cancelPaymentTransaction(
		midtransOrderId: string,
	): Promise<MidtransCancelResult> {
		const normalizedOrderId = midtransOrderId.trim();
		const coreResult = await postMidtransCoreApi(
			`${encodeURIComponent(normalizedOrderId)}/cancel`,
			undefined,
			"Permintaan cancel ke Midtrans API melebihi batas waktu.",
		);

		if (!coreResult.ok) {
			return {
				midtransOrderId: normalizedOrderId,
				outcome: "failed",
				httpStatus: null,
				statusCode: null,
				message: coreResult.message,
			};
		}

		const { httpStatus, rawBody } = coreResult;
		const parsedBody = midtransCancelApiResponseSchema.safeParse(rawBody);
		const bodyStatusCode =
			parsedBody.success && parsedBody.data.status_code !== undefined
				? String(parsedBody.data.status_code).trim()
				: null;
		const bodyMessage =
			(parsedBody.success ? parsedBody.data.status_message?.trim() : null) ||
			`HTTP ${httpStatus}`;

		if (httpStatus === 404 || bodyStatusCode === "404") {
			return {
				midtransOrderId: normalizedOrderId,
				outcome: "not_found_on_gateway",
				httpStatus,
				statusCode: bodyStatusCode ?? "404",
				message: bodyMessage,
				rawResponse: rawBody,
			};
		}

		if (httpStatus === 412 || bodyStatusCode === "412") {
			return {
				midtransOrderId: normalizedOrderId,
				outcome: "already_finalized",
				httpStatus,
				statusCode: bodyStatusCode ?? "412",
				message: bodyMessage,
				rawResponse: rawBody,
			};
		}

		if (
			httpStatus >= 200 &&
			httpStatus < 300 &&
			(!bodyStatusCode ||
				bodyStatusCode === "200" ||
				bodyStatusCode === "201" ||
				parsedBody.data?.transaction_status === "cancel")
		) {
			return {
				midtransOrderId: normalizedOrderId,
				outcome: "cancelled",
				httpStatus,
				statusCode: bodyStatusCode ?? String(httpStatus),
				message: bodyMessage,
				rawResponse: rawBody,
			};
		}

		return {
			midtransOrderId: normalizedOrderId,
			outcome: "failed",
			httpStatus,
			statusCode: bodyStatusCode,
			message: bodyMessage,
			rawResponse: rawBody,
		};
	}

	async function refundPaymentTransaction(
		input: MidtransRefundRequest,
	): Promise<MidtransRefundResult> {
		const normalizedOrderId = input.midtransOrderId.trim();
		const normalizedRefundKey = input.refundKey.trim();
		const amount = Math.trunc(input.amountIdr);

		const coreResult = await postMidtransCoreApi(
			`${encodeURIComponent(normalizedOrderId)}/refund`,
			{
				refund_key: normalizedRefundKey,
				amount,
				reason: input.reason.trim().slice(0, 255),
			},
			"Permintaan refund ke Midtrans API melebihi batas waktu.",
		);

		if (!coreResult.ok) {
			return {
				midtransOrderId: normalizedOrderId,
				refundKey: normalizedRefundKey,
				outcome: "failed",
				midtransRefundId: null,
				bankConfirmedAt: null,
				httpStatus: null,
				statusCode: null,
				message: coreResult.message,
			};
		}

		const { httpStatus, rawBody } = coreResult;
		const parsedBody = midtransRefundApiResponseSchema.safeParse(rawBody);
		const bodyStatusCode =
			parsedBody.success && parsedBody.data.status_code !== undefined
				? String(parsedBody.data.status_code).trim()
				: null;
		const bodyMessage =
			(parsedBody.success ? parsedBody.data.status_message?.trim() : null) ||
			`HTTP ${httpStatus}`;

		const rawRefundId = parsedBody.success
			? (parsedBody.data.refund_chargeback_id ??
				parsedBody.data.refund_chargeback_uuid)
			: undefined;
		const midtransRefundId =
			rawRefundId !== undefined
				? String(rawRefundId).trim().slice(0, 64)
				: null;

		const rawBankConfirmedAt = parsedBody.success
			? parsedBody.data.bank_confirmed_at?.trim()
			: undefined;
		let bankConfirmedAt: Date | null = null;
		if (rawBankConfirmedAt) {
			const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(rawBankConfirmedAt);
			const normalizedTs = rawBankConfirmedAt.includes("T")
				? rawBankConfirmedAt
				: rawBankConfirmedAt.replace(" ", "T");
			const parsedDate = new Date(
				hasTz ? normalizedTs : `${normalizedTs}+07:00`,
			);
			if (!Number.isNaN(parsedDate.getTime())) {
				bankConfirmedAt = parsedDate;
			}
		}

		const isSuccessStatus =
			httpStatus >= 200 &&
			httpStatus < 300 &&
			(!bodyStatusCode ||
				bodyStatusCode === "200" ||
				bodyStatusCode === "201" ||
				parsedBody.data?.transaction_status === "refund" ||
				parsedBody.data?.transaction_status === "partial_refund");

		if (isSuccessStatus) {
			return {
				midtransOrderId: normalizedOrderId,
				refundKey: normalizedRefundKey,
				outcome: bankConfirmedAt ? "confirmed" : "requested",
				midtransRefundId,
				bankConfirmedAt,
				httpStatus,
				statusCode: bodyStatusCode ?? String(httpStatus),
				message: bodyMessage,
				rawResponse: rawBody,
			};
		}

		const isNonRetryableRejection =
			httpStatus === 400 ||
			httpStatus === 404 ||
			httpStatus === 412 ||
			bodyStatusCode === "400" ||
			bodyStatusCode === "404" ||
			bodyStatusCode === "412";

		return {
			midtransOrderId: normalizedOrderId,
			refundKey: normalizedRefundKey,
			outcome: isNonRetryableRejection ? "rejected" : "failed",
			midtransRefundId,
			bankConfirmedAt: null,
			httpStatus,
			statusCode: bodyStatusCode,
			message: bodyMessage,
			rawResponse: rawBody,
		};
	}

	return {
		createSnapTransaction,
		retryOrderPayment,
		cancelPaymentTransaction,
		refundPaymentTransaction,
	};
}

export const midtransService = createMidtransService();
