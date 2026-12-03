import { Link } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { useId } from "react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import {
	ACTIVE_PRIVACY_POLICY_VERSION,
	type ConsentType,
	type MandatoryConsentMapInput,
} from "@/shared/schemas/privacy";

export type ConsentCheckboxesMode = "registration" | "checkout" | "preferences";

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

interface ConsentItemMeta {
	type: ConsentType;
	title: string;
	description: string;
	requiredInFlow: boolean;
	documentHref?: "/privacy-policy" | "/terms";
	documentLabel?: string;
}

const CONSENT_ITEMS: readonly ConsentItemMeta[] = [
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

export interface ConsentCheckboxesProps {
	mode: ConsentCheckboxesMode;
	values: ConsentValuesState;
	onChange: (nextValues: ConsentValuesState) => void;
	policyVersion?: string;
	errors?: Partial<Record<ConsentType, string>>;
	disabled?: boolean;
	idPrefix?: string;
	className?: string;
}

export function ConsentCheckboxes({
	mode,
	values,
	onChange,
	policyVersion = ACTIVE_PRIVACY_POLICY_VERSION,
	errors,
	disabled = false,
	idPrefix,
	className,
}: ConsentCheckboxesProps) {
	const generatedId = useId();
	const prefix = idPrefix ?? generatedId;

	const handleToggle = (type: ConsentType, checked: boolean) => {
		onChange({
			...values,
			[type]: checked,
		});
	};

	return (
		<div
			className={cn(
				"border border-border bg-muted/15 p-4 space-y-3.5",
				className,
			)}
		>
			<div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
				<div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-foreground">
					<ShieldCheck className="h-3.5 w-3.5 stroke-[1.5] text-primary" />
					<span>
						{mode === "preferences"
							? "Preferensi Persetujuan Data"
							: "Persetujuan Privasi (UU PDP)"}
					</span>
				</div>
				<Badge
					variant="outline"
					className="font-mono text-[10px] uppercase tracking-wider"
				>
					Kebijakan {policyVersion}
				</Badge>
			</div>

			<div className="space-y-3">
				{CONSENT_ITEMS.map((item) => {
					const inputId = `${prefix}-${item.type}`;
					const isChecked = values[item.type];
					const isReadOnlyMandatory =
						mode === "preferences" && item.requiredInFlow;
					const fieldError = errors?.[item.type];

					return (
						<div key={item.type} className="space-y-1">
							<div className="flex items-start gap-2.5">
								<Checkbox
									id={inputId}
									checked={isChecked}
									disabled={disabled || isReadOnlyMandatory}
									aria-invalid={Boolean(fieldError)}
									onCheckedChange={(next) =>
										handleToggle(item.type, Boolean(next))
									}
									className="mt-0.5"
								/>
								<div className="flex-1 space-y-0.5">
									<label
										htmlFor={inputId}
										className={cn(
											"block text-xs font-medium leading-snug text-foreground",
											!(disabled || isReadOnlyMandatory) && "cursor-pointer",
										)}
									>
										<span>{item.title}</span>
										{item.requiredInFlow && mode !== "preferences" && (
											<span className="ml-1 text-destructive">*</span>
										)}
										{isReadOnlyMandatory && (
											<span className="ml-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
												({isChecked ? "Aktif" : "Belum Tercatat"})
											</span>
										)}
									</label>
									<p className="text-[11px] leading-relaxed text-muted-foreground">
										{item.description}
										{item.documentHref && item.documentLabel && (
											<>
												{" "}
												<a
													href={item.documentHref}
													target="_blank"
													rel="noopener noreferrer"
													className="font-medium text-foreground underline underline-offset-4 hover:opacity-80"
												>
													{item.documentLabel} ({policyVersion})
												</a>
												.
											</>
										)}
									</p>
								</div>
							</div>
							{fieldError && (
								<p role="alert" className="pl-6 text-[11px] text-destructive">
									{fieldError}
								</p>
							)}
						</div>
					);
				})}
			</div>

			{mode !== "preferences" && (
				<p className="border-t border-border pt-2.5 text-[11px] leading-relaxed text-muted-foreground">
					Setiap pilihan dicatat beserta alamat IP dan versi kebijakan sesuai
					Pasal 24 UU PDP No. 27/2022. Anda dapat mencabut persetujuan kapan
					saja melalui{" "}
					<Link
						to="/privacy"
						className="underline underline-offset-4 text-foreground hover:opacity-80"
					>
						Pusat Privasi
					</Link>
					.
				</p>
			)}
		</div>
	);
}
