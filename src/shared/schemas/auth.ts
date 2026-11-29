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
