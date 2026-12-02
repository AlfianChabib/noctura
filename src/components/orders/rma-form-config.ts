import { formOptions } from "@tanstack/react-form";
import {
	formatFieldErrors,
	useAppForm,
	validateWithZodSchema,
} from "@/components/form";
import {
	type ManualBankAccountInput,
	manualBankAccountSchema,
} from "@/shared/schemas/refunds";
import {
	type CreateRmaRequestInput,
	createRmaRequestSchema,
	type ShipBackRmaInput,
	shipBackRmaSchema,
} from "@/shared/schemas/returns";

export type RmaRequestFormValues = CreateRmaRequestInput;
export type ShipBackFormValues = ShipBackRmaInput;
export type ManualBankFormValues = ManualBankAccountInput;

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

export function createEmptyManualBankFormValues(
	initial?: Partial<ManualBankFormValues>,
): ManualBankFormValues {
	return {
		bankName: initial?.bankName ?? "BCA",
		accountNumber: initial?.accountNumber ?? "",
		accountHolderName: initial?.accountHolderName ?? "",
	};
}

export function validateManualBankWithZod(value: ManualBankFormValues) {
	return validateWithZodSchema(
		manualBankAccountSchema,
		value,
		"Periksa kembali data rekening bank tujuan.",
	);
}

export const manualBankFormOpts = formOptions({
	defaultValues: createEmptyManualBankFormValues(),
	validators: {
		onSubmit: ({ value }) => validateManualBankWithZod(value),
	},
});

export const useRmaAppForm = useAppForm;
