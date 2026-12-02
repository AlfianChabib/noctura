import { Column, Heading, Hr, Row, Section, Text } from "react-email";
import {
	EmailActionButton,
	type EmailBadgeTone,
	EmailStatusBadge,
	formatEmailDateTime,
	NocturaEmailLayout,
} from "./components/email-layout";

export type DsrEmailRequestType =
	| "access"
	| "rectification"
	| "erasure"
	| "withdraw_consent"
	| "restriction"
	| "portability";

export type DsrEmailStatus =
	| "submitted"
	| "verifying"
	| "in_progress"
	| "completed"
	| "rejected";

export interface DsrNotificationEmailProps {
	customerName: string;
	ticketId: string;
	requestType: DsrEmailRequestType;
	status: DsrEmailStatus;
	submittedAt: string;
	slaDeadlineAt: string;
	slaHours?: number;
	resolutionNotes?: string;
	privacyCenterUrl: string;
	appBaseUrl?: string;
}

const DSR_REQUEST_TYPE_LABELS: Record<DsrEmailRequestType, string> = {
	access: "Akses Data Pribadi (Pasal 6 UU PDP)",
	rectification: "Koreksi & Pemutakhiran Data (Pasal 7 UU PDP)",
	erasure: "Penghapusan / Pseudonimisasi Data (Pasal 8 UU PDP)",
	withdraw_consent: "Penarikan Persetujuan Pemrosesan (Pasal 9 UU PDP)",
	restriction: "Pembatasan Pemrosesan Data (Pasal 11 UU PDP)",
	portability: "Portabilitas Data Terenkripsi (Pasal 13 UU PDP)",
};

const DSR_STATUS_META: Record<
	DsrEmailStatus,
	{
		badgeLabel: string;
		tone: EmailBadgeTone;
		heading: string;
		summary: string;
	}
> = {
	submitted: {
		badgeLabel: "Tiket Diterima",
		tone: "neutral",
		heading: "Tanda Terima Permohonan Hak Subjek Data",
		summary:
			"Permohonan hak subjek data pribadi Anda telah tercatat secara resmi di sistem kepatuhan UU PDP Noctura dan dijadwalkan untuk ditindaklanjuti dalam batas waktu SLA 3×24 jam kalender.",
	},
	verifying: {
		badgeLabel: "Verifikasi Identitas",
		tone: "warning",
		heading: "Verifikasi Permohonan Hak Subjek Data",
		summary:
			"Tim Perlindungan Data Noctura sedang memverifikasi keabsahan permintaan Anda sebelum mengeksekusi perubahan pada catatan data pribadi.",
	},
	in_progress: {
		badgeLabel: "Sedang Diproses",
		tone: "warning",
		heading: "Permohonan Hak Subjek Data Sedang Diproses",
		summary:
			"Tim kami sedang memproses permohonan Anda sesuai ketentuan UU PDP No. 27 Tahun 2022 dan PP No. 33 Tahun 2026.",
	},
	completed: {
		badgeLabel: "Selesai Dipenuhi",
		tone: "success",
		heading: "Permohonan Hak Subjek Data Telah Dipenuhi",
		summary:
			"Permohonan hak subjek data pribadi Anda telah selesai diproses. Arsip transaksi perpajakan yang diwajibkan hukum tetap dipertahankan secara terpisah sesuai UU KUP Pasal 28 ayat 11.",
	},
	rejected: {
		badgeLabel: "Permohonan Ditolak",
		tone: "danger",
		heading: "Pembaruan Status Permohonan Hak Subjek Data",
		summary:
			"Permohonan hak subjek data Anda belum dapat dipenuhi sesuai pengecualian kewajiban hukum yang berlaku. Silakan lihat catatan penjelasan resmi di bawah ini.",
	},
};

export function DsrNotificationEmail({
	customerName = "Pelanggan Noctura",
	ticketId = "DSR-000000-0000",
	requestType = "access",
	status = "submitted",
	submittedAt = "2026-12-02T10:00:00.000Z",
	slaDeadlineAt = "2026-12-05T10:00:00.000Z",
	slaHours = 72,
	resolutionNotes,
	privacyCenterUrl = "https://noctura.yannn.fun/privacy",
	appBaseUrl,
}: DsrNotificationEmailProps) {
	const meta = DSR_STATUS_META[status] ?? DSR_STATUS_META.submitted;
	const requestTypeLabel =
		DSR_REQUEST_TYPE_LABELS[requestType] ?? DSR_REQUEST_TYPE_LABELS.access;

	return (
		<NocturaEmailLayout
			documentTitle={`Tanda Terima DSR ${ticketId} — Kepatuhan UU PDP Noctura`}
			previewText={`Tiket DSR ${ticketId}: ${meta.badgeLabel} · Batas SLA ${formatEmailDateTime(slaDeadlineAt)}.`}
			categoryLabel="Kepatuhan UU PDP"
			appBaseUrl={appBaseUrl}
		>
			<EmailStatusBadge label={meta.badgeLabel} tone={meta.tone} />

			<Heading
				as="h1"
				className="m-0 mt-4 text-2xl font-bold tracking-tight text-brand-ink leading-8"
			>
				{meta.heading}
			</Heading>

			<Text className="m-0 mt-4 text-base leading-6 text-brand-body">
				Halo {customerName},
			</Text>

			<Text className="m-0 mt-2 text-base leading-6 text-brand-body">
				{meta.summary}
			</Text>

			{/* Detail Tiket DSR */}
			<Section className="mt-5 p-4 bg-brand-subtle border border-solid border-brand-border">
				<Row>
					<Column className="w-1/2 align-top pr-2">
						<Text className="m-0 text-[11px] font-semibold uppercase tracking-wider text-brand-muted">
							ID Tiket DSR
						</Text>
						<Text className="m-0 mt-1 font-mono text-xs font-bold text-brand-ink break-all">
							{ticketId}
						</Text>
					</Column>
					<Column className="w-1/2 align-top pl-2">
						<Text className="m-0 text-[11px] font-semibold uppercase tracking-wider text-brand-muted">
							Waktu Pengajuan
						</Text>
						<Text className="m-0 mt-1 text-xs text-brand-body">
							{formatEmailDateTime(submittedAt)}
						</Text>
					</Column>
				</Row>
				<Hr className="border-solid border-brand-border my-3" />
				<Text className="m-0 text-[11px] font-semibold uppercase tracking-wider text-brand-muted">
					Jenis Hak Subjek Data
				</Text>
				<Text className="m-0 mt-1 text-sm font-semibold text-brand-ink">
					{requestTypeLabel}
				</Text>
			</Section>

			{/* Stempel Batas Waktu SLA 72 Jam Kalender */}
			<Section className="mt-4 p-4 bg-status-warning-bg border border-solid border-status-warning-border">
				<Heading
					as="h2"
					className="m-0 text-xs font-bold uppercase tracking-wider text-status-warning-fg"
				>
					Stempel Batas Waktu SLA ({slaHours} Jam Kalender / 3×24 Jam)
				</Heading>
				<Text className="m-0 mt-1.5 font-mono text-sm font-bold text-status-warning-fg">
					Maksimal Penyelesaian: {formatEmailDateTime(slaDeadlineAt)}
				</Text>
				<Text className="m-0 mt-1.5 text-xs leading-5 text-status-warning-fg">
					Sesuai mandat PP No. 33 Tahun 2026 (aturan pelaksana UU PDP No. 27
					Tahun 2022), permohonan ini dipantau otomatis dengan eskalasi 24 jam
					sebelum tenggat waktu berakhir.
				</Text>
			</Section>

			{resolutionNotes && (
				<Section className="mt-4 p-4 bg-brand-subtle border-none border-l-4 border-l-brand-ink">
					<Heading
						as="h2"
						className="m-0 text-xs font-bold uppercase tracking-wider text-brand-ink"
					>
						Catatan Penyelesaian
					</Heading>
					<Text className="m-0 mt-1.5 text-xs leading-5 text-brand-body">
						{resolutionNotes}
					</Text>
				</Section>
			)}

			<Section className="mt-6">
				<EmailActionButton
					href={privacyCenterUrl}
					label="Pantau Status di Pusat Privasi"
				/>
			</Section>
		</NocturaEmailLayout>
	);
}

DsrNotificationEmail.PreviewProps = {
	customerName: "Sinta Wijaya",
	ticketId: "DSR-261202-91F4",
	requestType: "portability",
	status: "submitted",
	submittedAt: "2026-12-02T10:00:00.000Z",
	slaDeadlineAt: "2026-12-05T10:00:00.000Z",
	slaHours: 72,
	privacyCenterUrl: "https://noctura.yannn.fun/privacy",
	appBaseUrl: "https://noctura.yannn.fun",
} satisfies DsrNotificationEmailProps;

export default DsrNotificationEmail;
