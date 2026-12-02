import { formOptions } from "@tanstack/react-form";
import { AnimatePresence } from "framer-motion";
import { AlertCircle, Ban, CheckCircle2, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { useAppForm, validateWithZodSchema } from "@/components/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	useBanUserMutation,
	useUnbanUserMutation,
} from "@/lib/queries/admin-users";
import {
	type AdminUserRowDto,
	type BanDurationPreset,
	userBanFormSchema,
} from "@/shared/schemas/admin-users";
import { toastActions } from "@/store/toast.store";

export interface UserBanDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	user: AdminUserRowDto | null;
	currentAdminId: string;
}

const BAN_DURATION_OPTIONS: ReadonlyArray<{
	value: BanDurationPreset;
	label: string;
}> = [
	{ value: "24h", label: "24 Jam (Suspensi Sementara)" },
	{ value: "7d", label: "7 Hari" },
	{ value: "30d", label: "30 Hari" },
	{ value: "90d", label: "90 Hari" },
	{ value: "permanent", label: "Permanen (Tanpa Batas Kedaluwarsa)" },
];

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	dateStyle: "medium",
	timeStyle: "short",
});

const userBanFormOpts = formOptions({
	defaultValues: {
		banReason: "",
		durationPreset: "30d" as BanDurationPreset,
	},
});

function UserBanForm({
	user,
	currentAdminId,
	onClose,
}: {
	user: AdminUserRowDto;
	currentAdminId: string;
	onClose: () => void;
}) {
	const banMutation = useBanUserMutation();
	const unbanMutation = useUnbanUserMutation();
	const [serverError, setServerError] = useState<string | null>(null);

	const isSelf = user.id === currentAdminId;
	const isAnonymized = user.deletedAt !== null;

	const form = useAppForm({
		...userBanFormOpts,
		validators: {
			onSubmit: ({ value }) =>
				validateWithZodSchema(
					userBanFormSchema,
					{
						banReason: value.banReason.trim(),
						durationPreset: value.durationPreset,
					},
					"Periksa alasan pembekuan dan durasi ban akun.",
				),
		},
		onSubmit: async ({ value }) => {
			setServerError(null);
			try {
				const parsed = userBanFormSchema.parse({
					banReason: value.banReason.trim(),
					durationPreset: value.durationPreset,
				});
				await banMutation.mutateAsync({
					userId: user.id,
					banReason: parsed.banReason,
					durationPreset: parsed.durationPreset,
				});
				toastActions.success(
					"Akun Pengguna Dibekukan",
					`${user.email} telah di-ban dan seluruh sesi aktifnya diputus seketika.`,
				);
				onClose();
			} catch (err) {
				setServerError(
					err instanceof Error
						? err.message
						: "Gagal membekukan akun pengguna.",
				);
			}
		},
	});

	const handleUnban = async () => {
		setServerError(null);
		try {
			await unbanMutation.mutateAsync(user.id);
			toastActions.success(
				"Akun Diaktifkan Kembali",
				`Pembekuan akun ${user.email} telah dicabut.`,
			);
			onClose();
		} catch (err) {
			setServerError(
				err instanceof Error
					? err.message
					: "Gagal mengaktifkan kembali akun pengguna.",
			);
		}
	};

	return (
		<div className="space-y-5">
			<div className="border border-border bg-secondary/25 p-4 space-y-2 text-xs">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div>
						<p className="font-medium text-foreground text-sm">{user.name}</p>
						<p className="font-mono text-[11px] text-muted-foreground">
							{user.email}
						</p>
					</div>
					<Badge
						variant={user.banned ? "danger" : "success"}
						className="font-mono uppercase"
					>
						{user.banned ? "Status: Banned" : "Status: Aktif"}
					</Badge>
				</div>
			</div>

			{isSelf && (
				<div className="flex items-start gap-2 border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
					<AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
					<span>Super Admin tidak dapat membekukan akunnya sendiri.</span>
				</div>
			)}

			{isAnonymized && (
				<div className="flex items-start gap-2 border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
					<AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
					<span>
						Akun ini telah dianonimkan secara permanen (UU PDP) dan terkunci
						selamanya.
					</span>
				</div>
			)}

			{serverError && (
				<div
					role="alert"
					className="flex items-start gap-2 border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive"
				>
					<AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
					<span>{serverError}</span>
				</div>
			)}

			{user.banned && !isAnonymized ? (
				<div className="space-y-4">
					<div className="border border-destructive/40 bg-destructive/5 p-4 space-y-2 text-xs">
						<p className="font-semibold uppercase tracking-wider text-destructive flex items-center gap-1.5">
							<ShieldAlert className="h-4 w-4" />
							<span>Informasi Pembekuan Aktif</span>
						</p>
						<p className="text-foreground">
							<strong>Alasan:</strong>{" "}
							{user.banReason || "Tidak ada catatan alasan."}
						</p>
						<p className="font-mono text-[11px] text-muted-foreground">
							Berlaku hingga:{" "}
							{user.banExpires
								? DATE_TIME_FORMATTER.format(new Date(user.banExpires))
								: "Permanen (tanpa batas waktu)"}
						</p>
					</div>

					<div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={onClose}
							disabled={unbanMutation.isPending}
						>
							Tutup
						</Button>
						<Button
							type="button"
							variant="default"
							size="sm"
							disabled={unbanMutation.isPending}
							onClick={() => void handleUnban()}
						>
							<CheckCircle2 className="h-3.5 w-3.5" />
							<span>
								{unbanMutation.isPending
									? "Memproses..."
									: "Aktifkan Kembali Akun (Unban)"}
							</span>
						</Button>
					</div>
				</div>
			) : (
				<form
					onSubmit={(e) => {
						e.preventDefault();
						e.stopPropagation();
						void form.handleSubmit();
					}}
					className="space-y-4"
				>
					<div className="border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-xs text-muted-foreground">
						Membekukan akun melalui{" "}
						<code className="font-mono text-foreground">
							authClient.admin.banUser()
						</code>{" "}
						akan{" "}
						<strong className="text-foreground">
							langsung memutus seluruh sesi aktif
						</strong>{" "}
						dan menolak setiap upaya login baru hingga masa ban berakhir atau
						dicabut.
					</div>

					<form.AppField name="durationPreset">
						{(field) => (
							<field.SelectField
								label="Masa Berlaku Pembekuan (ban_expires)"
								options={BAN_DURATION_OPTIONS.map((opt) => ({
									value: opt.value,
									label: opt.label,
								}))}
								disabled={isSelf || isAnonymized || banMutation.isPending}
							/>
						)}
					</form.AppField>

					<form.AppField name="banReason">
						{(field) => (
							<field.TextareaField
								label="Alasan Pembekuan Akun (ban_reason)"
								description="Wajib diisi (min. 5 karakter). Ditampilkan saat akses pengguna ditolak dan dicatat di log audit."
								rows={3}
								disabled={isSelf || isAnonymized || banMutation.isPending}
								placeholder="Contoh: Terindikasi transaksi penipuan / penyalahgunaan voucher berulang."
							/>
						)}
					</form.AppField>

					<div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={onClose}
							disabled={banMutation.isPending}
						>
							Batal
						</Button>
						<form.AppForm>
							<form.SubmitButton
								isPending={banMutation.isPending}
								disabled={isSelf || isAnonymized}
								className="border-destructive bg-destructive text-destructive-foreground hover:bg-destructive/90"
								icon={<Ban className="h-3.5 w-3.5" />}
							>
								Bekukan Akun Sekarang
							</form.SubmitButton>
						</form.AppForm>
					</div>
				</form>
			)}
		</div>
	);
}

export function UserBanDialog({
	open,
	onOpenChange,
	user,
	currentAdminId,
}: UserBanDialogProps) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<AnimatePresence>
				{open && user ? (
					<DialogContent className="max-w-lg p-6 gap-5">
						<div className="space-y-1 pr-10">
							<DialogTitle>
								{user.banned
									? "Kelola Pembekuan Akun Pengguna"
									: "Bekukan (Ban) Akun Pengguna"}
							</DialogTitle>
							<DialogDescription className="text-xs">
								Pengendalian keamanan akses pengguna via Better Auth Admin
								Plugin.
							</DialogDescription>
						</div>

						<UserBanForm
							key={user.id}
							user={user}
							currentAdminId={currentAdminId}
							onClose={() => onOpenChange(false)}
						/>
					</DialogContent>
				) : null}
			</AnimatePresence>
		</Dialog>
	);
}
