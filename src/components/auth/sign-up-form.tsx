import { AlertCircle, CheckCircle2, UserPlus } from "lucide-react";
import { useState } from "react";
import { ConsentCheckboxes } from "@/components/privacy/consent-checkboxes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";
import {
	type ConsentValuesState,
	createInitialConsentValues,
	toMandatoryConsentPayload,
} from "@/lib/privacy/consents";
import { cn } from "@/lib/utils";
import { signUpInputSchema } from "@/shared/schemas/auth";
import {
	ACTIVE_PRIVACY_POLICY_VERSION,
	type ConsentType,
	REGISTRATION_CONSENTS_HEADER,
	registrationConsentsSchema,
} from "@/shared/schemas/privacy";

export interface SignUpFormProps {
	idPrefix?: string;
	submitClassName?: string;
	onSuccess?: () => void | Promise<void>;
}

export function SignUpForm({
	idPrefix = "sign-up",
	submitClassName,
	onSuccess,
}: SignUpFormProps) {
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [phone, setPhone] = useState("");
	const [password, setPassword] = useState("");
	const [consents, setConsents] = useState<ConsentValuesState>(() =>
		createInitialConsentValues(),
	);
	const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
	const [consentErrors, setConsentErrors] = useState<
		Partial<Record<ConsentType, string>>
	>({});
	const [serverError, setServerError] = useState<string | null>(null);
	const [verificationSent, setVerificationSent] = useState(false);
	const [isSubmitting, setIsSubmitting] = useState(false);

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		e.stopPropagation();
		setServerError(null);

		const accountParsed = signUpInputSchema.safeParse({
			name,
			email,
			phone,
			password,
		});
		const consentPayload = toMandatoryConsentPayload(
			consents,
			ACTIVE_PRIVACY_POLICY_VERSION,
		);
		const consentsParsed = registrationConsentsSchema.safeParse(consentPayload);

		const nextFieldErrors: Record<string, string> = {};
		if (!accountParsed.success) {
			for (const issue of accountParsed.error.issues) {
				const key = String(issue.path[0] ?? "form");
				if (!nextFieldErrors[key]) nextFieldErrors[key] = issue.message;
			}
		}

		const nextConsentErrors: Partial<Record<ConsentType, string>> = {};
		if (!consentsParsed.success) {
			for (const issue of consentsParsed.error.issues) {
				const key = String(issue.path[0] ?? "") as ConsentType;
				if (!nextConsentErrors[key]) nextConsentErrors[key] = issue.message;
			}
		}

		setFieldErrors(nextFieldErrors);
		setConsentErrors(nextConsentErrors);

		if (!accountParsed.success || !consentsParsed.success) {
			return;
		}

		setIsSubmitting(true);
		try {
			const res = await authClient.signUp.email(
				{
					name: accountParsed.data.name,
					email: accountParsed.data.email,
					password: accountParsed.data.password,
					...(accountParsed.data.phone
						? { phone: accountParsed.data.phone }
						: {}),
				},
				{
					headers: {
						[REGISTRATION_CONSENTS_HEADER]: JSON.stringify(consentsParsed.data),
					},
				},
			);

			if (res.error) {
				setServerError(
					res.error.message || "Pendaftaran gagal. Periksa kembali data Anda.",
				);
				return;
			}

			setVerificationSent(true);
			await onSuccess?.();
		} catch (err: unknown) {
			setServerError(
				err instanceof Error
					? err.message
					: "Terjadi kesalahan saat mendaftarkan akun.",
			);
		} finally {
			setIsSubmitting(false);
		}
	};

	if (verificationSent) {
		return (
			<div className="border border-emerald-600/30 bg-emerald-500/5 p-4 space-y-2 text-xs">
				<div className="flex items-center gap-2 font-medium text-emerald-700 dark:text-emerald-400">
					<CheckCircle2 className="h-4 w-4 shrink-0" />
					<span>Akun berhasil dibuat &amp; persetujuan UU PDP tercatat</span>
				</div>
				<p className="text-muted-foreground leading-relaxed">
					Tautan verifikasi email telah dikirim ke{" "}
					<span className="font-mono text-foreground">{email}</span>. Silakan
					verifikasi email Anda sebelum masuk.
				</p>
			</div>
		);
	}

	return (
		<form
			onSubmit={(e) => void handleSubmit(e)}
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

			<div className="space-y-1.5">
				<Label
					htmlFor={`${idPrefix}-name`}
					className="text-xs uppercase tracking-wider text-muted-foreground"
				>
					Full Name
				</Label>
				<Input
					id={`${idPrefix}-name`}
					type="text"
					autoComplete="name"
					placeholder="Alya Kusuma"
					value={name}
					onChange={(e) => setName(e.target.value)}
					className="rounded-none font-sans text-sm"
				/>
				{fieldErrors.name && (
					<p className="text-xs text-destructive">{fieldErrors.name}</p>
				)}
			</div>

			<div className="space-y-1.5">
				<Label
					htmlFor={`${idPrefix}-email`}
					className="text-xs uppercase tracking-wider text-muted-foreground"
				>
					Email Address
				</Label>
				<Input
					id={`${idPrefix}-email`}
					type="email"
					autoComplete="email"
					placeholder="client@noctura.com"
					value={email}
					onChange={(e) => setEmail(e.target.value)}
					className="rounded-none font-sans text-sm"
				/>
				{fieldErrors.email && (
					<p className="text-xs text-destructive">{fieldErrors.email}</p>
				)}
			</div>

			<div className="space-y-1.5">
				<Label
					htmlFor={`${idPrefix}-phone`}
					className="text-xs uppercase tracking-wider text-muted-foreground"
				>
					Phone / WhatsApp (Optional)
				</Label>
				<Input
					id={`${idPrefix}-phone`}
					type="tel"
					autoComplete="tel"
					placeholder="081234567890"
					value={phone}
					onChange={(e) => setPhone(e.target.value)}
					className="rounded-none font-sans text-sm"
				/>
				{fieldErrors.phone && (
					<p className="text-xs text-destructive">{fieldErrors.phone}</p>
				)}
			</div>

			<div className="space-y-1.5">
				<Label
					htmlFor={`${idPrefix}-password`}
					className="text-xs uppercase tracking-wider text-muted-foreground"
				>
					Password
				</Label>
				<Input
					id={`${idPrefix}-password`}
					type="password"
					autoComplete="new-password"
					placeholder="••••••••"
					value={password}
					onChange={(e) => setPassword(e.target.value)}
					className="rounded-none font-sans text-sm"
				/>
				{fieldErrors.password && (
					<p className="text-xs text-destructive">{fieldErrors.password}</p>
				)}
			</div>

			<ConsentCheckboxes
				mode="registration"
				idPrefix={`${idPrefix}-consents`}
				values={consents}
				onChange={(next) => {
					setConsents(next);
					setConsentErrors({});
				}}
				errors={consentErrors}
				disabled={isSubmitting}
			/>

			<Button
				type="submit"
				disabled={isSubmitting}
				className={cn(
					"h-11 w-full rounded-none text-xs uppercase tracking-widest",
					submitClassName,
				)}
			>
				<UserPlus className="h-3.5 w-3.5 stroke-[1.5]" />
				<span>{isSubmitting ? "Creating Account..." : "Create Account"}</span>
			</Button>
		</form>
	);
}
