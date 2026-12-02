import { formOptions } from "@tanstack/react-form";
import { z } from "zod";
import {
	formatFieldErrors,
	useAppForm,
	validateWithZodSchema,
	withForm,
} from "@/components/form";
import {
	type CheckoutInput,
	MAX_CHECKOUT_NOTES_LENGTH,
	shippingAddressInputSchema,
} from "@/shared/schemas/checkout";
import type { MandatoryConsentMapInput } from "@/shared/schemas/privacy";
import {
	courierCodeSchema,
	type SupportedCourier,
} from "@/shared/schemas/shipping";

export { formatFieldErrors };

export const checkoutNewAddressFormSchema = z.object({
	label: z.string().trim(),
	recipientName: z.string().trim(),
	recipientPhone: z.string().trim(),
	addressLine: z.string().trim(),
	rajaongkirSubdistrictId: z.number().int().nonnegative(),
	rajaongkirDistrictId: z.number().int().positive().optional(),
	provinceName: z.string().trim(),
	cityName: z.string().trim(),
	districtName: z.string().trim(),
	subdistrictName: z.string().trim(),
	postalCode: z.string().trim(),
	saveToAddressBook: z.boolean(),
});

export type CheckoutNewAddressValues = z.infer<
	typeof checkoutNewAddressFormSchema
>;

export const checkoutFormSchema = z
	.object({
		addressMode: z.enum(["saved", "new"]),
		addressId: z.string(),
		newAddress: checkoutNewAddressFormSchema,
		courierCode: z.string().trim(),
		courierService: z.string().trim(),
		voucherCode: z.string().trim(),
		customerNotes: z
			.string()
			.trim()
			.max(
				MAX_CHECKOUT_NOTES_LENGTH,
				`Catatan pesanan maksimal ${MAX_CHECKOUT_NOTES_LENGTH} karakter.`,
			),
	})
	.superRefine((data, ctx) => {
		if (data.addressMode === "saved") {
			if (!z.uuid().safeParse(data.addressId).success) {
				ctx.addIssue({
					code: "custom",
					path: ["addressId"],
					message: "Pilih alamat pengiriman terlebih dahulu.",
				});
			}
		} else {
			if (data.newAddress.saveToAddressBook && !data.newAddress.label.trim()) {
				ctx.addIssue({
					code: "custom",
					path: ["newAddress", "label"],
					message: "Label alamat wajib diisi (mis. Rumah atau Kantor).",
				});
			}

			const addressCheck = shippingAddressInputSchema.safeParse({
				recipientName: data.newAddress.recipientName,
				recipientPhone: data.newAddress.recipientPhone,
				addressLine: data.newAddress.addressLine,
				rajaongkirSubdistrictId: data.newAddress.rajaongkirSubdistrictId,
				...(data.newAddress.rajaongkirDistrictId !== undefined
					? { rajaongkirDistrictId: data.newAddress.rajaongkirDistrictId }
					: {}),
				provinceName: data.newAddress.provinceName,
				cityName: data.newAddress.cityName,
				districtName: data.newAddress.districtName,
				subdistrictName: data.newAddress.subdistrictName,
				postalCode: data.newAddress.postalCode,
			});

			if (!addressCheck.success) {
				for (const issue of addressCheck.error.issues) {
					ctx.addIssue({
						code: "custom",
						path: ["newAddress", ...issue.path],
						message: issue.message,
					});
				}
			}
		}

		if (!courierCodeSchema.safeParse(data.courierCode).success) {
			ctx.addIssue({
				code: "custom",
				path: ["courierCode"],
				message: "Pilih kurir dan layanan pengiriman.",
			});
		}

		if (!data.courierService.trim()) {
			ctx.addIssue({
				code: "custom",
				path: ["courierService"],
				message: "Pilih layanan kurir pengiriman.",
			});
		}
	});

export type CheckoutFormValues = z.infer<typeof checkoutFormSchema>;

export function createEmptyNewAddressValues(
	defaults?: Partial<CheckoutNewAddressValues>,
): CheckoutNewAddressValues {
	return {
		label: defaults?.label ?? "Rumah",
		recipientName: defaults?.recipientName ?? "",
		recipientPhone: defaults?.recipientPhone ?? "",
		addressLine: defaults?.addressLine ?? "",
		rajaongkirSubdistrictId: defaults?.rajaongkirSubdistrictId ?? 0,
		rajaongkirDistrictId: defaults?.rajaongkirDistrictId,
		provinceName: defaults?.provinceName ?? "",
		cityName: defaults?.cityName ?? "",
		districtName: defaults?.districtName ?? "",
		subdistrictName: defaults?.subdistrictName ?? "",
		postalCode: defaults?.postalCode ?? "",
		saveToAddressBook: defaults?.saveToAddressBook ?? true,
	};
}

export function createDefaultCheckoutFormValues(options?: {
	defaultAddressId?: string;
	hasSavedAddresses?: boolean;
	recipientName?: string;
	recipientPhone?: string;
}): CheckoutFormValues {
	const hasSaved = Boolean(
		options?.hasSavedAddresses && options?.defaultAddressId,
	);

	return {
		addressMode: hasSaved ? "saved" : "new",
		addressId: hasSaved ? (options?.defaultAddressId ?? "") : "",
		newAddress: createEmptyNewAddressValues({
			recipientName: options?.recipientName ?? "",
			recipientPhone: options?.recipientPhone ?? "",
		}),
		courierCode: "",
		courierService: "",
		voucherCode: "",
		customerNotes: "",
	};
}

export function validateCheckoutWithZod(value: CheckoutFormValues) {
	return validateWithZodSchema(
		checkoutFormSchema,
		value,
		"Lengkapi alamat pengiriman dan kurir terlebih dahulu.",
	);
}

export function buildCheckoutPayload(
	values: CheckoutFormValues,
	options?: {
		savedAddressId?: string;
		appliedVoucherCode?: string | null;
		consents?: MandatoryConsentMapInput;
	},
): CheckoutInput {
	const courierCode = values.courierCode
		.trim()
		.toLowerCase() as SupportedCourier;
	const courierService = values.courierService.trim();
	const trimmedNotes = values.customerNotes.trim();
	const resolvedVoucher = (options?.appliedVoucherCode ?? values.voucherCode)
		.trim()
		.toUpperCase();

	const basePayload: Omit<CheckoutInput, "addressId" | "shippingAddress"> = {
		courierCode,
		courierService,
		...(resolvedVoucher ? { voucherCode: resolvedVoucher } : {}),
		...(trimmedNotes ? { customerNotes: trimmedNotes } : {}),
		...(options?.consents ? { consents: options.consents } : {}),
	};

	if (options?.savedAddressId) {
		return {
			...basePayload,
			addressId: options.savedAddressId,
		};
	}

	if (values.addressMode === "saved") {
		return {
			...basePayload,
			addressId: values.addressId,
		};
	}

	return {
		...basePayload,
		shippingAddress: {
			recipientName: values.newAddress.recipientName.trim(),
			recipientPhone: values.newAddress.recipientPhone.trim(),
			addressLine: values.newAddress.addressLine.trim(),
			rajaongkirSubdistrictId: values.newAddress.rajaongkirSubdistrictId,
			...(values.newAddress.rajaongkirDistrictId !== undefined
				? { rajaongkirDistrictId: values.newAddress.rajaongkirDistrictId }
				: {}),
			provinceName: values.newAddress.provinceName.trim(),
			cityName: values.newAddress.cityName.trim(),
			districtName: values.newAddress.districtName.trim(),
			subdistrictName: values.newAddress.subdistrictName.trim(),
			postalCode: values.newAddress.postalCode.trim(),
		},
	};
}

export const checkoutFormOpts = formOptions({
	defaultValues: createDefaultCheckoutFormValues(),
	validators: {
		onSubmit: ({ value }) => validateCheckoutWithZod(value),
	},
});

export const useCheckoutAppForm = useAppForm;
export const withCheckoutForm = withForm;
