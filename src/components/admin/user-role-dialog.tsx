import { formOptions } from "@tanstack/react-form";
import { AnimatePresence } from "framer-motion";
import { AlertCircle, Shield, ShieldCheck } from "lucide-react";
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
import { useSetUserRoleMutation } from "@/lib/queries/admin-users";
import {
	type AdminUserRowDto,
	RBAC_ROLE_VALUES,
	type RbacRoleValue,
	userRoleFormSchema,
} from "@/shared/schemas/admin-users";
import { toastActions } from "@/store/toast.store";

export interface UserRoleDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	user: AdminUserRowDto | null;
	currentAdminId: string;
}

const ROLE_OPTIONS: ReadonlyArray<{
	value: RbacRoleValue;
	label: string;
	privileges: string;
}> = [
	{
		value: "customer",
		label: "Customer (customer)",
		privileges:
			"Belanja storefront, kelola profil/alamat, riwayat pesanan, pengajuan retur, dan pusat privasi.",
	},
	{
		value: "warehouse_staff",
		label: "Warehouse Staff (warehouse_staff)",
		privileges:
			"Akses pemrosesan pengemasan pesanan, cetak slip, input resi AWB, penyesuaian stok, dan QC gudang.",
	},
	{
		value: "cs_staff",
		label: "Customer Service (cs_staff)",
		privileges:
			"Meninjau tiket RMA retur/tukar ukuran, membaca antrean DSR UU PDP, dan memproses ekspor portabilitas.",
	},
	{
		value: "merchandiser",
		label: "Merchandiser (merchandiser)",
		privileges:
			"Mengelola katalog produk, varian SKU, harga, panduan ukuran, koleksi, dan promosi.",
	},
	{
		value: "admin",
		label: "Super Admin (admin)",
		privileges:
			"Akses penuh seluruh operasional, manajemen pengguna & RBAC, impersonasi, refund, dan pseudonimisasi UU PDP.",
	},
];

const userRoleFormOpts = formOptions({
	defaultValues: {
		role: "customer" as RbacRoleValue,
	},
});

function UserRoleForm({
	user,
	currentAdminId,
	onClose,
}: {
	user: AdminUserRowDto;
	currentAdminId: string;
	onClose: () => void;
}) {
	const setRoleMutation = useSetUserRoleMutation();
	const [serverError, setServerError] = useState<string | null>(null);

	const isSelf = user.id === currentAdminId;
	const isAnonymized = user.deletedAt !== null;
	const initialRole = (RBAC_ROLE_VALUES as readonly string[]).includes(
		user.role,
	)
		? (user.role as RbacRoleValue)
		: "customer";

	const form = useAppForm({
		...userRoleFormOpts,
		defaultValues: {
			role: initialRole,
		},
		validators: {
			onSubmit: ({ value }) =>
				validateWithZodSchema(
					userRoleFormSchema,
					value,
					"Pilih role RBAC yang valid.",
				),
		},
		onSubmit: async ({ value }) => {
			setServerError(null);
			try {
				const parsed = userRoleFormSchema.parse(value);
				await setRoleMutation.mutateAsync({
					userId: user.id,
					role: parsed.role,
				});
				toastActions.success(
					"Role Pengguna Diperbarui",
					`Hak akses ${user.email} kini ditetapkan sebagai ${parsed.role}.`,
				);
				onClose();
			} catch (err) {
				setServerError(
					err instanceof Error
						? err.message
						: "Gagal memperbarui role pengguna.",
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
			className="space-y-5"
		>
			<div className="border border-border bg-secondary/25 p-4 space-y-2 text-xs">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div>
						<p className="font-medium text-foreground text-sm">{user.name}</p>
						<p className="font-mono text-[11px] text-muted-foreground">
							{user.email}
						</p>
					</div>
					<Badge variant="outline" className="font-mono uppercase">
						Role Saat Ini: {user.role}
					</Badge>
				</div>
			</div>

			{isSelf && (
				<div className="flex items-start gap-2 border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
					<AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
					<span>
						Super Admin tidak dapat mengubah role akunnya sendiri untuk mencegah
						kehilangan akses kontrol sistem.
					</span>
				</div>
			)}

			{isAnonymized && (
				<div className="flex items-start gap-2 border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
					<AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
					<span>
						Akun ini telah dianonimkan secara permanen sesuai UU PDP dan tidak
						dapat diberikan hak akses kembali.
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

			<form.AppField name="role">
				{(field) => (
					<div className="space-y-3">
						<field.SelectField
							label="Tetapkan Role RBAC Baru"
							options={ROLE_OPTIONS.map((opt) => ({
								value: opt.value,
								label: opt.label,
							}))}
							disabled={isSelf || isAnonymized || setRoleMutation.isPending}
						/>
						<div className="border border-border bg-muted/20 p-3 text-xs space-y-1">
							<p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
								<Shield className="h-3 w-3 text-primary" />
								<span>Cakupan Hak Akses Role Terpilih</span>
							</p>
							<p className="text-foreground leading-relaxed">
								{ROLE_OPTIONS.find((opt) => opt.value === field.state.value)
									?.privileges ?? ""}
							</p>
						</div>
					</div>
				)}
			</form.AppField>

			<div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={onClose}
					disabled={setRoleMutation.isPending}
				>
					Batal
				</Button>
				<form.AppForm>
					<form.SubmitButton
						isPending={setRoleMutation.isPending}
						disabled={isSelf || isAnonymized}
						icon={<ShieldCheck className="h-3.5 w-3.5" />}
					>
						Simpan Role RBAC
					</form.SubmitButton>
				</form.AppForm>
			</div>
		</form>
	);
}

export function UserRoleDialog({
	open,
	onOpenChange,
	user,
	currentAdminId,
}: UserRoleDialogProps) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<AnimatePresence>
				{open && user ? (
					<DialogContent className="max-w-lg p-6 gap-5">
						<div className="space-y-1 pr-10">
							<DialogTitle>Pengaturan Role &amp; Hak Akses RBAC</DialogTitle>
							<DialogDescription className="text-xs">
								Menggunakan{" "}
								<code className="font-mono text-foreground">
									authClient.admin.setRole()
								</code>{" "}
								Better Auth dengan pencatatan audit otomatis.
							</DialogDescription>
						</div>

						<UserRoleForm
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
