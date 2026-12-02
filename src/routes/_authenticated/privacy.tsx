import { createFileRoute } from "@tanstack/react-router";
import {
	AlertTriangle,
	CheckCircle2,
	Clock,
	Download,
	FileKey2,
	KeyRound,
	Loader2,
	RefreshCw,
	ShieldAlert,
	ShieldCheck,
	Unlock,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
	ConsentCheckboxes,
	type ConsentValuesState,
	createInitialConsentValues,
} from "@/components/privacy/consent-checkboxes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
	PrivacyApiError,
	privacyOverviewQueryOptions,
	useCreateDsrRequestMutation,
	useExportPortabilityMutation,
	usePrivacyOverviewQuery,
	useRecordConsentsMutation,
} from "@/lib/queries/privacy";
import {
	ACTIVE_PRIVACY_POLICY_VERSION,
	type ConsentType,
	type DsrRequestDto,
	type DsrRequestType,
	type DsrSlaState,
	type DsrStatus,
	type EncryptedPortabilityBundle,
} from "@/shared/schemas/privacy";
import {
	decryptPortabilityPayload,
	generateOneTimePassphrase,
} from "@/shared/utils/privacy-crypto";
import { toastActions } from "@/store/toast.store";

export const Route = createFileRoute("/_authenticated/privacy")({
	loader: async ({ context }) => {
		await context.queryClient.ensureQueryData(privacyOverviewQueryOptions());
	},
	component: PrivacyCenterPage,
});

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	dateStyle: "medium",
	timeStyle: "short",
});

const DSR_TYPE_OPTIONS: ReadonlyArray<{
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

const CONSENT_TYPE_LABELS: Record<ConsentType, string> = {
	privacy_policy: "Kebijakan Privasi",
	terms: "Syarat & Ketentuan",
	marketing_email: "Marketing Email",
	marketing_wa: "Marketing WhatsApp",
};

const DSR_STATUS_LABELS: Record<DsrStatus, string> = {
	submitted: "Diajukan",
	verifying: "Verifikasi Identitas",
	in_progress: "Diproses DPO",
	completed: "Selesai",
	rejected: "Ditolak",
};

function DsrSlaBadge({ ticket }: { ticket: DsrRequestDto }) {
	const state: DsrSlaState = ticket.slaState;
	if (state === "resolved") {
		return (
			<Badge variant="secondary" className="font-mono text-[10px] uppercase">
				Selesai ({DSR_STATUS_LABELS[ticket.status]})
			</Badge>
		);
	}
	if (state === "breached") {
		return (
			<Badge variant="danger" className="font-mono text-[10px] uppercase gap-1">
				<ShieldAlert className="h-3 w-3" />
				<span>SLA Terlewati ({ticket.remainingHours}j)</span>
			</Badge>
		);
	}
	if (state === "warning_24h") {
		return (
			<Badge
				variant="warning"
				className="font-mono text-[10px] uppercase gap-1"
			>
				<AlertTriangle className="h-3 w-3" />
				<span>Urgent H-24j · Sisa {ticket.remainingHours} jam</span>
			</Badge>
		);
	}
	return (
		<Badge
			variant="outline"
			className="font-mono text-[10px] uppercase gap-1 text-foreground"
		>
			<Clock className="h-3 w-3" />
			<span>SLA 72j · Sisa {ticket.remainingHours} jam</span>
		</Badge>
	);
}

function downloadJsonFile(filename: string, data: unknown) {
	const blob = new Blob([JSON.stringify(data, null, 2)], {
		type: "application/json",
	});
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = filename;
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	URL.revokeObjectURL(url);
}

function PrivacyCenterPage() {
	const overviewQuery = usePrivacyOverviewQuery();
	const recordConsentsMutation = useRecordConsentsMutation();
	const createDsrMutation = useCreateDsrRequestMutation();
	const exportMutation = useExportPortabilityMutation();

	const overview = overviewQuery.data;

	const [consentValues, setConsentValues] = useState<ConsentValuesState>(() =>
		createInitialConsentValues(),
	);

	useEffect(() => {
		if (!overview?.consentSnapshot) return;
		setConsentValues({
			privacy_policy: overview.consentSnapshot.privacy_policy.granted,
			terms: overview.consentSnapshot.terms.granted,
			marketing_email: overview.consentSnapshot.marketing_email.granted,
			marketing_wa: overview.consentSnapshot.marketing_wa.granted,
		});
	}, [overview]);

	const [dsrType, setDsrType] = useState<DsrRequestType>("access");
	const [dsrReason, setDsrReason] = useState("");
	const [withdrawTargets, setWithdrawTargets] = useState<ConsentType[]>([
		"marketing_email",
		"marketing_wa",
	]);
	const [dsrError, setDsrError] = useState<string | null>(null);

	const [exportPassphrase, setExportPassphrase] = useState("");
	const [lastExportResult, setLastExportResult] = useState<{
		filename: string;
		decryptionKey?: string;
		bundle: EncryptedPortabilityBundle;
		summary: {
			addressCount: number;
			consentLedgerCount: number;
			orderCount: number;
			returnRequestCount: number;
			dsrRequestCount: number;
		};
	} | null>(null);
	const [exportError, setExportError] = useState<string | null>(null);

	const [verifyPassphrase, setVerifyPassphrase] = useState("");
	const [decryptedPreview, setDecryptedPreview] = useState<string | null>(null);
	const [verifyError, setVerifyError] = useState<string | null>(null);

	const handleSaveMarketingPreferences = async () => {
		try {
			await recordConsentsMutation.mutateAsync({
				source: "privacy_center",
				consents: [
					{
						consentType: "marketing_email",
						granted: consentValues.marketing_email,
						policyVersion:
							overview?.activePolicyVersion ?? ACTIVE_PRIVACY_POLICY_VERSION,
					},
					{
						consentType: "marketing_wa",
						granted: consentValues.marketing_wa,
						policyVersion:
							overview?.activePolicyVersion ?? ACTIVE_PRIVACY_POLICY_VERSION,
					},
				],
			});
			toastActions.success(
				"Preferensi Tersimpan",
				"Perubahan persetujuan telah dicatat ke ledger UU PDP beserta alamat IP.",
			);
		} catch (err) {
			toastActions.error(
				"Gagal Menyimpan",
				err instanceof PrivacyApiError
					? err.message
					: "Tidak dapat memperbarui preferensi persetujuan.",
			);
		}
	};

	const handleSubmitDsr = async (e: React.FormEvent) => {
		e.preventDefault();
		setDsrError(null);

		try {
			const res = await createDsrMutation.mutateAsync({
				requestType: dsrType,
				...(dsrReason.trim() ? { reason: dsrReason.trim() } : {}),
				...(dsrType === "withdraw_consent" && withdrawTargets.length > 0
					? { withdrawConsentTypes: withdrawTargets }
					: {}),
			});
			setDsrReason("");
			toastActions.success(
				"Permintaan DSR Terdaftar",
				`Tiket aktif dengan tenggat SLA 72 jam kalender hingga ${DATE_TIME_FORMATTER.format(new Date(res.request.deadlineAt))}.`,
			);
		} catch (err) {
			setDsrError(
				err instanceof PrivacyApiError
					? err.message
					: "Gagal mengajukan permintaan hak subjek data.",
			);
		}
	};

	const handleExportEncryptedData = async (e: React.FormEvent) => {
		e.preventDefault();
		setExportError(null);
		setDecryptedPreview(null);
		setVerifyError(null);

		const trimmedPass = exportPassphrase.trim();
		if (trimmedPass.length > 0 && trimmedPass.length < 8) {
			setExportError(
				"Passphrase enkripsi minimal 8 karakter (atau kosongkan untuk kunci otomatis).",
			);
			return;
		}

		try {
			const res = await exportMutation.mutateAsync(
				trimmedPass ? { passphrase: trimmedPass } : {},
			);
			setLastExportResult(res);
			setVerifyPassphrase(trimmedPass || res.decryptionKey || "");
			downloadJsonFile(res.filename, res.bundle);
			toastActions.success(
				"Ekspor Terenkripsi Berhasil",
				`Berkas ${res.filename} (AES-256-GCM) telah diunduh.`,
			);
		} catch (err) {
			setExportError(
				err instanceof PrivacyApiError
					? err.message
					: "Gagal mengekspor data pribadi.",
			);
		}
	};

	const handleVerifyDecrypt = async () => {
		if (!lastExportResult) return;
		setVerifyError(null);
		try {
			const decrypted = await decryptPortabilityPayload(
				lastExportResult.bundle,
				verifyPassphrase.trim(),
			);
			setDecryptedPreview(JSON.stringify(decrypted, null, 2));
		} catch {
			setDecryptedPreview(null);
			setVerifyError(
				"Dekripsi gagal. Pastikan passphrase atau kunci dekripsi sesuai.",
			);
		}
	};

	if (overviewQuery.isLoading) {
		return (
			<div className="py-16 text-center space-y-3">
				<Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
				<p className="text-xs uppercase tracking-widest text-muted-foreground">
					Memuat Pusat Privasi &amp; Hak Subjek Data...
				</p>
			</div>
		);
	}

	return (
		<div className="space-y-8">
			{/* Page Header */}
			<div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-border pb-5">
				<div className="space-y-1.5">
					<div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
						<ShieldCheck className="h-3.5 w-3.5 text-primary" />
						<span>UU PDP No. 27/2022 &amp; PP No. 33/2026</span>
					</div>
					<h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
						Pusat Privasi &amp; Hak Subjek Data
					</h1>
					<p className="text-sm text-muted-foreground max-w-2xl">
						Kelola persetujuan pemrosesan data, ajukan hak akses/koreksi/hapus
						dengan jaminan SLA 3×24 jam kalender, serta unduh salinan data
						pribadi terenkripsi.
					</p>
				</div>
				<Badge
					variant="outline"
					className="font-mono text-xs uppercase tracking-wider self-start sm:self-auto"
				>
					Versi Kebijakan:{" "}
					{overview?.activePolicyVersion ?? ACTIVE_PRIVACY_POLICY_VERSION}
				</Badge>
			</div>

			{/* 1. Consent Ledger & Marketing Preferences */}
			<div className="grid gap-6 lg:grid-cols-12 items-start">
				<Card className="rounded-none border-border lg:col-span-5">
					<CardHeader>
						<CardTitle className="text-base uppercase tracking-wider font-sans">
							Preferensi Persetujuan (Pasal 24)
						</CardTitle>
						<CardDescription className="text-xs">
							Atur persetujuan komunikasi promosi. Setiap perubahan dicatat
							sebagai bukti audit permanen.
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-4">
						<ConsentCheckboxes
							mode="preferences"
							idPrefix="privacy-center-consents"
							values={consentValues}
							onChange={setConsentValues}
							policyVersion={overview?.activePolicyVersion}
							disabled={recordConsentsMutation.isPending}
						/>

						<Button
							type="button"
							onClick={() => void handleSaveMarketingPreferences()}
							disabled={recordConsentsMutation.isPending}
							className="h-10 w-full rounded-none text-xs uppercase tracking-widest"
						>
							{recordConsentsMutation.isPending ? (
								<Loader2 className="h-3.5 w-3.5 animate-spin" />
							) : (
								<CheckCircle2 className="h-3.5 w-3.5 stroke-[1.5]" />
							)}
							<span>Simpan Preferensi Marketing</span>
						</Button>
					</CardContent>
				</Card>

				<Card className="rounded-none border-border lg:col-span-7">
					<CardHeader>
						<CardTitle className="text-base uppercase tracking-wider font-sans">
							Riwayat Bukti Persetujuan (Consent Ledger)
						</CardTitle>
						<CardDescription className="text-xs">
							Catatan kronologis persetujuan dan pencabutan dengan alamat IP,
							perangkat, serta versi kebijakan.
						</CardDescription>
					</CardHeader>
					<CardContent>
						{!overview || overview.consentLedger.length === 0 ? (
							<p className="text-xs text-muted-foreground py-6 text-center border border-dashed border-border">
								Belum ada catatan consent ledger untuk akun ini.
							</p>
						) : (
							<div className="max-h-72 overflow-y-auto border border-border divide-y divide-border">
								{overview.consentLedger.map((entry) => (
									<div
										key={entry.id}
										className="p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
									>
										<div className="space-y-0.5">
											<div className="flex items-center gap-2">
												<span className="font-medium text-foreground">
													{CONSENT_TYPE_LABELS[entry.consentType]}
												</span>
												<Badge
													variant={entry.granted ? "default" : "secondary"}
													className="text-[10px] uppercase tracking-wider"
												>
													{entry.granted ? "Disetujui" : "Dicabut / Tolak"}
												</Badge>
												<span className="font-mono text-[10px] text-muted-foreground">
													{entry.policyVersion}
												</span>
											</div>
											<p className="font-mono text-[10px] text-muted-foreground truncate max-w-md">
												IP: {entry.ipAddress} · UA: {entry.userAgent}
											</p>
										</div>
										<span className="font-mono text-[11px] text-muted-foreground whitespace-nowrap">
											{DATE_TIME_FORMATTER.format(new Date(entry.recordedAt))}
										</span>
									</div>
								))}
							</div>
						)}
					</CardContent>
				</Card>
			</div>

			{/* 2. Data Subject Rights (DSR) Queue with 72h Calendar SLA */}
			<div className="grid gap-6 lg:grid-cols-12 items-start">
				<Card className="rounded-none border-border lg:col-span-5">
					<CardHeader>
						<CardTitle className="text-base uppercase tracking-wider font-sans">
							Ajukan Hak Subjek Data (DSR)
						</CardTitle>
						<CardDescription className="text-xs">
							Sesuai PP No. 33 Tahun 2026, setiap permintaan memiliki batas
							waktu pemenuhan ketat{" "}
							<span className="font-semibold text-foreground">
								3×24 jam kalender
							</span>{" "}
							(termasuk akhir pekan &amp; hari libur).
						</CardDescription>
					</CardHeader>
					<CardContent>
						<form
							onSubmit={(e) => void handleSubmitDsr(e)}
							className="space-y-4"
						>
							{dsrError && (
								<div
									role="alert"
									className="border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
								>
									{dsrError}
								</div>
							)}

							<div className="space-y-2">
								<Label
									htmlFor="dsr-request-type"
									className="text-xs uppercase tracking-wider text-muted-foreground"
								>
									Jenis Permintaan UU PDP
								</Label>
								<select
									id="dsr-request-type"
									value={dsrType}
									onChange={(e) => setDsrType(e.target.value as DsrRequestType)}
									className="flex h-10 w-full border border-input bg-background px-3 py-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
								>
									{DSR_TYPE_OPTIONS.map((opt) => (
										<option key={opt.value} value={opt.value}>
											{opt.label}
										</option>
									))}
								</select>
								<p className="text-[11px] text-muted-foreground leading-relaxed">
									{
										DSR_TYPE_OPTIONS.find((opt) => opt.value === dsrType)
											?.description
									}
								</p>
							</div>

							{dsrType === "withdraw_consent" && (
								<div className="border border-border bg-muted/15 p-3 space-y-2">
									<p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
										Persetujuan yang Dicabut
									</p>
									{(["marketing_email", "marketing_wa"] as const).map(
										(consentKey) => {
											const checked = withdrawTargets.includes(consentKey);
											const checkboxId = `withdraw-${consentKey}`;
											return (
												<div
													key={consentKey}
													className="flex items-center gap-2 text-xs"
												>
													<Checkbox
														id={checkboxId}
														checked={checked}
														onCheckedChange={(next) => {
															if (next) {
																setWithdrawTargets((prev) => [
																	...new Set([...prev, consentKey]),
																]);
															} else {
																setWithdrawTargets((prev) =>
																	prev.filter((item) => item !== consentKey),
																);
															}
														}}
													/>
													<label
														htmlFor={checkboxId}
														className="cursor-pointer"
													>
														{CONSENT_TYPE_LABELS[consentKey]}
													</label>
												</div>
											);
										},
									)}
								</div>
							)}

							<div className="space-y-1.5">
								<Label
									htmlFor="dsr-reason"
									className="text-xs uppercase tracking-wider text-muted-foreground"
								>
									Rincian / Alasan{" "}
									{dsrType === "rectification" ? "(Wajib)" : "(Opsional)"}
								</Label>
								<Textarea
									id="dsr-reason"
									rows={3}
									value={dsrReason}
									onChange={(e) => setDsrReason(e.target.value)}
									placeholder={
										dsrType === "rectification"
											? "Jelaskan data yang perlu diperbaiki..."
											: "Tambahkan konteks untuk DPO Noctura..."
									}
									className="rounded-none text-xs"
								/>
							</div>

							<Button
								type="submit"
								disabled={createDsrMutation.isPending}
								className="h-10 w-full rounded-none text-xs uppercase tracking-widest"
							>
								{createDsrMutation.isPending && (
									<Loader2 className="h-3.5 w-3.5 animate-spin" />
								)}
								<span>Kirim Permintaan (SLA 72 Jam)</span>
							</Button>
						</form>
					</CardContent>
				</Card>

				<Card className="rounded-none border-border lg:col-span-7">
					<CardHeader>
						<CardTitle className="text-base uppercase tracking-wider font-sans">
							Antrean Tiket Hak Subjek Data Anda
						</CardTitle>
						<CardDescription className="text-xs">
							Pemantauan real-time batas waktu 72 jam kalender dan eskalasi H-24
							jam ke Data Protection Officer (DPO).
						</CardDescription>
					</CardHeader>
					<CardContent>
						{!overview || overview.dsrRequests.length === 0 ? (
							<p className="text-xs text-muted-foreground py-8 text-center border border-dashed border-border">
								Anda belum memiliki permintaan hak subjek data.
							</p>
						) : (
							<div className="space-y-3">
								{overview.dsrRequests.map((ticket) => (
									<div
										key={ticket.id}
										className="border border-border p-4 space-y-2 text-xs"
									>
										<div className="flex flex-wrap items-center justify-between gap-2">
											<div className="flex items-center gap-2">
												<span className="font-semibold uppercase tracking-wider text-foreground">
													{ticket.requestType.replace("_", " ")}
												</span>
												<Badge
													variant="outline"
													className="text-[10px] uppercase tracking-wider"
												>
													{DSR_STATUS_LABELS[ticket.status]}
												</Badge>
											</div>
											<DsrSlaBadge ticket={ticket} />
										</div>

										<div className="grid gap-1 sm:grid-cols-2 font-mono text-[11px] text-muted-foreground">
											<span>
												Diajukan:{" "}
												{DATE_TIME_FORMATTER.format(new Date(ticket.createdAt))}
											</span>
											<span>
												Batas 72j:{" "}
												{DATE_TIME_FORMATTER.format(
													new Date(ticket.deadlineAt),
												)}
											</span>
										</div>

										{ticket.requestReason && (
											<p className="text-muted-foreground bg-muted/20 p-2 border border-border/60">
												Catatan Anda: {ticket.requestReason}
											</p>
										)}

										{ticket.resolutionNotes && (
											<p className="text-foreground bg-emerald-500/5 p-2 border border-emerald-600/20">
												Catatan DPO: {ticket.resolutionNotes}
											</p>
										)}
									</div>
								))}
							</div>
						)}
					</CardContent>
				</Card>
			</div>

			{/* 3. Encrypted Personal Data Portability Export */}
			<Card className="rounded-none border-border">
				<CardHeader>
					<div className="flex items-center gap-2">
						<FileKey2 className="h-4 w-4 text-primary" />
						<CardTitle className="text-base uppercase tracking-wider font-sans">
							Ekspor Data Pribadi Terenkripsi (Portabilitas — Pasal 13)
						</CardTitle>
					</div>
					<CardDescription className="text-xs">
						Unduh berkas JSON terenkripsi{" "}
						<code className="font-mono text-foreground">AES-256-GCM</code>{" "}
						berisi profil akun, buku alamat, consent ledger, dan riwayat pesanan
						Anda.
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-6">
					<form
						onSubmit={(e) => void handleExportEncryptedData(e)}
						className="grid gap-4 sm:grid-cols-12 items-end"
					>
						<div className="space-y-1.5 sm:col-span-7">
							<Label
								htmlFor="export-passphrase"
								className="text-xs uppercase tracking-wider text-muted-foreground"
							>
								Passphrase Enkripsi (Opsional, min. 8 karakter)
							</Label>
							<div className="flex gap-2">
								<Input
									id="export-passphrase"
									type="text"
									value={exportPassphrase}
									onChange={(e) => setExportPassphrase(e.target.value)}
									placeholder="Kosongkan untuk membuat kunci otomatis..."
									className="rounded-none font-mono text-xs"
								/>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() =>
										setExportPassphrase(generateOneTimePassphrase(20))
									}
									className="rounded-none h-9 px-3 text-[11px] uppercase tracking-wider shrink-0"
								>
									<RefreshCw className="h-3 w-3 mr-1" />
									Acak
								</Button>
							</div>
						</div>

						<div className="sm:col-span-5">
							<Button
								type="submit"
								disabled={exportMutation.isPending}
								className="h-9 w-full rounded-none text-xs uppercase tracking-widest"
							>
								{exportMutation.isPending ? (
									<Loader2 className="h-3.5 w-3.5 animate-spin" />
								) : (
									<Download className="h-3.5 w-3.5 stroke-[1.5]" />
								)}
								<span>Unduh JSON Terenkripsi (.enc.json)</span>
							</Button>
						</div>
					</form>

					{exportError && (
						<div
							role="alert"
							className="border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive"
						>
							{exportError}
						</div>
					)}

					{lastExportResult && (
						<div className="border border-border bg-muted/15 p-4 space-y-4 text-xs">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<div className="space-y-0.5">
									<p className="font-medium text-foreground">
										Berkas Siap: {lastExportResult.filename}
									</p>
									<p className="font-mono text-[11px] text-muted-foreground">
										Algoritma: {lastExportResult.bundle.algorithm} ·{" "}
										{lastExportResult.summary.orderCount} pesanan ·{" "}
										{lastExportResult.summary.addressCount} alamat ·{" "}
										{lastExportResult.summary.consentLedgerCount} entri consent
									</p>
								</div>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() =>
										downloadJsonFile(
											lastExportResult.filename,
											lastExportResult.bundle,
										)
									}
									className="rounded-none text-[11px] uppercase tracking-wider"
								>
									<Download className="h-3 w-3 mr-1" />
									Unduh Ulang
								</Button>
							</div>

							{lastExportResult.decryptionKey && (
								<div className="border border-amber-500/40 bg-amber-500/5 p-3 space-y-1">
									<p className="flex items-center gap-1.5 font-medium text-foreground">
										<KeyRound className="h-3.5 w-3.5" />
										<span>Kunci Dekripsi Sekali Pakai (Simpan Aman):</span>
									</p>
									<code className="block font-mono text-xs select-all break-all text-foreground">
										{lastExportResult.decryptionKey}
									</code>
								</div>
							)}

							<div className="border-t border-border pt-3 space-y-2">
								<p className="font-medium uppercase tracking-wider text-[11px] text-muted-foreground">
									Verifikasi &amp; Dekripsi Lokal di Browser
								</p>
								<div className="flex flex-col sm:flex-row gap-2">
									<Input
										type="text"
										value={verifyPassphrase}
										onChange={(e) => setVerifyPassphrase(e.target.value)}
										placeholder="Masukkan passphrase / kunci dekripsi..."
										className="rounded-none font-mono text-xs flex-1"
									/>
									<Button
										type="button"
										variant="outline"
										onClick={() => void handleVerifyDecrypt()}
										className="rounded-none text-xs uppercase tracking-wider"
									>
										<Unlock className="h-3.5 w-3.5 mr-1.5" />
										Dekripsi &amp; Pratinjau JSON
									</Button>
								</div>

								{verifyError && (
									<p className="text-xs text-destructive">{verifyError}</p>
								)}

								{decryptedPreview && (
									<pre className="max-h-64 overflow-auto border border-border bg-background p-3 font-mono text-[11px] leading-relaxed text-foreground">
										{decryptedPreview}
									</pre>
								)}
							</div>
						</div>
					)}
				</CardContent>
			</Card>
		</div>
	);
}
