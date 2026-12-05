import { formOptions } from "@tanstack/react-form";
import { XCircle } from "lucide-react";
import { useState } from "react";
import { useAppForm, validateWithZodSchema } from "@/components/form";
import { Button } from "@/components/ui/button";
import { useReviewRmaMutation } from "@/lib/queries/admin-refunds";
import { ReturnApiError } from "@/lib/queries/returns";
import { reviewRmaRequestSchema } from "@/shared/schemas/returns";
import { toastActions } from "@/store/toast.store";

const rejectFormOpts = formOptions({
	defaultValues: {
		action: "reject" as const,
		notes: "",
	},
});

export interface RejectRmaFormProps {
	returnId: string;
	rmaNumber: string;
	onCancel: () => void;
}

export function RejectRmaForm({
	returnId,
	rmaNumber,
	onCancel,
}: RejectRmaFormProps) {
	const reviewMutation = useReviewRmaMutation();
	const [serverError, setServerError] = useState<string | null>(null);

	const form = useAppForm({
		...rejectFormOpts,
		validators: {
			onSubmit: ({ value }) =>
				validateWithZodSchema(
					reviewRmaRequestSchema,
					{
						action: "reject",
						notes: value.notes.trim(),
					},
					"Alasan penolakan wajib diisi minimal 5 karakter.",
				),
		},
		onSubmit: async ({ value }) => {
			setServerError(null);
			try {
				await reviewMutation.mutateAsync({
					returnId,
					payload: {
						action: "reject",
						notes: value.notes.trim(),
					},
				});
				toastActions.success(
					`Tiket ${rmaNumber} Ditolak`,
					"Status diperbarui dan email pemberitahuan dikirim ke pembeli.",
				);
				onCancel();
			} catch (err) {
				setServerError(
					err instanceof ReturnApiError
						? err.message
						: "Gagal menolak pengajuan RMA.",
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
			className="border border-destructive/40 bg-destructive/5 p-4 space-y-3"
		>
			<form.AppField name="notes">
				{(field) => (
					<field.TextareaField
						label="Alasan Penolakan RMA (Wajib)"
						rows={3}
						placeholder="Contoh: Foto hangtag tidak terlihat jelas atau batas pengajuan H+7 telah terlewati."
						description="Catatan ini akan ditampilkan kepada pelanggan dan dikirim melalui email."
					/>
				)}
			</form.AppField>

			{serverError && (
				<p className="text-xs text-destructive" role="alert">
					{serverError}
				</p>
			)}

			<div className="flex items-center justify-end gap-2">
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={onCancel}
					disabled={reviewMutation.isPending}
				>
					Batal
				</Button>
				<form.AppForm>
					<form.SubmitButton
						isPending={reviewMutation.isPending}
						variant="outline"
						className="border-destructive text-destructive hover:bg-destructive hover:text-destructive-foreground"
						icon={<XCircle className="h-3.5 w-3.5" />}
					>
						Konfirmasi Tolak Pengajuan
					</form.SubmitButton>
				</form.AppForm>
			</div>
		</form>
	);
}
