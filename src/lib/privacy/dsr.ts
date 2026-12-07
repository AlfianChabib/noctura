import {
	type ConsentType,
	DSR_ESCALATION_HORIZON_HOURS,
	type DsrRequestType,
	type DsrSlaState,
	type DsrStatus,
} from "@/shared/schemas/privacy";

export const DSR_STATUS_LABELS: Record<DsrStatus, string> = {
	submitted: "Diajukan",
	verifying: "Verifikasi Identitas",
	in_progress: "Diproses DPO",
	completed: "Selesai",
	rejected: "Ditolak",
};

export const DSR_REQUEST_TYPE_LEGAL_LABELS: Record<DsrRequestType, string> = {
	access: "Akses Data (Pasal 6)",
	rectification: "Koreksi Data (Pasal 7)",
	erasure: "Penghapusan / Erasure (Pasal 8)",
	withdraw_consent: "Pencabutan Persetujuan (Pasal 9)",
	restriction: "Pembatasan Pemrosesan (Pasal 11)",
	portability: "Portabilitas Data (Pasal 13)",
};

export const DSR_TYPE_OPTIONS: ReadonlyArray<{
	value: DsrRequestType;
	label: string;
	description: string;
}> = [
	{
		value: "access",
		label: "Akses Data Pribadi (Pasal 6)",
		description: "Meminta konfirmasi & rincian pemrosesan data pribadi Anda.",
	},
	{
		value: "rectification",
		label: "Perbaikan / Koreksi Data (Pasal 7)",
		description:
			"Meminta pembaruan atau perbaikan data profil yang tidak akurat.",
	},
	{
		value: "portability",
		label: "Portabilitas / Salinan Data (Pasal 13)",
		description:
			"Mengajukan salinan terstruktur riwayat akun & transaksi Anda.",
	},
	{
		value: "withdraw_consent",
		label: "Penarikan Persetujuan (Pasal 9)",
		description:
			"Mencabut persetujuan pemrosesan komunikasi promosi Email / WhatsApp.",
	},
	{
		value: "restriction",
		label: "Pembatasan Pemrosesan (Pasal 11)",
		description: "Membatasi sementara pemrosesan data pribadi tertentu.",
	},
	{
		value: "erasure",
		label: "Penghapusan Akun / Right to Erasure (Pasal 8)",
		description:
			"Pseudonimisasi permanen PII akun dengan tetap menjaga arsip pajak 10 tahun sesuai UU KUP.",
	},
];

export const CONSENT_TYPE_LABELS: Record<ConsentType, string> = {
	privacy_policy: "Kebijakan Privasi",
	terms: "Syarat & Ketentuan",
	marketing_email: "Marketing Email",
	marketing_wa: "Marketing WhatsApp",
};

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
export const MS_PER_HOUR = 60 * MS_PER_MINUTE;

export interface RealtimeDsrCountdown {
	slaState: DsrSlaState;
	remainingMs: number;
	remainingHours: number;
	headlineLabel: string;
	countdownText: string;
}

function padTwo(value: number): string {
	return String(Math.max(0, Math.floor(value))).padStart(2, "0");
}

function formatDurationParts(absMs: number): string {
	const totalSeconds = Math.max(0, Math.floor(absMs / MS_PER_SECOND));
	const hours = Math.floor(totalSeconds / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const seconds = totalSeconds % 60;
	return `${hours}j ${padTwo(minutes)}m ${padTwo(seconds)}d`;
}

/**
 * Pure SLA countdown evaluator (`deadline_at - NOW()`) used by both the live UI badge and unit tests.
 */
export function computeRealtimeDsrCountdown(
	deadlineAt: string | Date,
	status: DsrStatus,
	nowMs: number,
	horizonHours = DSR_ESCALATION_HORIZON_HOURS,
): RealtimeDsrCountdown {
	const deadlineMs =
		deadlineAt instanceof Date ? deadlineAt.getTime() : Date.parse(deadlineAt);
	const remainingMs = Number.isNaN(deadlineMs) ? 0 : deadlineMs - nowMs;
	const remainingHours = Math.round((remainingMs / MS_PER_HOUR) * 10) / 10;

	if (status === "completed" || status === "rejected") {
		return {
			slaState: "resolved",
			remainingMs,
			remainingHours,
			headlineLabel:
				status === "completed" ? "Selesai Tepat Waktu" : "Ditolak DPO",
			countdownText: "SLA Ditutup",
		};
	}

	if (remainingMs <= 0) {
		const overdueMs = Math.abs(remainingMs);
		return {
			slaState: "breached",
			remainingMs,
			remainingHours,
			headlineLabel: "SLA Breached - Risiko Sanksi Denda UU PDP",
			countdownText: `Lewat ${formatDurationParts(overdueMs)}`,
		};
	}

	const displayHours = Math.max(
		0,
		Math.ceil((remainingMs / MS_PER_HOUR) * 10) / 10,
	);
	const wholeHours = Math.max(0, Math.floor(remainingMs / MS_PER_HOUR));
	const formattedHours = Number.isInteger(displayHours)
		? String(displayHours)
		: displayHours.toFixed(1);

	if (remainingMs <= horizonHours * MS_PER_HOUR) {
		return {
			slaState: "warning_24h",
			remainingMs,
			remainingHours,
			headlineLabel: `Urgent SLA Alert - Sisa ${formattedHours} jam`,
			countdownText: formatDurationParts(remainingMs),
		};
	}

	return {
		slaState: "healthy",
		remainingMs,
		remainingHours,
		headlineLabel: `Sisa ${wholeHours} jam`,
		countdownText: formatDurationParts(remainingMs),
	};
}
