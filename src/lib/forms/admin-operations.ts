import { formOptions } from "@tanstack/react-form";
import type {
	BanDurationPreset,
	RbacRoleValue,
} from "@/shared/schemas/admin-users";
import type { ShipOrderInput } from "@/shared/schemas/orders";
import type { ADMIN_MUTABLE_DSR_STATUSES } from "@/shared/schemas/privacy";

export const dsrResolutionFormOpts = formOptions({
	defaultValues: {
		status: "in_progress" as (typeof ADMIN_MUTABLE_DSR_STATUSES)[number],
		resolutionNotes: "",
	},
});

export const inputAwbFormOpts = formOptions({
	defaultValues: {
		awbNumber: "",
	} satisfies ShipOrderInput,
});

export const rejectRmaFormOpts = formOptions({
	defaultValues: {
		action: "reject" as const,
		notes: "",
	},
});

export const BAN_DURATION_OPTIONS: ReadonlyArray<{
	value: BanDurationPreset;
	label: string;
}> = [
	{ value: "24h", label: "24 Jam (Suspensi Sementara)" },
	{ value: "7d", label: "7 Hari" },
	{ value: "30d", label: "30 Hari" },
	{ value: "90d", label: "90 Hari" },
	{ value: "permanent", label: "Permanen (Tanpa Batas Kedaluwarsa)" },
];

export const userBanFormOpts = formOptions({
	defaultValues: {
		banReason: "",
		durationPreset: "30d" as BanDurationPreset,
	},
});

export const ROLE_OPTIONS: ReadonlyArray<{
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

export const userRoleFormOpts = formOptions({
	defaultValues: {
		role: "customer" as RbacRoleValue,
	},
});
