import { formOptions } from "@tanstack/react-form";
import { validateWithZodSchema } from "@/lib/forms/validation";
import { type SignInInput, signInInputSchema } from "@/shared/schemas/auth";

export type SignInFormValues = SignInInput;

export function createEmptySignInFormValues(): SignInFormValues {
	return {
		email: "",
		password: "",
	};
}

export function validateSignInWithZod(value: SignInFormValues) {
	return validateWithZodSchema(
		signInInputSchema,
		value,
		"Please verify your email and password.",
	);
}

export const signInFormOpts = formOptions({
	defaultValues: createEmptySignInFormValues(),
	validators: {
		onSubmit: ({ value }) => validateSignInWithZod(value),
	},
});
