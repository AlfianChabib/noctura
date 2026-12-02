import { formOptions } from "@tanstack/react-form";
import { AnimatePresence } from "framer-motion";
import {
	AlertCircle,
	Check,
	CheckCircle2,
	Copy,
	Download,
	FileJson,
	KeyRound,
	Lock,
	ShieldCheck,
	UserX,
} from "lucide-react";
import { useState } from "react";
import { DsrTimerBadge } from "@/components/admin/dsr-timer-badge";
import { useAppForm, validateWithZodSchema } from "@/components/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
	useAnonymizeByDsrMutation,
	useExportAdminDsrMutation,
	useUpdateAdminDsrStatusMutation,
} from "@/lib/queries/privacy";
import {
	ADMIN_MUTABLE_DSR_STATUSES,
	type AdminDsrQueueItemDto,
	type AnonymizeAccountResponse,
	type DsrRequestType,
	type DsrStatus,
	dsrResolutionFormSchema,
	type PortabilityExportResponse,
} from "@/shared/schemas/privacy";
import { toastActions } from "@/store/toast.store";

export interface DsrResolutionDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	ticket: AdminDsrQueueItemDto | null;
	actorRole: string;
}

const DSR_REQUEST_TYPE_LABELS: Record<DsrRequestType, string> = {
	access: "Akses Data (Pasal 6)",
	rectification: "Koreksi Data (Pasal 7)",
	erasure: "Penghapusan / Erasure (Pasal 8)",
	withdraw_consent: "Pencabutan Persetujuan (Pasal 9)",
	restriction: "Pembatasan Pemrosesan (Pasal 11)",
	portability: "Portabilitas Data (Pasal 13)",
};

const DSR_STATUS_LABELS: Record<DsrStatus, string> = {
	submitted: "Diajukan",
	verifying: "Verifikasi Identitas",
	in_progress: "Diproses DPO",
	completed: "Selesai",
	rejected: "Ditolak",
};

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	dateStyle: "medium",
	timeStyle: "short",
});

function formatDateTime(iso: string | null | undefined): string {
	if (!iso) return "—";
	const parsed = new Date(iso);
	if (Number.isNaN(parsed.getTime())) return "—";
	return DATE_TIME_FORMATTER.format(parsed);
}

function downloadJsonBundle(filename: string, data: unknown) {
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

const dsrResolutionFormOpts = formOptions({
	defaultValues: {
		status: "in_progress" as (typeof ADMIN_MUTABLE_DSR_STATUSES)[number],
		resolutionNotes: "",
	},
});

function DsrResolutionContent({
	ticket,
	actorRole,
	onClose,
}: {
	ticket: AdminDsrQueueItemDto;
	actorRole: string;
	onClose: () => void;
}) {
	const updateStatusMutation = useUpdateAdminDsrStatusMutation();
	const exportDsrMutation = useExportAdminDsrMutation();
	const anonymizeByDsrMutation = useAnonymizeByDsrMutation();

	const isFinalized =
		ticket.status === "completed" || ticket.status === "rejected";
	const isAdmin = actorRole === "admin";
	const isErasure = ticket.requestType === "erasure";
	const isExportable =
		ticket.requestType === "portability" || ticket.requestType === "access";

	const [serverError, setServerError] = useState<string | null>(null);
	const [exportPassphrase, setExportPassphrase] = useState("");
	const [exportError, setExportError] = useState<string | null>(null);
	const [exportResult, setExportResult] =
		useState<PortabilityExportResponse | null>(null);
	const [copiedKey, setCopiedKey] = useState(false);

	const [confirmErasure, setConfirmErasure] = useState(false);
	const [anonymizationResult, setAnonymizationResult] =
		useState<AnonymizeAccountResponse | null>(null);

	const availableStatusOptions = ADMIN_MUTABLE_DSR_STATUSES.filter(
		(status) => !(isErasure && status === "completed"),
	).map((status) => ({
		value: status,
		label: `${DSR_STATUS_LABELS[status]} (${status})`,
	}));

	const defaultStatus: (typeof ADMIN_MUTABLE_DSR_STATUSES)[number] = isErasure
		? ticket.status === "submitted"
			? "verifying"
			: "in_progress"
		: "completed";

	const form = useAppForm({
		...dsrResolutionFormOpts,
		defaultValues: {
			status: defaultStatus,
			resolutionNotes: ticket.resolutionNotes ?? "",
		},
		validators: {
			onSubmit: ({ value }) =>
				validateWithZodSchema(
					dsrResolutionFormSchema,
					{
						status: value.status,
						resolutionNotes: value.resolutionNotes.trim(),
					},
					"Periksa kembali status dan catatan audit kepatuhan.",
				),
		},
		onSubmit: async ({ value }) => {
			setServerError(null);
			try {
				const parsed = dsrResolutionFormSchema.parse({
					status: value.status,
					resolutionNotes: value.resolutionNotes.trim(),
				});
				await updateStatusMutation.mutateAsync({
					dsrId: ticket.id,
					payload: {
						status: parsed.status,
						resolutionNotes: parsed.resolutionNotes,
					},
				});
				toastActions.success(
					"Resolusi Tiket DSR Tersimpan",
					`Tiket ${ticket.id.slice(0, 8)} diperbarui ke status ${DSR_STATUS_LABELS[parsed.status]}.`,
				);
				onClose();
			} catch (err) {
				setServerError(
					err instanceof Error
						? err.message
						: "Gagal menyimpan resolusi tiket DSR.",
				);
			}
		},
	});

	const handleGenerateEncryptedExport = async () => {
		setExportError(null);
		const trimmedPass = exportPassphrase.trim();
		if (trimmedPass.length > 0 && trimmedPass.length < 8) {
			setExportError(
				"Passphrase enkripsi minimal 8 karakter (atau kosongkan untuk kunci otomatis 24 karakter).",
			);
			return;
		}

		try {
			const res = await exportDsrMutation.mutateAsync({
				dsrId: ticket.id,
				payload: trimmedPass ? { passphrase: trimmedPass } : {},
			});
			setExportResult(res);
			downloadJsonBundle(res.filename, res.bundle);
			toastActions.success(
				"Salinan JSON Terenkripsi Dibuat",
				`Berkas ${res.filename} (AES-256-GCM) berhasil dibuat dan diunduh.`,
			);
		} catch (err) {
			setExportError(
				err instanceof Error
					? err.message
					: "Gagal mengekspor salinan data JSON terenkripsi.",
			);
		}
	};

	const handleCopyDecryptionKey = async () => {
		if (!exportResult?.decryptionKey) return;
		await navigator.clipboard.writeText(exportResult.decryptionKey);
		setCopiedKey(true);
		window.setTimeout(() => setCopiedKey(false), 2000);
	};

	const handleExecutePseudonymization = async () => {
		setServerError(null);
		const notes = form.getFieldValue("resolutionNotes").trim();
		if (notes.length < 10) {
			setServerError(
				"Wajib mengisi catatan resolusi minimal 10 karakter sebagai bukti kepatuhan audit Lembaga PDP sebelum mengeksekusi pseudonimisasi.",
			);
			return;
		}

		try {
			const res = await anonymizeByDsrMutation.mutateAsync({
				dsrId: ticket.id,
				payload: { resolutionNotes: notes },
			});
			setAnonymizationResult(res);
			setConfirmErasure(false);
			toastActions.success(
				"Pseudonimisasi Akun Selesai (UU PDP & UU KUP)",
				`Akun dipseudonimkan ke ${res.anonymizedEmail}. ${res.audit.unlinkedOrdersCount} pesanan diputus tautan tanpa melanggar retensi 10 tahun.`,
			);
		} catch (err) {
			setServerError(
				err instanceof Error
					? err.message
					: "Gagal mengeksekusi pseudonimisasi terkontrol.",
			);
		}
	};

	return (
		<div className="space-y-5">
			{/* Ticket Context Header */}
			<div className="border border-border bg-secondary/25 p-4 space-y-3 text-xs">
				<div className="flex flex-wrap items-start justify-between gap-3">
					<div className="space-y-1">
						<div className="flex flex-wrap items-center gap-2">
							<span className="font-mono font-semibold text-sm text-foreground">
								#{ticket.id.slice(0, 8)}
							</span>
							<Badge variant="outline" size="sm" className="font-mono">
								{DSR_REQUEST_TYPE_LABELS[ticket.requestType]}
							</Badge>
							<Badge variant="secondary" size="sm">
								{DSR_STATUS_LABELS[ticket.status]}
							</Badge>
						</div>
						<p className="font-mono text-[10px] text-muted-foreground">
							ID Lengkap: {ticket.id}
						</p>
					</div>
					<DsrTimerBadge
						deadlineAt={ticket.deadlineAt}
						status={ticket.status}
						fallbackRemainingHours={ticket.remainingHours}
					/>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-border">
					<div>
						<span className="block text-[10px] uppercase tracking-wider text-muted-foreground">
							Subjek Data (Pelanggan)
						</span>
						<span className="font-medium text-foreground block mt-0.5">
							{ticket.userName ?? "Pengguna Dianonimkan"}
						</span>
						<span className="font-mono text-[11px] text-muted-foreground break-all">
							{ticket.userEmail ?? ticket.userId ?? "—"}
						</span>
					</div>
					<div>
						<span className="block text-[10px] uppercase tracking-wider text-muted-foreground">
							Tanggal Pengajuan
						</span>
						<span className="font-mono text-foreground block mt-0.5">
							{formatDateTime(ticket.createdAt)}
						</span>
					</div>
					<div>
						<span className="block text-[10px] uppercase tracking-wider text-muted-foreground">
							Batas SLA 72 Jam Kalender
						</span>
						<span className="font-mono text-foreground block mt-0.5">
							{formatDateTime(ticket.deadlineAt)}
						</span>
					</div>
				</div>

				{ticket.requestReason && (
					<div className="pt-2 border-t border-border">
						<span className="block text-[10px] uppercase tracking-wider text-muted-foreground">
							Keterangan Pemohon
						</span>
						<p className="text-foreground mt-1 leading-relaxed">
							{ticket.requestReason}
						</p>
					</div>
				)}
			</div>

			{/* Finalized / Post-Anonymization Read-Only Audit Summary */}
			{anonymizationResult ? (
				<div className="border border-emerald-500/40 bg-emerald-500/5 p-4 space-y-3 text-xs">
					<div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-semibold">
						<CheckCircle2 className="h-4 w-4 shrink-0" />
						<span>
							Pseudonimisasi Terkontrol Selesai &amp; Tiket DSR Ditutup
						</span>
					</div>
					<div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-[11px]">
						<div className="border border-border bg-background p-2">
							<span className="text-muted-foreground block text-[10px]">
								Email Pseudonim
							</span>
							<span className="text-foreground break-all">
								{anonymizationResult.anonymizedEmail}
							</span>
						</div>
						<div className="border border-border bg-background p-2">
							<span className="text-muted-foreground block text-[10px]">
								Sesi / Auth Dihapus
							</span>
							<span className="text-foreground">
								{anonymizationResult.audit.deletedSessionsCount} sesi ·{" "}
								{anonymizationResult.audit.deletedAccountsCount} akun
							</span>
						</div>
						<div className="border border-border bg-background p-2">
							<span className="text-muted-foreground block text-[10px]">
								Retensi Order 10Y
							</span>
							<span className="text-foreground">
								{anonymizationResult.audit.unlinkedOrdersCount} unlinked (
								{anonymizationResult.audit.maskedOrdersCount} masked)
							</span>
						</div>
					</div>
					<div className="flex justify-end pt-2">
						<Button type="button" size="sm" onClick={onClose}>
							Tutup Panel Audit
						</Button>
					</div>
				</div>
			) : isFinalized ? (
				<div className="border border-border bg-muted/20 p-4 space-y-2 text-xs">
					<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
						Catatan Audit Kepatuhan Lembaga PDP (Final)
					</p>
					<p className="text-foreground leading-relaxed whitespace-pre-wrap">
						{ticket.resolutionNotes ||
							"Tidak ada catatan resolusi yang tersimpan."}
					</p>
					<p className="font-mono text-[10px] text-muted-foreground pt-1">
						Diselesaikan pada: {formatDateTime(ticket.completedAt)} · Oleh:{" "}
						{ticket.handledBy ?? "Sistem"}
					</p>
					<div className="flex justify-end pt-3">
						<Button type="button" variant="outline" size="sm" onClick={onClose}>
							Tutup
						</Button>
					</div>
				</div>
			) : (
				<>
					{/* Action Panel for Portability / Access Requests */}
					{isExportable && (
						<div className="border border-border p-4 space-y-3">
							<div className="flex items-start justify-between gap-2">
								<div>
									<p className="text-xs font-semibold uppercase tracking-wider text-foreground flex items-center gap-1.5">
										<FileJson className="h-3.5 w-3.5 text-primary" />
										<span>
											Ekspor Salinan Data Pribadi (UU PDP Pasal 6 &amp; 13)
										</span>
									</p>
									<p className="text-[11px] text-muted-foreground mt-0.5">
										Membuat berkas JSON terenkripsi AES-256-GCM berisi profil,
										alamat, consent ledger, pesanan, dan retur subjek data.
									</p>
								</div>
							</div>

							<div className="flex flex-col sm:flex-row gap-2">
								<div className="flex-1">
									<Input
										type="password"
										value={exportPassphrase}
										onChange={(e) => setExportPassphrase(e.target.value)}
										placeholder="Passphrase opsional (min. 8 karakter, kosong = auto-generate)"
										aria-label="Passphrase enkripsi ekspor DSR"
										disabled={exportDsrMutation.isPending || !ticket.userId}
										className="h-9 text-xs font-mono"
									/>
								</div>
								<Button
									type="button"
									variant="default"
									size="sm"
									disabled={exportDsrMutation.isPending || !ticket.userId}
									onClick={() => void handleGenerateEncryptedExport()}
									className="h-9 text-xs shrink-0"
								>
									<Download className="h-3.5 w-3.5" />
									<span>
										{exportDsrMutation.isPending
											? "Mengenkripsi..."
											: "Generate Salinan Data JSON Terenkripsi"}
									</span>
								</Button>
							</div>

							{!ticket.userId && (
								<p className="text-[11px] text-amber-700 dark:text-amber-400">
									Akun subjek data sudah tidak aktif / telah dianonimkan
									sebelumnya sehingga salinan data tidak lagi tersedia.
								</p>
							)}

							{exportError && (
								<div
									role="alert"
									className="flex items-start gap-2 border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
								>
									<AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
									<span>{exportError}</span>
								</div>
							)}

							{exportResult && (
								<div className="border border-emerald-500/40 bg-emerald-500/5 p-3 space-y-2 text-xs">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<span className="font-mono font-medium text-emerald-700 dark:text-emerald-400">
											{exportResult.filename}
										</span>
										<span className="font-mono text-[10px] text-muted-foreground">
											{exportResult.summary.orderCount} pesanan ·{" "}
											{exportResult.summary.addressCount} alamat ·{" "}
											{exportResult.summary.consentLedgerCount} consent
										</span>
									</div>
									{exportResult.decryptionKey && (
										<div className="flex items-center justify-between gap-2 border border-border bg-background px-2.5 py-1.5">
											<div className="flex items-center gap-2 min-w-0">
												<KeyRound className="h-3.5 w-3.5 text-amber-600 shrink-0" />
												<span className="font-mono text-[11px] truncate">
													Kunci Dekripsi: {exportResult.decryptionKey}
												</span>
											</div>
											<Button
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => void handleCopyDecryptionKey()}
												className="h-7 px-2 text-[10px]"
											>
												{copiedKey ? (
													<>
														<Check className="h-3 w-3" />
														<span>Disalin</span>
													</>
												) : (
													<>
														<Copy className="h-3 w-3" />
														<span>Salin Kunci</span>
													</>
												)}
											</Button>
										</div>
									)}
								</div>
							)}
						</div>
					)}

					{/* Controlled Pseudonymization Panel for Erasure Requests */}
					{isErasure && (
						<div className="border border-destructive/40 bg-destructive/5 p-4 space-y-2.5 text-xs">
							<div className="flex items-start gap-2">
								<ShieldCheck className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
								<div className="space-y-1">
									<p className="font-semibold uppercase tracking-wider text-destructive">
										Kebijakan Penghapusan Terkendali (UU PDP Pasal 8 &amp; 42
										jo. UU KUP Pasal 28:11)
									</p>
									<p className="text-muted-foreground leading-relaxed">
										Eksekusi menghapus seluruh sesi, akun autentikasi, alamat,
										keranjang, dan wishlist serta mempseudonimkan PII pengguna,{" "}
										<strong className="text-foreground">
											tanpa menghapus arsip pembukuan transaksi 10 tahun
										</strong>{" "}
										(<code className="font-mono">orders</code> &amp;{" "}
										<code className="font-mono">payments</code> diputus tautan{" "}
										<code className="font-mono">user_id = NULL</code> dan
										di-masking setelah jendela retur H+7 berakhir).
									</p>
								</div>
							</div>

							{!isAdmin && (
								<div className="flex items-center gap-2 border border-border bg-background px-3 py-2 text-[11px] text-muted-foreground">
									<Lock className="h-3.5 w-3.5 shrink-0" />
									<span>
										Role <code className="font-mono">{actorRole}</code> dapat
										memproses verifikasi awal. Eksekusi pseudonimisasi permanen
										hanya dapat dijalankan oleh{" "}
										<code className="font-mono text-foreground">admin</code>{" "}
										(Super Admin / DPO).
									</span>
								</div>
							)}
						</div>
					)}

					{/* Resolution Form (Mandatory resolution_notes for Lembaga PDP audit) */}
					<form
						onSubmit={(e) => {
							e.preventDefault();
							e.stopPropagation();
							void form.handleSubmit();
						}}
						className="space-y-4"
					>
						{serverError && (
							<div
								role="alert"
								className="flex items-start gap-2 border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive"
							>
								<AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
								<span>{serverError}</span>
							</div>
						)}

						<form.AppField name="status">
							{(field) => (
								<field.SelectField
									label={
										isErasure
											? "Pembaruan Status Interim / Penolakan"
											: "Status Resolusi Tiket"
									}
									options={availableStatusOptions}
									disabled={
										updateStatusMutation.isPending ||
										anonymizeByDsrMutation.isPending
									}
								/>
							)}
						</form.AppField>

						<form.AppField name="resolutionNotes">
							{(field) => (
								<field.TextareaField
									label="Catatan Audit Resolusi (Wajib — Bukti Lembaga PDP)"
									description="Jelaskan dasar hukum, verifikasi identitas subjek data, serta tindakan pemenuhan hak yang dilakukan (min. 10 karakter)."
									rows={3}
									disabled={
										updateStatusMutation.isPending ||
										anonymizeByDsrMutation.isPending
									}
									placeholder="Contoh: Identitas subjek data terverifikasi; salinan portabilitas terenkripsi AES-256-GCM telah dikirim melalui saluran terotorisasi."
								/>
							)}
						</form.AppField>

						<div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border">
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={onClose}
								disabled={
									updateStatusMutation.isPending ||
									anonymizeByDsrMutation.isPending
								}
							>
								Batal
							</Button>

							<div className="flex flex-wrap items-center gap-2">
								{isErasure &&
									isAdmin &&
									ticket.userId &&
									(confirmErasure ? (
										<div className="flex items-center gap-1.5">
											<Button
												type="button"
												variant="outline"
												size="sm"
												disabled={anonymizeByDsrMutation.isPending}
												onClick={() => void handleExecutePseudonymization()}
												className="border-destructive bg-destructive text-destructive-foreground hover:bg-destructive/90 hover:text-destructive-foreground"
											>
												<UserX className="h-3.5 w-3.5" />
												<span>
													{anonymizeByDsrMutation.isPending
														? "Mengeksekusi..."
														: "Konfirmasi Hapus PII Permanen"}
												</span>
											</Button>
											<Button
												type="button"
												variant="ghost"
												size="sm"
												disabled={anonymizeByDsrMutation.isPending}
												onClick={() => setConfirmErasure(false)}
											>
												Batal
											</Button>
										</div>
									) : (
										<Button
											type="button"
											variant="outline"
											size="sm"
											onClick={() => setConfirmErasure(true)}
											className="border-destructive/60 text-destructive hover:bg-destructive hover:text-destructive-foreground"
										>
											<UserX className="h-3.5 w-3.5" />
											<span>
												Eksekusi Pseudonimisasi Terkontrol (Preserve 10Y Audit)
											</span>
										</Button>
									))}

								<form.AppForm>
									<form.SubmitButton
										isPending={updateStatusMutation.isPending}
										icon={<CheckCircle2 className="h-3.5 w-3.5" />}
									>
										{isErasure
											? "Simpan Status Interim"
											: "Simpan Resolusi DSR"}
									</form.SubmitButton>
								</form.AppForm>
							</div>
						</div>
					</form>
				</>
			)}
		</div>
	);
}

export function DsrResolutionDialog({
	open,
	onOpenChange,
	ticket,
	actorRole,
}: DsrResolutionDialogProps) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<AnimatePresence>
				{open && ticket ? (
					<DialogContent className="max-w-2xl p-6 gap-5">
						<div className="space-y-1 pr-10">
							<DialogTitle>
								Konsol Resolusi Hak Subjek Data (UU PDP)
							</DialogTitle>
							<DialogDescription className="text-xs">
								Verifikasi, ekspor salinan terenkripsi, atau eksekusi
								pseudonimisasi terkontrol dalam batas 72 jam kalender PP
								33/2026.
							</DialogDescription>
						</div>

						<DsrResolutionContent
							key={ticket.id}
							ticket={ticket}
							actorRole={actorRole}
							onClose={() => onOpenChange(false)}
						/>
					</DialogContent>
				) : null}
			</AnimatePresence>
		</Dialog>
	);
}
