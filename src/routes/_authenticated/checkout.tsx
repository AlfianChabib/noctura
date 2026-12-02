import { useQueryClient } from "@tanstack/react-query";
import {
	createFileRoute,
	Link,
	useNavigate,
	useRouteContext,
} from "@tanstack/react-router";
import {
	AlertCircle,
	ArrowLeft,
	Clock,
	CreditCard,
	Loader2,
	RefreshCw,
	ShoppingBag,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AddressSelector } from "@/components/checkout/address-selector";
import {
	buildCheckoutPayload,
	checkoutFormOpts,
	createDefaultCheckoutFormValues,
	useCheckoutAppForm,
	validateCheckoutWithZod,
} from "@/components/checkout/checkout-form-config";
import { OrderSummary } from "@/components/checkout/order-summary";
import { ShippingCourierPicker } from "@/components/checkout/shipping-courier-picker";
import { VoucherInput } from "@/components/checkout/voucher-input";
import {
	type ConsentValuesState,
	createInitialConsentValues,
	toMandatoryConsentPayload,
} from "@/components/privacy/consent-checkboxes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useGuestCartItems } from "@/hooks/use-cart-count";
import { useMidtransSnap } from "@/hooks/use-midtrans-snap";
import { formatIdr } from "@/lib/format";
import {
	addressesQueryOptions,
	useAddressesQuery,
	useCreateAddressMutation,
} from "@/lib/queries/addresses";
import { cartKeys, cartQueryOptions, useCart } from "@/lib/queries/cart";
import {
	CheckoutApiError,
	useCheckoutMutation,
	useRetryPaymentMutation,
} from "@/lib/queries/checkout";
import { orderDetailQueryOptions, orderKeys } from "@/lib/queries/orders";
import { usePrivacyOverviewQuery } from "@/lib/queries/privacy";
import type {
	CheckoutOrderResponse,
	InsufficientStockVariant,
} from "@/shared/schemas/checkout";
import {
	ACTIVE_PRIVACY_POLICY_VERSION,
	type ConsentType,
	checkoutConsentsSchema,
} from "@/shared/schemas/privacy";
import type {
	ShippingQuoteItem,
	ShippingQuoteResponse,
	ShippingRateOption,
	ShippingWeightSummary,
} from "@/shared/schemas/shipping";
import type { VoucherValidateResponse } from "@/shared/schemas/voucher";
import { toastActions } from "@/store/toast.store";

export const Route = createFileRoute("/_authenticated/checkout")({
	loader: async ({ context }) => {
		await Promise.all([
			context.queryClient.ensureQueryData(cartQueryOptions()),
			context.queryClient.ensureQueryData(addressesQueryOptions()),
		]);
	},
	component: CheckoutPage,
});

function CheckoutPage() {
	const { user } = useRouteContext({ from: "/_authenticated" });
	const navigate = useNavigate();
	const queryClient = useQueryClient();

	const cartQuery = useCart();
	const addressesQuery = useAddressesQuery();
	const guestItems = useGuestCartItems();

	const createAddressMutation = useCreateAddressMutation();
	const checkoutMutation = useCheckoutMutation();
	const retryPaymentMutation = useRetryPaymentMutation();
	const midtransSnap = useMidtransSnap({ preload: true });

	const addresses = addressesQuery.data?.items ?? [];
	const defaultAddress = useMemo(
		() => addresses.find((addr) => addr.isDefault) ?? addresses[0],
		[addresses],
	);

	const cartItems = cartQuery.data?.items ?? [];
	const subtotalIdr = cartQuery.data?.subtotalIdr ?? 0;

	const quoteItems: ShippingQuoteItem[] = useMemo(
		() =>
			cartItems.map((item) => ({
				variantId: item.variantId,
				quantity: item.quantity,
			})),
		[cartItems],
	);

	const [destinationSubdistrictId, setDestinationSubdistrictId] =
		useState<number>(() => defaultAddress?.rajaongkirSubdistrictId ?? 0);
	const [selectedRate, setSelectedRate] = useState<ShippingRateOption | null>(
		null,
	);
	const [weightSummary, setWeightSummary] =
		useState<ShippingWeightSummary | null>(null);
	const [appliedVoucher, setAppliedVoucher] =
		useState<VoucherValidateResponse | null>(null);
	const [serverError, setServerError] = useState<string | null>(null);
	const [insufficientVariants, setInsufficientVariants] = useState<
		InsufficientStockVariant[]
	>([]);
	const [activeOrder, setActiveOrder] = useState<CheckoutOrderResponse | null>(
		null,
	);
	const [snapStatus, setSnapStatus] = useState<
		"idle" | "pending" | "closed" | "error"
	>("idle");
	const [checkoutConsents, setCheckoutConsents] = useState<ConsentValuesState>(
		() => createInitialConsentValues(),
	);
	const [consentErrors, setConsentErrors] = useState<
		Partial<Record<ConsentType, string>>
	>({});
	const consentsHydratedRef = useRef(false);
	const privacyOverviewQuery = usePrivacyOverviewQuery();

	useEffect(() => {
		const snapshot = privacyOverviewQuery.data?.consentSnapshot;
		if (!snapshot || consentsHydratedRef.current) return;
		consentsHydratedRef.current = true;
		setCheckoutConsents((prev) => ({
			...prev,
			marketing_email: snapshot.marketing_email.granted,
			marketing_wa: snapshot.marketing_wa.granted,
		}));
	}, [privacyOverviewQuery.data]);

	const idempotencyStateRef = useRef<{
		fingerprint: string;
		key: string;
	} | null>(null);

	const form = useCheckoutAppForm({
		...checkoutFormOpts,
		defaultValues: createDefaultCheckoutFormValues({
			defaultAddressId: defaultAddress?.id,
			hasSavedAddresses: addresses.length > 0,
			recipientName: user.name ?? "",
			recipientPhone: (user as { phone?: string | null }).phone ?? "",
		}),
		validators: {
			onSubmit: ({ value }) => validateCheckoutWithZod(value),
		},
		onSubmit: async ({ value }) => {
			setServerError(null);
			setInsufficientVariants([]);
			setConsentErrors({});

			const consentCheck = checkoutConsentsSchema.safeParse(
				toMandatoryConsentPayload(
					checkoutConsents,
					ACTIVE_PRIVACY_POLICY_VERSION,
				),
			);
			if (!consentCheck.success) {
				const nextConsentErrors: Partial<Record<ConsentType, string>> = {};
				for (const issue of consentCheck.error.issues) {
					const key = String(issue.path[0] ?? "") as ConsentType;
					if (!nextConsentErrors[key]) {
						nextConsentErrors[key] = issue.message;
					}
				}
				setConsentErrors(nextConsentErrors);
				setServerError(
					"Harap setujui Kebijakan Privasi dan Syarat & Ketentuan sebelum melanjutkan pembayaran.",
				);
				return;
			}

			const fingerprint = JSON.stringify({
				value,
				cart: quoteItems,
				voucher: appliedVoucher?.code ?? null,
			});

			if (
				!idempotencyStateRef.current ||
				idempotencyStateRef.current.fingerprint !== fingerprint
			) {
				idempotencyStateRef.current = {
					fingerprint,
					key: crypto.randomUUID(),
				};
			}

			try {
				let savedAddressId: string | undefined;
				if (value.addressMode === "new" && value.newAddress.saveToAddressBook) {
					const created = await createAddressMutation.mutateAsync({
						label: value.newAddress.label.trim() || "Rumah",
						recipientName: value.newAddress.recipientName.trim(),
						recipientPhone: value.newAddress.recipientPhone.trim(),
						addressLine: value.newAddress.addressLine.trim(),
						rajaongkirSubdistrictId: value.newAddress.rajaongkirSubdistrictId,
						...(value.newAddress.rajaongkirDistrictId !== undefined
							? {
									rajaongkirDistrictId: value.newAddress.rajaongkirDistrictId,
								}
							: {}),
						provinceName: value.newAddress.provinceName.trim(),
						cityName: value.newAddress.cityName.trim(),
						districtName: value.newAddress.districtName.trim(),
						subdistrictName: value.newAddress.subdistrictName.trim(),
						postalCode: value.newAddress.postalCode.trim(),
						isDefault: addresses.length === 0,
					});
					savedAddressId = created.address.id;
					form.setFieldValue("addressMode", "saved");
					form.setFieldValue("addressId", created.address.id);
				}

				const payload = buildCheckoutPayload(value, {
					savedAddressId,
					appliedVoucherCode: appliedVoucher?.code ?? null,
					consents: consentCheck.data,
				});

				const response = await checkoutMutation.mutateAsync({
					input: payload,
					idempotencyKey: idempotencyStateRef.current.key,
				});

				idempotencyStateRef.current = null;
				setActiveOrder(response.order);
				await launchSnapModal(response.order);
			} catch (err) {
				if (err instanceof CheckoutApiError) {
					setServerError(err.message);
					if (err.insufficientVariants?.length) {
						setInsufficientVariants(err.insufficientVariants);
						void queryClient.invalidateQueries({ queryKey: cartKeys.all });
					}
					if (err.orderId) {
						idempotencyStateRef.current = null;
						void queryClient.invalidateQueries({ queryKey: cartKeys.all });
						try {
							const detail = await queryClient.fetchQuery(
								orderDetailQueryOptions(err.orderId),
							);
							setActiveOrder(detail.order);
							setSnapStatus("error");
						} catch {
							void navigate({
								to: "/orders/$orderId/success",
								params: { orderId: err.orderId },
								search: { status: "pending" },
							});
						}
					}
					return;
				}
				setServerError(
					err instanceof Error
						? err.message
						: "Gagal memproses pesanan. Silakan coba lagi.",
				);
			}
		},
	});

	// Initialize saved address selection once addresses arrive
	useEffect(() => {
		if (
			addresses.length > 0 &&
			!form.state.values.addressId &&
			defaultAddress
		) {
			form.setFieldValue("addressMode", "saved");
			form.setFieldValue("addressId", defaultAddress.id);
			setDestinationSubdistrictId(defaultAddress.rajaongkirSubdistrictId);
		}
	}, [addresses.length, defaultAddress, form]);

	const launchSnapModal = useCallback(
		async (order: CheckoutOrderResponse) => {
			const snapToken = order.payment?.snapToken;
			if (!snapToken) {
				setServerError(
					"Token pembayaran Midtrans belum tersedia untuk pesanan ini. Silakan buat ulang token pembayaran.",
				);
				setSnapStatus("error");
				return;
			}

			try {
				await midtransSnap.pay(snapToken, {
					onSuccess: () => {
						void queryClient.invalidateQueries({ queryKey: cartKeys.all });
						void queryClient.invalidateQueries({
							queryKey: orderKeys.detail(order.id),
						});
						void navigate({
							to: "/orders/$orderId/success",
							params: { orderId: order.id },
							search: { status: "success" },
						});
					},
					onPending: () => {
						setSnapStatus("pending");
						toastActions.show({
							title: "Menunggu Pembayaran",
							description: `Selesaikan pembayaran untuk pesanan ${order.orderNumber} sebelum batas waktu berakhir.`,
						});
					},
					onError: (result) => {
						setSnapStatus("error");
						setServerError(
							result?.status_message ||
								"Pembayaran gagal diproses oleh Midtrans. Anda dapat mencoba membuat token baru.",
						);
					},
					onClose: () => {
						setSnapStatus("closed");
					},
				});
			} catch (err) {
				setSnapStatus("error");
				setServerError(
					err instanceof Error
						? err.message
						: "Popup Midtrans Snap gagal dibuka.",
				);
			}
		},
		[midtransSnap, navigate, queryClient],
	);

	const handleRetryPayment = async () => {
		if (!activeOrder) return;
		setServerError(null);
		try {
			const retried = await retryPaymentMutation.mutateAsync(activeOrder.id);
			const updatedOrder: CheckoutOrderResponse = {
				...activeOrder,
				reservedUntil: retried.reservedUntil,
				payment: retried.payment,
			};
			setActiveOrder(updatedOrder);
			await launchSnapModal(updatedOrder);
		} catch (err) {
			setServerError(
				err instanceof Error
					? err.message
					: "Gagal membuat ulang token pembayaran.",
			);
		}
	};

	const handleQuoteLoaded = useCallback(
		(quote: ShippingQuoteResponse | null) => {
			setWeightSummary(quote?.weightSummary ?? null);
		},
		[],
	);

	const handleApplyVoucher = useCallback(
		(voucher: VoucherValidateResponse) => {
			setAppliedVoucher(voucher);
			form.setFieldValue("voucherCode", voucher.code);
		},
		[form],
	);

	const handleClearVoucher = useCallback(() => {
		setAppliedVoucher(null);
		form.setFieldValue("voucherCode", "");
	}, [form]);

	// Recovery panel if order has already been created and user closed/pended Snap
	if (activeOrder) {
		return (
			<div className="mx-auto max-w-2xl space-y-6">
				<div className="border border-border bg-card p-6 sm:p-8 space-y-5">
					<div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
						<div className="space-y-1">
							<h1 className="font-display text-xl sm:text-2xl font-semibold tracking-tight text-foreground">
								Pesanan {activeOrder.orderNumber}
							</h1>
							<p className="text-xs text-muted-foreground">
								Stok pakaian Anda telah diamankan sementara menunggu
								penyelesaian pembayaran.
							</p>
						</div>
						<Badge variant="pending_payment">
							{snapStatus === "pending"
								? "Menunggu Pembayaran"
								: "Belum Dibayar"}
						</Badge>
					</div>

					{serverError && (
						<div
							role="alert"
							className="flex items-start gap-2.5 border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive"
						>
							<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
							<span>{serverError}</span>
						</div>
					)}

					<div className="grid gap-3 sm:grid-cols-2 border border-border bg-secondary/30 p-4 text-xs">
						<div className="space-y-1">
							<p className="text-[11px] uppercase tracking-wider text-muted-foreground">
								Total Tagihan
							</p>
							<p className="font-mono text-base font-semibold tabular-nums text-foreground">
								{formatIdr(activeOrder.grandTotalIdr)}
							</p>
						</div>
						<div className="space-y-1">
							<p className="text-[11px] uppercase tracking-wider text-muted-foreground">
								Batas Reservasi Stok
							</p>
							<p className="flex items-center gap-1.5 font-mono text-foreground">
								<Clock className="h-3.5 w-3.5 text-muted-foreground" />
								<span>
									{new Date(activeOrder.reservedUntil).toLocaleString("id-ID", {
										dateStyle: "medium",
										timeStyle: "short",
									})}
								</span>
							</p>
						</div>
					</div>

					<div className="flex flex-col sm:flex-row gap-3">
						{activeOrder.payment?.snapToken && (
							<Button
								type="button"
								disabled={
									midtransSnap.isPaying || retryPaymentMutation.isPending
								}
								onClick={() => void launchSnapModal(activeOrder)}
								className="h-11 flex-1 rounded-none text-xs uppercase tracking-widest"
							>
								{midtransSnap.isPaying ? (
									<Loader2 className="h-3.5 w-3.5 animate-spin" />
								) : (
									<CreditCard className="h-3.5 w-3.5 stroke-[1.5]" />
								)}
								<span>Buka Popup Pembayaran Snap</span>
							</Button>
						)}

						<Button
							type="button"
							variant="outline"
							disabled={retryPaymentMutation.isPending || midtransSnap.isPaying}
							onClick={() => void handleRetryPayment()}
							className="h-11 rounded-none text-xs uppercase tracking-wider"
						>
							{retryPaymentMutation.isPending ? (
								<Loader2 className="h-3.5 w-3.5 animate-spin" />
							) : (
								<RefreshCw className="h-3.5 w-3.5 stroke-[1.5]" />
							)}
							<span>Buat Token Baru</span>
						</Button>

						<Button
							asChild
							variant="outline"
							className="h-11 rounded-none text-xs uppercase tracking-wider"
						>
							<Link
								to="/orders/$orderId/success"
								params={{ orderId: activeOrder.id }}
								search={{ status: "pending" }}
							>
								Lihat Nota Pesanan
							</Link>
						</Button>
					</div>
				</div>
			</div>
		);
	}

	if (
		cartQuery.isLoading ||
		(cartItems.length === 0 && guestItems.length > 0)
	) {
		return (
			<div className="mx-auto max-w-3xl border border-border bg-card p-10 text-center space-y-3">
				<Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
				<p className="text-xs uppercase tracking-widest text-muted-foreground">
					Menyiapkan keranjang belanja Anda...
				</p>
			</div>
		);
	}

	if (cartItems.length === 0) {
		return (
			<div className="mx-auto max-w-lg border border-border bg-card p-8 sm:p-10 text-center space-y-4">
				<ShoppingBag className="mx-auto h-6 w-6 stroke-[1.25] text-muted-foreground" />
				<div className="space-y-1.5">
					<h1 className="font-display text-xl font-semibold tracking-tight text-foreground">
						Keranjang Belanja Kosong
					</h1>
					<p className="text-xs leading-relaxed text-muted-foreground">
						Tambahkan pakaian dari katalog Noctura terlebih dahulu sebelum
						melanjutkan ke checkout.
					</p>
				</div>
				<Button
					asChild
					className="h-10 rounded-none px-6 text-xs uppercase tracking-widest"
				>
					<Link to="/products" search={{}}>
						Jelajahi Koleksi
					</Link>
				</Button>
			</div>
		);
	}

	const isPendingSubmit =
		checkoutMutation.isPending ||
		createAddressMutation.isPending ||
		midtransSnap.isPaying;

	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				e.stopPropagation();
				void form.handleSubmit();
			}}
			noValidate
			className="space-y-8"
		>
			{/* Header */}
			<div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-border pb-5">
				<div className="space-y-1.5">
					<Link
						to="/products"
						search={{}}
						className="inline-flex items-center gap-1.5 text-xs uppercase tracking-wider text-muted-foreground hover:text-foreground transition-colors"
					>
						<ArrowLeft className="h-3.5 w-3.5 stroke-[1.5]" />
						<span>Kembali ke Katalog</span>
					</Link>
					<h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
						Checkout &amp; Pembayaran
					</h1>
				</div>
				<p className="text-xs text-muted-foreground">
					Masuk sebagai{" "}
					<span className="font-medium text-foreground">{user.email}</span>
				</p>
			</div>

			{serverError && (
				<div
					role="alert"
					className="flex items-start gap-2.5 border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive"
				>
					<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
					<div className="space-y-1">
						<p className="font-medium">{serverError}</p>
						{insufficientVariants.length > 0 && (
							<ul className="list-disc pl-4 space-y-0.5">
								{insufficientVariants.map((variant) => (
									<li key={variant.variantId}>
										{variant.productName ?? variant.sku ?? variant.variantId} (
										{variant.colorName} {variant.sizeLabel}) — diminta{" "}
										{variant.requestedQuantity}, tersedia{" "}
										{variant.availableQuantity}
									</li>
								))}
							</ul>
						)}
					</div>
				</div>
			)}

			<div className="grid gap-6 lg:grid-cols-12 items-start">
				{/* Left Column: Address, Shipping, Voucher, Notes */}
				<div className="space-y-6 lg:col-span-7">
					<AddressSelector
						form={form}
						addresses={addresses}
						isLoadingAddresses={addressesQuery.isLoading}
						onDestinationChange={setDestinationSubdistrictId}
					/>

					<ShippingCourierPicker
						form={form}
						destinationSubdistrictId={destinationSubdistrictId}
						items={quoteItems}
						onRateSelect={setSelectedRate}
						onQuoteLoaded={handleQuoteLoaded}
					/>

					{/* Voucher & Notes */}
					<section
						aria-labelledby="checkout-extras-heading"
						className="border border-border bg-card p-5 sm:p-6 space-y-5"
					>
						<div className="border-b border-border pb-4">
							<h2
								id="checkout-extras-heading"
								className="font-display text-base font-medium tracking-tight text-foreground"
							>
								Voucher &amp; Catatan Pesanan
							</h2>
						</div>

						<VoucherInput
							subtotalIdr={subtotalIdr}
							shippingCostIdr={selectedRate?.costIdr ?? 0}
							appliedVoucher={appliedVoucher}
							onApplyVoucher={handleApplyVoucher}
							onClearVoucher={handleClearVoucher}
							disabled={isPendingSubmit}
						/>

						<form.AppField name="customerNotes">
							{(field) => (
								<field.TextareaField
									id="checkout-customer-notes"
									label="Catatan Pengiriman (Opsional)"
									rows={3}
									placeholder="Contoh: Titipkan ke resepsionis lobi atau hubungi sebelum kurir tiba."
									description="Maksimal 500 karakter. Disimpan permanen pada detail pesanan."
									labelClassName="text-xs uppercase tracking-wider text-muted-foreground"
								/>
							)}
						</form.AppField>
					</section>
				</div>

				{/* Right Column: Order Summary & Submit */}
				<div className="lg:col-span-5">
					<OrderSummary
						form={form}
						items={cartItems}
						subtotalIdr={subtotalIdr}
						selectedRate={selectedRate}
						weightSummary={weightSummary}
						appliedVoucher={appliedVoucher}
						insufficientVariants={insufficientVariants}
						isPendingSubmit={isPendingSubmit}
						consents={checkoutConsents}
						onConsentsChange={(next) => {
							setCheckoutConsents(next);
							setConsentErrors({});
						}}
						consentErrors={consentErrors}
					/>
				</div>
			</div>
		</form>
	);
}
