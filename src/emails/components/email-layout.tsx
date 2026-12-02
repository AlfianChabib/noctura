import type { ReactNode } from "react";
import {
	Body,
	Button,
	Column,
	Container,
	Head,
	Hr,
	Html,
	Link,
	Preview,
	Row,
	Section,
	Tailwind,
	Text,
} from "react-email";
import { nocturaEmailTailwindConfig } from "../tailwind.config";

export const DEFAULT_APP_BASE_URL = "https://noctura.yannn.fun";
export const NOCTURA_SUPPORT_EMAIL = "support@yannn.fun";
export const NOCTURA_OFFICE_ADDRESS =
	"PT Noctura Busana Indonesia · Jl. Senopati No. 88, Kebayoran Baru, Jakarta Selatan 12190, Indonesia";

export type EmailBadgeTone = "neutral" | "success" | "warning" | "danger";

const BADGE_TONE_CLASSES: Record<EmailBadgeTone, string> = {
	neutral:
		"bg-status-neutral-bg text-status-neutral-fg border-status-neutral-border",
	success:
		"bg-status-success-bg text-status-success-fg border-status-success-border",
	warning:
		"bg-status-warning-bg text-status-warning-fg border-status-warning-border",
	danger:
		"bg-status-danger-bg text-status-danger-fg border-status-danger-border",
};

const IDR_FORMATTER = new Intl.NumberFormat("id-ID", {
	style: "currency",
	currency: "IDR",
	maximumFractionDigits: 0,
});

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	dateStyle: "long",
	timeStyle: "short",
	timeZone: "Asia/Jakarta",
});

export function formatEmailIdr(amount: number): string {
	return IDR_FORMATTER.format(amount);
}

export function formatEmailDateTime(isoOrDate: string | Date): string {
	const parsed =
		typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
	if (Number.isNaN(parsed.getTime())) {
		return String(isoOrDate);
	}
	return `${DATE_TIME_FORMATTER.format(parsed)} WIB`;
}

export function normalizeBaseUrl(baseUrl?: string): string {
	const raw = baseUrl?.trim() || DEFAULT_APP_BASE_URL;
	return raw.endsWith("/") ? raw.slice(0, -1) : raw;
}

export interface NocturaEmailLayoutProps {
	documentTitle: string;
	previewText: string;
	categoryLabel: string;
	appBaseUrl?: string;
	children: ReactNode;
}

/**
 * Shared monochrome editorial layout for all Noctura transactional emails.
 */
export function NocturaEmailLayout({
	documentTitle,
	previewText,
	categoryLabel,
	appBaseUrl,
	children,
}: NocturaEmailLayoutProps) {
	const resolvedBaseUrl = normalizeBaseUrl(appBaseUrl);
	const privacyUrl = `${resolvedBaseUrl}/privacy`;

	return (
		<Html lang="id" dir="ltr">
			<Tailwind config={nocturaEmailTailwindConfig}>
				<Head>
					<title>{documentTitle}</title>
				</Head>
				<Body
					lang="id"
					dir="ltr"
					className="bg-brand-canvas font-sans m-0 py-8 px-3 text-brand-body"
				>
					<Preview useTitleTag={false}>{previewText}</Preview>
					<Container
						lang="id"
						dir="ltr"
						className="mx-auto max-w-150 bg-brand-surface border border-solid border-brand-border"
					>
						{/* Monochrome Editorial Header */}
						<Section className="px-6 pt-7 pb-5 border-none border-b border-brand-ink">
							<Row>
								<Column>
									<Text className="m-0 text-xl font-bold tracking-[0.26em] text-brand-ink uppercase">
										NOCTURA
									</Text>
									<Text className="m-0 mt-1 text-[11px] tracking-[0.16em] text-brand-muted uppercase">
										Modern Architectural Wardrobe
									</Text>
								</Column>
								<Column className="text-right align-bottom">
									<Text className="m-0 text-[11px] font-semibold tracking-[0.12em] text-brand-muted uppercase">
										{categoryLabel}
									</Text>
								</Column>
							</Row>
						</Section>

						{/* Main Transactional Content */}
						<Section className="px-6 py-7">{children}</Section>

						{/* Compliance Footer (CAN-SPAM & UU PDP) */}
						<Section className="px-6 py-6 bg-brand-subtle border-none border-t border-brand-border">
							<Text className="m-0 text-xs font-semibold text-brand-ink">
								Noctura Digital Storefront
							</Text>
							<Text className="m-0 mt-1.5 text-xs leading-5 text-brand-muted">
								{NOCTURA_OFFICE_ADDRESS}
							</Text>
							<Text className="m-0 mt-2 text-xs leading-5 text-brand-muted">
								Email transaksional ini dikirim otomatis terkait aktivitas akun,
								pesanan, atau hak subjek data Anda sesuai{" "}
								<strong>UU PDP No. 27 Tahun 2022</strong> dan{" "}
								<strong>PP No. 33 Tahun 2026</strong>.
							</Text>
							<Hr className="border-solid border-brand-border my-4" />
							<Text className="m-0 text-xs leading-5 text-brand-muted">
								<Link
									href={privacyUrl}
									className="text-brand-ink underline font-medium"
								>
									Kebijakan &amp; Pusat Privasi Noctura
								</Link>
								{"  ·  "}
								<Link
									href={`mailto:${NOCTURA_SUPPORT_EMAIL}`}
									className="text-brand-ink underline font-medium"
								>
									Hubungi Dukungan Noctura
								</Link>
							</Text>
							<Text className="m-0 mt-2 text-[11px] text-brand-muted">
								&copy; 2026 PT Noctura Busana Indonesia. Seluruh hak cipta
								dilindungi.
							</Text>
						</Section>
					</Container>
				</Body>
			</Tailwind>
		</Html>
	);
}

export function EmailStatusBadge({
	label,
	tone = "neutral",
}: {
	label: string;
	tone?: EmailBadgeTone;
}) {
	return (
		<Text
			className={`inline-block m-0 px-3 py-1 text-xs font-semibold tracking-wider uppercase border border-solid ${BADGE_TONE_CLASSES[tone]}`}
		>
			{label}
		</Text>
	);
}

export function EmailActionButton({
	href,
	label,
}: {
	href: string;
	label: string;
}) {
	return (
		<Button
			href={href}
			className="bg-brand-ink text-brand-surface px-6 py-3.5 text-sm font-semibold tracking-wider uppercase text-center block no-underline box-border rounded-none"
		>
			{label}
		</Button>
	);
}

export function EmailKeyValueRow({
	label,
	value,
	isStrong = false,
}: {
	label: string;
	value: string;
	isStrong?: boolean;
}) {
	return (
		<Row className="py-1">
			<Column className="w-1/2 align-top">
				<Text className="m-0 text-xs text-brand-muted leading-5">{label}</Text>
			</Column>
			<Column className="w-1/2 text-right align-top">
				<Text
					className={`m-0 text-sm leading-5 ${
						isStrong
							? "font-bold text-brand-ink"
							: "font-medium text-brand-body"
					}`}
				>
					{value}
				</Text>
			</Column>
		</Row>
	);
}
