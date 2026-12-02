import { formOptions } from "@tanstack/react-form";
import { AnimatePresence } from "framer-motion";
import { AlertCircle, Info, Truck } from "lucide-react";
import { useState } from "react";
import { useAppForm, validateWithZodSchema } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	type AdminOrderRow,
	useShipOrderMutation,
} from "@/lib/queries/admin-orders";
import {
	awbNumberSchema,
	type ShipOrderInput,
	shipOrderInputSchema,
} from "@/shared/schemas/orders";
import { requiresRecipientLastPhone } from "@/shared/schemas/tracking";
import { toastActions } from "@/store/toast.store";

export interface InputAwbDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	order: AdminOrderRow | null;
	onShipped?: (order: AdminOrderRow) => void;
}

const inputAwbFormOpts = formOptions({
	defaultValues: {
		awbNumber: "",
	} satisfies ShipOrderInput,
});

function InputAwbForm({
	order,
	onClose,
	onShipped,
}: {
	order: AdminOrderRow;
	onClose: () => void;
	onShipped?: (order: AdminOrderRow) => void;
}) {
	const shipMutation = useShipOrderMutation();
	const [serverError, setServerError] = useState<string | null>(null);
	const needsLastPhoneNote = requiresRecipientLastPhone(
		order.shipment.courierCode,
	);

	const form = useAppForm({
		...inputAwbFormOpts,
		validators: {
			onSubmit: ({ value }) =>
				validateWithZodSchema(
					shipOrderInputSchema,
					{ awbNumber: value.awbNumber.trim() },
					"Periksa kembali format nomor resi AWB.",
				),
		},
		onSubmit: async ({ value }) => {
			setServerError(null);
			try {
				const parsed = shipOrderInputSchema.parse({
					awbNumber: value.awbNumber.trim(),
				});
				const result = await shipMutation.mutateAsync({
					orderId: order.id,
					payload: parsed,
				});
				toastActions.success(
					`Pesanan ${order.orderNumber} Dikirim`,
					`Resi ${result.order.shipment.awbNumber ?? parsed.awbNumber} tersimpan dan notifikasi email dijadwalkan ke pembeli.`,
				);
				onShipped?.(result.order);
				onClose();
			} catch (err) {
				setServerError(
					err instanceof Error
						? err.message
						: "Gagal menyimpan nomor resi pengiriman.",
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
			{/* Order & Courier Context */}
			<div className="border border-border bg-secondary/25 p-4 space-y-2.5 text-xs">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<span className="font-mono font-semibold text-sm text-foreground">
						{order.orderNumber}
					</span>
					<span className="font-mono uppercase tracking-wider text-foreground">
						{order.shipment.courierCode.toUpperCase()} ·{" "}
						{order.shipment.courierService}
					</span>
				</div>
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-border text-muted-foreground">
					<div>
						<span className="block text-[10px] uppercase tracking-wider">
							Penerima &amp; Tujuan
						</span>
						<span className="text-foreground font-medium">
							{order.shippingAddressSnapshot.recipientName} ·{" "}
							{order.shippingAddressSnapshot.cityName}
						</span>
					</div>
					<div>
						<span className="block text-[10px] uppercase tracking-wider">
							Berat Tagih Kurir
						</span>
						<span className="font-mono tabular-nums text-foreground">
							{(order.shipment.chargeableWeightGrams / 1000).toFixed(2)} kg (
							{order.totalUnits} pcs)
						</span>
					</div>
				</div>
			</div>

			{needsLastPhoneNote && (
				<div className="flex items-start gap-2.5 border border-amber-500/40 bg-amber-500/5 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
					<Info className="h-4 w-4 shrink-0 mt-0.5" />
					<span>
						Kurir <strong>JNE</strong> membutuhkan verifikasi 5 digit terakhir
						nomor telepon penerima saat pelacakan waybill. Sistem sudah
						menyimpan snapshot telepon penerima untuk pelacakan otomatis.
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

			<form.AppField
				name="awbNumber"
				validators={{
					onBlur: awbNumberSchema,
				}}
			>
				{(field) => (
					<field.InputField
						label="Nomor Resi Pengiriman (AWB)"
						placeholder="Contoh: JNE001234567890 atau JP9988776655"
						autoComplete="off"
						disabled={shipMutation.isPending}
						inputClassName="font-mono uppercase tracking-wider"
						description="Masukkan 5–64 karakter huruf, angka, atau tanda hubung (-) sesuai struk ekspedisi."
					/>
				)}
			</form.AppField>

			<div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={onClose}
					disabled={shipMutation.isPending}
				>
					Batal
				</Button>
				<form.AppForm>
					<form.SubmitButton
						isPending={shipMutation.isPending}
						icon={<Truck className="h-3.5 w-3.5" />}
					>
						Simpan Resi &amp; Kirim Pesanan
					</form.SubmitButton>
				</form.AppForm>
			</div>
		</form>
	);
}

export function InputAwbDialog({
	open,
	onOpenChange,
	order,
	onShipped,
}: InputAwbDialogProps) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<AnimatePresence>
				{open && order ? (
					<DialogContent className="max-w-lg p-6 gap-5">
						<div className="space-y-1 pr-10">
							<DialogTitle>Input Nomor Resi (AWB)</DialogTitle>
							<DialogDescription className="text-xs">
								Menyimpan nomor resi akan memindahkan pesanan ke status{" "}
								<code className="font-mono text-foreground">shipped</code>{" "}
								secara atomik dan mengirimkan email notifikasi resi ke pembeli.
							</DialogDescription>
						</div>

						<InputAwbForm
							key={order.id}
							order={order}
							onClose={() => onOpenChange(false)}
							onShipped={onShipped}
						/>
					</DialogContent>
				) : null}
			</AnimatePresence>
		</Dialog>
	);
}
