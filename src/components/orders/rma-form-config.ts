import { formOptions } from "@tanstack/react-form";
import {
	formatFieldErrors,
	useAppForm,
	validateWithZodSchema,
} from "@/components/form";
import {
	type CreateRmaRequestInput,
	createRmaRequestSchema,
	type ShipBackRmaInput,
	shipBackRmaSchema,
} from "@/shared/schemas/returns";

export type RmaRequestFormValues = CreateRmaRequestInput;
export type ShipBackFormValues = ShipBackRmaInput;

export { formatFieldErrors };

export function createEmptyRmaFormValues(
	defaultOrderItemId = "",
): RmaRequestFormValues {
	return {
		orderItemId: defaultOrderItemId,
		requestType: "size_exchange",
		reasonCode: "size_too_small",
		reasonDetail: "",
		replacementVariantId: null,
		evidenceUrls: [],
	};
}

export function validateRmaWithZod(value: RmaRequestFormValues) {
	return validateWithZodSchema(
		createRmaRequestSchema,
		value,
		"Periksa kembali formulir pengajuan retur.",
	);
}

export const rmaFormOpts = formOptions({
	defaultValues: createEmptyRmaFormValues(),
	validators: {
		onSubmit: ({ value }) => validateRmaWithZod(value),
	},
});

export function createEmptyShipBackFormValues(
	defaultCourier = "jne",
): ShipBackFormValues {
	return {
		returnCourier: defaultCourier,
		returnAwb: "",
	};
}

export function validateShipBackWithZod(value: ShipBackFormValues) {
	return validateWithZodSchema(
		shipBackRmaSchema,
		value,
		"Periksa kembali kurir dan nomor resi pengiriman balik.",
	);
}

export const shipBackFormOpts = formOptions({
	defaultValues: createEmptyShipBackFormValues(),
	validators: {
		onSubmit: ({ value }) => validateShipBackWithZod(value),
	},
});

export const useRmaAppForm = useAppForm;
