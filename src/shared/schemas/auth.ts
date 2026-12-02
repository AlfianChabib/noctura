import { z } from "zod";

export const signInInputSchema = z.object({
	email: z
		.string()
		.trim()
		.min(1, "Email address is required.")
		.pipe(z.email({ error: "Please enter a valid email address." })),
	password: z.string().min(1, "Password is required."),
});

export type SignInInput = z.infer<typeof signInInputSchema>;

export const signUpInputSchema = z.object({
	name: z
		.string()
		.trim()
		.min(2, "Full name must be at least 2 characters.")
		.max(120, "Full name must be at most 120 characters."),
	email: z
		.string()
		.trim()
		.min(1, "Email address is required.")
		.pipe(z.email({ error: "Please enter a valid email address." })),
	phone: z
		.string()
		.trim()
		.max(20, "Phone number must be at most 20 characters.")
		.refine(
			(val) => val.length === 0 || val.length >= 8,
			"Phone number must be at least 8 digits if provided.",
		),
	password: z
		.string()
		.min(8, "Password must be at least 8 characters.")
		.max(128, "Password must be at most 128 characters."),
});

export type SignUpInput = z.infer<typeof signUpInputSchema>;
