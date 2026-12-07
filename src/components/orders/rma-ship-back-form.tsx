import { AlertCircle, Truck } from "lucide-react";
import { useState } from "react";
import { useAppForm } from "@/components/form";
import {
	createEmptyShipBackFormValues,
	shipBackFormOpts,
	validateShipBackWithZod,
} from "@/lib/forms/rma";
import { RETURN_COURIER_OPTIONS } from "@/lib/orders/rma";
import { ReturnApiError, useShipBackRmaMutation } from "@/lib/queries/returns";

export interface RmaShipBackFormProps {
	orderId: string;
	returnId: string;
	rmaNumber: string;
}

export function RmaShipBackForm({
	orderId,
	returnId,
	rmaNumber,
}: RmaShipBackFormProps) {
	const shipBackMutation = useShipBackRmaMutation(orderId);
	const [serverError, setServerError] = useState<string | null>(null);

	const form = useAppForm({
		...shipBackFormOpts,
		defaultValues: createEmptyShipBackFormValues("jne"),
		validators: {
			onSubmit: ({ value }) => validateShipBackWithZod(value),
		},
		onSubmit: async ({ value }) => {
			setServerError(null);
			try {
				await shipBackMutation.mutateAsync({
					returnId,
					payload: value,
				});
			} catch (err) {
				setServerError(
					err instanceof ReturnApiError
						? err.message
						: "Gagal menyimpan resi pengiriman balik.",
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
			className="space-y-4 border border-border bg-muted/15 p-4"
		>
			<div className="space-y-1">
				<p className="text-xs font-medium text-foreground">
					Input Nomor Resi Pengiriman Balik ({rmaNumber})
				</p>
				<p className="text-[11px] text-muted-foreground">
					Kirimkan paket ke gudang Noctura lalu masukkan kurir dan nomor resi
					AWB agar tim QC kami dapat melacak kedatangan paket Anda.
				</p>
			</div>

			{serverError && (
				<div
					role="alert"
					className="flex items-start gap-2 border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
				>
					<AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
					<span>{serverError}</span>
				</div>
			)}

			<div className="grid gap-4 sm:grid-cols-2">
				<form.AppField name="returnCourier">
					{(field) => (
						<field.SelectField
							label="Kurir Pengiriman Balik"
							options={RETURN_COURIER_OPTIONS}
						/>
					)}
				</form.AppField>

				<form.AppField name="returnAwb">
					{(field) => (
						<field.InputField
							label="Nomor Resi (AWB)"
							placeholder="Contoh: JNE1234567890"
							inputClassName="font-mono uppercase"
						/>
					)}
				</form.AppField>
			</div>

			<div className="flex justify-end">
				<form.AppForm>
					<form.SubmitButton
						isPending={shipBackMutation.isPending}
						icon={<Truck className="h-3.5 w-3.5" />}
						className="rounded-none text-xs uppercase tracking-wider"
					>
						Simpan Resi Pengembalian
					</form.SubmitButton>
				</form.AppForm>
			</div>
		</form>
	);
}
