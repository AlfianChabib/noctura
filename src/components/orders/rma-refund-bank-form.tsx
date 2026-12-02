import { AlertCircle, CheckCircle2, Landmark } from "lucide-react";
import { useState } from "react";
import {
	ReturnApiError,
	useSubmitRefundBankInfoMutation,
} from "@/lib/queries/returns";
import { INDONESIAN_BANK_OPTIONS } from "@/shared/schemas/refunds";
import type { RmaRefundSummaryDto } from "@/shared/schemas/returns";
import {
	createEmptyManualBankFormValues,
	manualBankFormOpts,
	useRmaAppForm,
	validateManualBankWithZod,
} from "./rma-form-config";

export interface RmaRefundBankFormProps {
	orderId: string;
	returnId: string;
	rmaNumber: string;
	existingRefund: RmaRefundSummaryDto | null;
	requiresManualTransfer: boolean;
}

const BANK_SELECT_OPTIONS = INDONESIAN_BANK_OPTIONS.map((bank) => ({
	value: bank,
	label: bank,
}));

export function RmaRefundBankForm({
	orderId,
	returnId,
	rmaNumber,
	existingRefund,
	requiresManualTransfer,
}: RmaRefundBankFormProps) {
	const submitBankMutation = useSubmitRefundBankInfoMutation(orderId);
	const [serverError, setServerError] = useState<string | null>(null);
	const [savedNotice, setSavedNotice] = useState(false);

	const initialBank = existingRefund?.manualBankInfo;
	const isLocked =
		existingRefund?.status === "confirmed" ||
		existingRefund?.status === "processing";

	const form = useRmaAppForm({
		...manualBankFormOpts,
		defaultValues: createEmptyManualBankFormValues({
			bankName: initialBank?.bankName ?? "BCA",
			accountNumber: initialBank?.accountNumber ?? "",
			accountHolderName: initialBank?.accountHolderName ?? "",
		}),
		validators: {
			onSubmit: ({ value }) => validateManualBankWithZod(value),
		},
		onSubmit: async ({ value }) => {
			setServerError(null);
			setSavedNotice(false);
			try {
				await submitBankMutation.mutateAsync({
					returnId,
					payload: value,
				});
				setSavedNotice(true);
			} catch (err) {
				setServerError(
					err instanceof ReturnApiError
						? err.message
						: "Gagal menyimpan data rekening tujuan refund.",
				);
			}
		},
	});

	if (isLocked) {
		return null;
	}

	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				e.stopPropagation();
				void form.handleSubmit();
			}}
			className="space-y-4 border border-border bg-muted/15 p-4"
		>
			<div className="space-y-1">
				<p className="text-xs font-medium text-foreground">
					Data Rekening Tujuan Transfer Refund ({rmaNumber})
				</p>
				<p className="text-[11px] text-muted-foreground leading-relaxed">
					{requiresManualTransfer
						? "Metode pembayaran pesanan ini menggunakan transfer manual (Virtual Account / gerai ritel / BNPL). Masukkan rekening bank aktif atas nama Anda untuk menerima pengembalian dana setelah lolos QC."
						: "Opsional sebagai cadangan apabila kanal pembayaran online melewati batas waktu refund Midtrans."}
				</p>
			</div>

			{savedNotice && (
				<div
					role="status"
					className="flex items-start gap-2 border border-emerald-500/40 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400"
				>
					<CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
					<span>Data rekening bank tujuan refund berhasil disimpan.</span>
				</div>
			)}

			{serverError && (
				<div
					role="alert"
					className="flex items-start gap-2 border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
				>
					<AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
					<span>{serverError}</span>
				</div>
			)}

			<div className="grid gap-4 sm:grid-cols-3">
				<form.AppField name="bankName">
					{(field) => (
						<field.SelectField
							label="Bank Tujuan"
							options={BANK_SELECT_OPTIONS}
						/>
					)}
				</form.AppField>

				<form.AppField name="accountNumber">
					{(field) => (
						<field.InputField
							label="Nomor Rekening"
							placeholder="Contoh: 1234567890"
							inputClassName="font-mono"
						/>
					)}
				</form.AppField>

				<form.AppField name="accountHolderName">
					{(field) => (
						<field.InputField
							label="Nama Pemilik Rekening"
							placeholder="Sesuai buku tabungan"
						/>
					)}
				</form.AppField>
			</div>

			<div className="flex justify-end">
				<form.AppForm>
					<form.SubmitButton
						isPending={submitBankMutation.isPending}
						icon={<Landmark className="h-3.5 w-3.5" />}
						className="rounded-none text-xs uppercase tracking-wider"
					>
						{initialBank
							? "Perbarui Rekening Refund"
							: "Simpan Rekening Refund"}
					</form.SubmitButton>
				</form.AppForm>
			</div>
		</form>
	);
}
