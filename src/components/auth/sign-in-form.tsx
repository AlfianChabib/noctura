import { AlertCircle, LogIn } from "lucide-react";
import { useState } from "react";
import { useAppForm } from "@/components/form";
import { authClient } from "@/lib/auth-client";
import { signInFormOpts, validateSignInWithZod } from "@/lib/forms/auth";
import { cn } from "@/lib/utils";

export interface SignInSuccessUser {
	id?: string;
	email?: string;
	name?: string | null;
	role?: string | null;
}

export interface SignInSuccessResult {
	user?: SignInSuccessUser | null;
}

export interface SignInFormProps {
	idPrefix?: string;
	submitLabel?: string;
	pendingLabel?: string;
	submitClassName?: string;
	onSuccess?: (result: SignInSuccessResult) => void | Promise<void>;
}

export function SignInForm({
	idPrefix = "sign-in",
	submitLabel = "Sign In",
	pendingLabel = "Signing in...",
	submitClassName,
	onSuccess,
}: SignInFormProps) {
	const [serverError, setServerError] = useState<string | null>(null);

	const form = useAppForm({
		...signInFormOpts,
		validators: {
			onSubmit: ({ value }) => validateSignInWithZod(value),
		},
		onSubmit: async ({ value }) => {
			setServerError(null);
			try {
				const res = await authClient.signIn.email({
					email: value.email.trim(),
					password: value.password,
				});

				if (res.error) {
					setServerError(
						res.error.message ||
							"Failed to sign in. Please verify your credentials.",
					);
					return;
				}

				let signedInUser: SignInSuccessUser | null = res.data?.user ?? null;
				if (signedInUser?.role == null) {
					const sessionRes = await authClient.getSession();
					signedInUser = sessionRes.data?.user ?? signedInUser;
				}

				await onSuccess?.({ user: signedInUser });
			} catch (err: unknown) {
				setServerError(
					err instanceof Error ? err.message : "An unexpected error occurred.",
				);
			}
		},
	});

	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				e.stopPropagation();
				void form.handleSubmit();
			}}
			noValidate
			className="space-y-4"
		>
			{serverError && (
				<div
					role="alert"
					className="flex items-start gap-2.5 border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
				>
					<AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
					<span>{serverError}</span>
				</div>
			)}

			<form.AppField name="email">
				{(field) => (
					<field.InputField
						id={`${idPrefix}-email`}
						type="email"
						label="Email Address"
						autoComplete="email"
						placeholder="client@noctura.com"
						labelClassName="text-xs uppercase tracking-wider text-muted-foreground"
						inputClassName="rounded-none font-sans text-sm"
					/>
				)}
			</form.AppField>

			<form.AppField name="password">
				{(field) => (
					<field.InputField
						id={`${idPrefix}-password`}
						type="password"
						label="Password"
						autoComplete="current-password"
						placeholder="••••••••"
						labelClassName="text-xs uppercase tracking-wider text-muted-foreground"
						inputClassName="rounded-none font-sans text-sm"
					/>
				)}
			</form.AppField>

			<form.AppForm>
				<form.Subscribe selector={(state) => state.isSubmitting}>
					{(isSubmitting) => (
						<form.SubmitButton
							icon={<LogIn className="h-3.5 w-3.5 stroke-[1.5]" />}
							className={cn(
								"h-11 w-full rounded-none text-xs uppercase tracking-widest",
								submitClassName,
							)}
						>
							{isSubmitting ? pendingLabel : submitLabel}
						</form.SubmitButton>
					)}
				</form.Subscribe>
			</form.AppForm>
		</form>
	);
}
