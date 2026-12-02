import { Heading, Hr, Section, Text } from "react-email";
import {
	EmailActionButton,
	EmailStatusBadge,
	NocturaEmailLayout,
} from "./components/email-layout";

export type VerificationEmailMode = "email_verification" | "password_reset";

export interface VerificationEmailProps {
	recipientName: string;
	email: string;
	mode: VerificationEmailMode;
	actionUrl: string;
	expiresInMinutes?: number;
	appBaseUrl?: string;
}

const VERIFICATION_COPY_BY_MODE: Record<
	VerificationEmailMode,
	{
		categoryLabel: string;
		badgeLabel: string;
		documentTitle: string;
		previewText: string;
		heading: string;
		intro: string;
		ctaLabel: string;
		securityNote: string;
	}
> = {
	email_verification: {
		categoryLabel: "Verifikasi Akun",
		badgeLabel: "Verifikasi Email",
		documentTitle: "Verifikasi Alamat Email Akun Anda — Noctura",
		previewText:
			"Konfirmasi alamat email Anda untuk mengaktifkan akun Noctura.",
		heading: "Verifikasi Alamat Email Anda",
		intro:
			"Terima kasih telah mendaftar di Noctura. Konfirmasikan alamat email Anda agar akun dapat digunakan untuk berbelanja, melacak pesanan, dan mengelola preferensi privasi.",
		ctaLabel: "Verifikasi Alamat Email",
		securityNote:
			"Jika Anda tidak merasa membuat akun di Noctura, abaikan email ini. Akun tidak akan aktif sebelum tautan verifikasi dikonfirmasi.",
	},
	password_reset: {
		categoryLabel: "Keamanan Akun",
		badgeLabel: "Reset Kata Sandi",
		documentTitle: "Permintaan Atur Ulang Kata Sandi — Noctura",
		previewText:
			"Tautan aman untuk mengatur ulang kata sandi akun Noctura Anda.",
		heading: "Atur Ulang Kata Sandi Anda",
		intro:
			"Kami menerima permintaan untuk mengatur ulang kata sandi akun Noctura yang terdaftar pada alamat email di bawah ini. Gunakan tombol berikut untuk membuat kata sandi baru.",
		ctaLabel: "Atur Ulang Kata Sandi",
		securityNote:
			"Jika Anda tidak mengajukan permintaan atur ulang kata sandi, abaikan email ini. Kata sandi Anda saat ini tetap aman dan tidak berubah.",
	},
};

export function VerificationEmail({
	recipientName = "Pelanggan Noctura",
	email = "pelanggan@noctura.id",
	mode = "email_verification",
	actionUrl = "https://noctura.yannn.fun/auth/login",
	expiresInMinutes = 60,
	appBaseUrl,
}: VerificationEmailProps) {
	const copy =
		VERIFICATION_COPY_BY_MODE[mode] ??
		VERIFICATION_COPY_BY_MODE.email_verification;

	return (
		<NocturaEmailLayout
			documentTitle={copy.documentTitle}
			previewText={`${copy.previewText} Berlaku ${expiresInMinutes} menit.`}
			categoryLabel={copy.categoryLabel}
			appBaseUrl={appBaseUrl}
		>
			<EmailStatusBadge label={copy.badgeLabel} tone="neutral" />

			<Heading
				as="h1"
				className="m-0 mt-4 text-2xl font-bold tracking-tight text-brand-ink leading-8"
			>
				{copy.heading}
			</Heading>

			<Text className="m-0 mt-4 text-base leading-6 text-brand-body">
				Halo {recipientName},
			</Text>

			<Text className="m-0 mt-3 text-base leading-6 text-brand-body">
				{copy.intro}
			</Text>

			<Section className="mt-5 p-4 bg-brand-subtle border border-solid border-brand-border">
				<Text className="m-0 text-xs font-semibold tracking-wider uppercase text-brand-muted">
					Akun Terkait
				</Text>
				<Text className="m-0 mt-1 text-sm font-semibold text-brand-ink">
					{email}
				</Text>
				<Text className="m-0 mt-2 text-xs text-brand-body">
					Batas waktu berlaku tautan: <strong>{expiresInMinutes} menit</strong>{" "}
					(hanya berlaku untuk satu kali penggunaan).
				</Text>
			</Section>

			<Section className="mt-6 mb-6">
				<EmailActionButton href={actionUrl} label={copy.ctaLabel} />
			</Section>

			<Heading
				as="h2"
				className="m-0 mt-6 text-sm font-bold uppercase tracking-wider text-brand-ink"
			>
				Tautan Cadangan &amp; Keamanan
			</Heading>

			<Text className="m-0 mt-2 text-xs leading-5 text-brand-muted">
				Apabila tombol di atas tidak merespons pada aplikasi email Anda, salin
				dan tempel alamat berikut ke peramban:
			</Text>

			<Text className="m-0 mt-2 p-3 bg-brand-subtle border border-solid border-brand-border font-mono text-xs text-brand-body break-all">
				{actionUrl}
			</Text>

			<Hr className="border-solid border-brand-border my-6" />

			<Text className="m-0 text-xs leading-5 text-brand-muted">
				{copy.securityNote}
			</Text>
		</NocturaEmailLayout>
	);
}

VerificationEmail.PreviewProps = {
	recipientName: "Nadia Kusuma",
	email: "nadia.kusuma@example.id",
	mode: "email_verification",
	actionUrl:
		"https://noctura.yannn.fun/api/auth/verify-email?token=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
	expiresInMinutes: 60,
	appBaseUrl: "https://noctura.yannn.fun",
} satisfies VerificationEmailProps;

export default VerificationEmail;
