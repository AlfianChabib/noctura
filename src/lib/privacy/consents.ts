import {
	ACTIVE_PRIVACY_POLICY_VERSION,
	type ConsentType,
	type MandatoryConsentMapInput,
} from "@/shared/schemas/privacy";

export interface ConsentValuesState {
	privacy_policy: boolean;
	terms: boolean;
	marketing_email: boolean;
	marketing_wa: boolean;
}

export function createInitialConsentValues(
	overrides?: Partial<ConsentValuesState>,
): ConsentValuesState {
	return {
		privacy_policy: overrides?.privacy_policy ?? false,
		terms: overrides?.terms ?? false,
		marketing_email: overrides?.marketing_email ?? false,
		marketing_wa: overrides?.marketing_wa ?? false,
	};
}

export function toMandatoryConsentPayload(
	values: ConsentValuesState,
	policyVersion = ACTIVE_PRIVACY_POLICY_VERSION,
): MandatoryConsentMapInput {
	return {
		privacy_policy: values.privacy_policy,
		terms: values.terms,
		marketing_email: values.marketing_email,
		marketing_wa: values.marketing_wa,
		policyVersion,
	};
}

export interface ConsentItemMeta {
	type: ConsentType;
	title: string;
	description: string;
	requiredInFlow: boolean;
	documentHref?: "/privacy-policy" | "/terms";
	documentLabel?: string;
}

export const CONSENT_ITEMS: readonly ConsentItemMeta[] = [
	{
		type: "privacy_policy",
		title: "Kebijakan Privasi & Pemrosesan Data (UU PDP No. 27/2022)",
		description:
			"Saya menyetujui pengumpulan dan pemrosesan data pribadi untuk pemenuhan pesanan, pengiriman, dan layanan pelanggan sesuai kebijakan yang berlaku.",
		requiredInFlow: true,
		documentHref: "/privacy-policy",
		documentLabel: "Baca Kebijakan Privasi",
	},
	{
		type: "terms",
		title: "Syarat & Ketentuan Layanan Noctura",
		description:
			"Saya telah membaca dan menyetujui Syarat & Ketentuan transaksi, retur H+7, serta retensi dokumen pembukuan 10 tahun sesuai UU KUP.",
		requiredInFlow: true,
		documentHref: "/terms",
		documentLabel: "Baca Syarat & Ketentuan",
	},
	{
		type: "marketing_email",
		title: "Pembaruan Koleksi & Penawaran via Email (Opsional)",
		description:
			"Kirimkan informasi rilis koleksi terbatas, editorial, dan penawaran khusus melalui alamat email terdaftar.",
		requiredInFlow: false,
	},
	{
		type: "marketing_wa",
		title: "Notifikasi Stok & Promosi via WhatsApp (Opsional)",
		description:
			"Kirimkan pemberitahuan restock ukuran favorit dan informasi eksklusif melalui WhatsApp.",
		requiredInFlow: false,
	},
] as const;
