import { Badge } from "@/components/ui/badge";
import { formatDateTimeId, formatIdr } from "@/lib/format";
import type { PaymentRefundDto } from "@/shared/schemas/refunds";

export function AdminRefundLedgerRow({ refund }: { refund: PaymentRefundDto }) {
	return (
		<tr className="border-b border-border text-xs">
			<td className="py-3 pr-4 font-mono">{refund.refundKey}</td>
			<td className="py-3 pr-4 font-mono">
				{refund.orderNumber ?? refund.orderId ?? "—"}
			</td>
			<td className="py-3 pr-4 font-mono">{refund.rmaNumber ?? "—"}</td>
			<td className="py-3 pr-4">{refund.refundChannel}</td>
			<td className="py-3 pr-4 font-mono tabular-nums">
				{formatIdr(refund.amountIdr)}
			</td>
			<td className="py-3 pr-4">
				<Badge variant="outline" className="font-mono text-[10px] uppercase">
					{refund.status}
				</Badge>
			</td>
			<td className="py-3 font-mono text-[11px] text-muted-foreground">
				{refund.bankConfirmedAt
					? formatDateTimeId(refund.bankConfirmedAt)
					: "Menunggu konfirmasi"}
			</td>
		</tr>
	);
}
