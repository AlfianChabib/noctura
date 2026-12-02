import { createFileRoute, useRouteContext } from "@tanstack/react-router";
import {
	AlertCircle,
	CheckCircle2,
	CreditCard,
	Landmark,
	Loader2,
	RefreshCw,
	// ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import {
	ImageUpload,
	type ImageUploadValue,
} from "@/components/common/image-upload";
import {
	getRmaReasonCodeLabel,
	getRmaRequestTypeLabel,
	RmaStatusBadge,
} from "@/components/orders/rma-status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatIdr } from "@/lib/format";
import {
	useAdminRefundsQuery,
	useAdminReturnsQuery,
	useCompleteQcMutation,
	useConfirmManualRefundMutation,
	useExecuteAdminRefundMutation,
	useReviewRmaMutation,
} from "@/lib/queries/admin-refunds";
import { ReturnApiError } from "@/lib/queries/returns";
import type { PaymentRefundDto } from "@/shared/schemas/refunds";
import type { RmaRequestDto } from "@/shared/schemas/returns";

export const Route = createFileRoute("/_admin/admin/returns/")({
	component: AdminReturnsAndRefundsPage,
});

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	dateStyle: "medium",
	timeStyle: "short",
});

function AdminRmaActionCard({
	rma,
	role,
	onSuccessMessage,
	onErrorMessage,
}: {
	rma: RmaRequestDto;
	role: string;
	onSuccessMessage: (msg: string) => void;
	onErrorMessage: (msg: string) => void;
}) {
	const reviewMutation = useReviewRmaMutation();
	const qcMutation = useCompleteQcMutation();
	const executeRefundMutation = useExecuteAdminRefundMutation();
	const confirmManualMutation = useConfirmManualRefundMutation();

	const [proofUploads, setProofUploads] = useState<ImageUploadValue[]>([]);
	const [transferReference, setTransferReference] = useState("");
	const [confirmNotes, setConfirmNotes] = useState("");

	const canReview = role === "admin" || role === "cs_staff";
	const canQc = role === "admin" || role === "warehouse_staff";
	const isAdmin = role === "admin";

	const handleReview = async (action: "approve" | "reject") => {
		try {
			await reviewMutation.mutateAsync({
				returnId: rma.id,
				payload: {
					action,
					notes:
						action === "reject"
							? "Ditolak oleh Customer Service setelah peninjauan bukti."
							: "Disetujui oleh Customer Service.",
				},
			});
			onSuccessMessage(
				`Tiket ${rma.rmaNumber} berhasil ${action === "approve" ? "disetujui" : "ditolak"}.`,
			);
		} catch (err) {
			onErrorMessage(
				err instanceof ReturnApiError ? err.message : "Gagal review RMA.",
			);
		}
	};

	const handleQc = async (qcResult: "qc_passed" | "qc_failed") => {
		try {
			await qcMutation.mutateAsync({
				returnId: rma.id,
				payload: {
					qcResult,
					restockReturnedItem: qcResult === "qc_passed",
					qcNotes:
						qcResult === "qc_passed"
							? "Hangtag utuh dan kondisi pakaian memenuhi standar QC."
							: "Kondisi pakaian tidak lolos inspeksi QC gudang.",
				},
			});
			onSuccessMessage(
				`Hasil QC (${qcResult}) tersimpan untuk ${rma.rmaNumber}.`,
			);
		} catch (err) {
			onErrorMessage(
				err instanceof ReturnApiError ? err.message : "Gagal menyimpan QC.",
			);
		}
	};

	const handleExecuteRefund = async () => {
		try {
			const result = await executeRefundMutation.mutateAsync({
				returnId: rma.id,
				payload: {
					...(proofUploads[0]?.url
						? { proofImageUrl: proofUploads[0].url }
						: {}),
					...(transferReference.trim()
						? { transferReference: transferReference.trim() }
						: {}),
				},
			});
			onSuccessMessage(
				`Refund ${result.refund.refundKey} (${result.refund.refundChannel}) diproses: status ${result.refund.status}.`,
			);
		} catch (err) {
			onErrorMessage(
				err instanceof ReturnApiError
					? err.message
					: "Gagal mengeksekusi refund.",
			);
		}
	};

	const handleConfirmManual = async () => {
		if (!rma.refund || !proofUploads[0]?.url) {
			onErrorMessage(
				"Unggah foto bukti transfer bank via ImageKit terlebih dahulu.",
			);
			return;
		}
		try {
			const result = await confirmManualMutation.mutateAsync({
				refundId: rma.refund.id,
				payload: {
					proofImageUrl: proofUploads[0].url,
					...(transferReference.trim()
						? { transferReference: transferReference.trim() }
						: {}),
					...(confirmNotes.trim() ? { notes: confirmNotes.trim() } : {}),
				},
			});
			onSuccessMessage(
				`Refund manual ${result.refund.refundKey} berhasil dikonfirmasi lunas.`,
			);
		} catch (err) {
			onErrorMessage(
				err instanceof ReturnApiError
					? err.message
					: "Gagal mengonfirmasi refund manual.",
			);
		}
	};

	const showManualProofStep =
		isAdmin &&
		rma.requestType === "refund" &&
		rma.status === "qc_passed" &&
		rma.refund?.refundChannel === "manual_bank_transfer" &&
		rma.refund?.status === "processing";

	return (
		<article className="border border-border bg-card p-5 space-y-4">
			<div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-start sm:justify-between">
				<div className="space-y-1">
					<div className="flex flex-wrap items-center gap-2 text-xs">
						<span className="font-mono font-semibold text-foreground">
							{rma.rmaNumber}
						</span>
						<span className="text-muted-foreground">·</span>
						<span className="font-mono text-muted-foreground">
							Order {rma.orderNumber ?? rma.orderId}
						</span>
						<Badge variant="outline" className="text-[10px] uppercase">
							{getRmaRequestTypeLabel(rma.requestType)}
						</Badge>
					</div>
					<p className="text-[11px] text-muted-foreground">
						{DATE_TIME_FORMATTER.format(new Date(rma.createdAt))} · Alasan:{" "}
						{getRmaReasonCodeLabel(rma.reasonCode)}
					</p>
				</div>
				<RmaStatusBadge status={rma.status} />
			</div>

			<div className="grid gap-4 text-xs md:grid-cols-2">
				{rma.orderItem && (
					<div className="border border-border bg-muted/15 p-3 space-y-1">
						<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
							Item Diretur
						</p>
						<p className="font-medium text-foreground">
							{rma.orderItem.productNameSnapshot}
						</p>
						<p className="text-muted-foreground">
							{rma.orderItem.colorSnapshot} · Size {rma.orderItem.sizeSnapshot}{" "}
							· {formatIdr(rma.orderItem.subtotalIdr)}
						</p>
					</div>
				)}

				{rma.requestType === "refund" && (
					<div className="border border-border bg-muted/15 p-3 space-y-1">
						<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
							Informasi Refund
						</p>
						<p className="font-mono font-semibold text-foreground">
							{formatIdr(
								rma.refund?.amountIdr ??
									rma.refundAmountIdr ??
									rma.orderItem?.subtotalIdr ??
									0,
							)}
						</p>
						{rma.refund ? (
							<p className="text-[11px] text-muted-foreground">
								Kanal:{" "}
								<span className="font-mono text-foreground">
									{rma.refund.refundChannel}
								</span>{" "}
								· Status:{" "}
								<span className="font-mono text-foreground">
									{rma.refund.status}
								</span>
							</p>
						) : (
							<p className="text-[11px] text-muted-foreground">
								Belum dieksekusi oleh admin.
							</p>
						)}
						{rma.refund?.manualBankInfo && (
							<p className="text-[11px] text-muted-foreground">
								Rekening: {rma.refund.manualBankInfo.bankName} ·{" "}
								<span className="font-mono">
									{rma.refund.manualBankInfo.accountNumber}
								</span>{" "}
								({rma.refund.manualBankInfo.accountHolderName})
							</p>
						)}
					</div>
				)}
			</div>

			<div className="flex flex-wrap items-center gap-2 pt-1">
				{canReview && rma.status === "requested" && (
					<>
						<Button
							size="sm"
							onClick={() => void handleReview("approve")}
							disabled={reviewMutation.isPending}
							className="rounded-none text-xs uppercase tracking-wider"
						>
							Setujui RMA
						</Button>
						<Button
							size="sm"
							variant="outline"
							onClick={() => void handleReview("reject")}
							disabled={reviewMutation.isPending}
							className="rounded-none text-xs uppercase tracking-wider"
						>
							Tolak RMA
						</Button>
					</>
				)}

				{canQc && rma.status === "item_shipped_back" && (
					<>
						<Button
							size="sm"
							onClick={() => void handleQc("qc_passed")}
							disabled={qcMutation.isPending}
							className="rounded-none text-xs uppercase tracking-wider"
						>
							Lolos QC (qc_passed)
						</Button>
						<Button
							size="sm"
							variant="outline"
							onClick={() => void handleQc("qc_failed")}
							disabled={qcMutation.isPending}
							className="rounded-none text-xs uppercase tracking-wider"
						>
							Gagal QC (qc_failed)
						</Button>
					</>
				)}

				{isAdmin &&
					rma.requestType === "refund" &&
					rma.status === "qc_passed" &&
					(!rma.refund ||
						rma.refund.status === "requested" ||
						rma.refund.status === "failed") && (
						<Button
							size="sm"
							onClick={() => void handleExecuteRefund()}
							disabled={executeRefundMutation.isPending}
							className="rounded-none text-xs uppercase tracking-wider"
						>
							{executeRefundMutation.isPending ? (
								<Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
							) : (
								<CreditCard className="h-3.5 w-3.5 mr-1.5" />
							)}
							Eksekusi Refund
						</Button>
					)}
			</div>

			{showManualProofStep && (
				<div className="border border-border bg-muted/15 p-4 space-y-4">
					<div className="space-y-1">
						<p className="text-xs font-medium text-foreground">
							Konfirmasi Bukti Transfer Bank Manual ({rma.refund?.refundKey})
						</p>
						<p className="text-[11px] text-muted-foreground">
							Unggah bukti transfer bank via ImageKit untuk menandai refund
							sebagai <code className="font-mono">confirmed</code>.
						</p>
					</div>

					<ImageUpload
						purpose="refund_proof"
						returnRequestId={rma.id}
						maxFiles={1}
						value={proofUploads}
						onChange={setProofUploads}
					/>

					<div className="grid gap-3 sm:grid-cols-2">
						<div className="space-y-1">
							<Label htmlFor={`ref-${rma.id}`} className="text-xs">
								Nomor Referensi Transfer (Opsional)
							</Label>
							<Input
								id={`ref-${rma.id}`}
								value={transferReference}
								onChange={(e) => setTransferReference(e.target.value)}
								placeholder="Contoh: TRF-BCA-20261202"
								className="h-8 text-xs font-mono"
							/>
						</div>
						<div className="space-y-1">
							<Label htmlFor={`note-${rma.id}`} className="text-xs">
								Catatan Rekonsiliasi (Opsional)
							</Label>
							<Input
								id={`note-${rma.id}`}
								value={confirmNotes}
								onChange={(e) => setConfirmNotes(e.target.value)}
								placeholder="Ditransfer via KlikBCA Bisnis"
								className="h-8 text-xs"
							/>
						</div>
					</div>

					<div className="flex justify-end">
						<Button
							size="sm"
							onClick={() => void handleConfirmManual()}
							disabled={
								confirmManualMutation.isPending || !proofUploads[0]?.url
							}
							className="rounded-none text-xs uppercase tracking-wider"
						>
							{confirmManualMutation.isPending ? (
								<Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
							) : (
								<Landmark className="h-3.5 w-3.5 mr-1.5" />
							)}
							Konfirmasi Transfer Refund
						</Button>
					</div>
				</div>
			)}
		</article>
	);
}

function AdminRefundLedgerRow({ refund }: { refund: PaymentRefundDto }) {
	return (
		<tr className="border-b border-border text-xs">
			<td className="py-3 pr-4 font-mono">{refund.refundKey}</td>
			<td className="py-3 pr-4 font-mono">
				{refund.orderNumber ?? refund.orderId ?? "—"}
			</td>
			<td className="py-3 pr-4 font-mono">{refund.rmaNumber ?? "—"}</td>
			<td className="py-3 pr-4">{refund.refundChannel}</td>
			<td className="py-3 pr-4 font-mono">{formatIdr(refund.amountIdr)}</td>
			<td className="py-3 pr-4">
				<Badge variant="outline" className="font-mono text-[10px] uppercase">
					{refund.status}
				</Badge>
			</td>
			<td className="py-3 font-mono text-[11px] text-muted-foreground">
				{refund.bankConfirmedAt
					? DATE_TIME_FORMATTER.format(new Date(refund.bankConfirmedAt))
					: "Menunggu konfirmasi"}
			</td>
		</tr>
	);
}

function AdminReturnsAndRefundsPage() {
	const { role } = useRouteContext({ from: "/_admin" });
	const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	const returnsQuery = useAdminReturnsQuery({ page: 1, limit: 20 });
	const refundsQuery = useAdminRefundsQuery({ page: 1, limit: 20 });

	return (
		<div className="space-y-8">
			<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div>
					<h1 className="font-display text-2xl font-semibold tracking-tight">
						Customer Care, RMA &amp; Refunds
					</h1>
					<p className="text-xs text-muted-foreground mt-1">
						Kelola persetujuan RMA, inspeksi QC gudang, eksekusi Midtrans Refund
						API, dan rekonsiliasi transfer bank manual.
					</p>
				</div>
				<div className="flex items-center gap-2">
					{/* <Badge variant="outline" className="font-mono text-xs uppercase">
						<ShieldCheck className="h-3.5 w-3.5 mr-1.5" />
						Role: {role}
					</Badge> */}
					<Button
						variant="outline"
						size="sm"
						onClick={() => {
							void returnsQuery.refetch();
							if (role === "admin") {
								void refundsQuery.refetch();
							}
						}}
						className="rounded-none text-xs uppercase tracking-wider"
					>
						<RefreshCw className="h-3.5 w-3.5 mr-1.5" />
						Muat Ulang
					</Button>
				</div>
			</div>

			{feedbackMsg && (
				<div
					role="status"
					className="flex items-start gap-2.5 border border-emerald-500/40 bg-emerald-500/5 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-400"
				>
					<CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
					<span>{feedbackMsg}</span>
				</div>
			)}

			{errorMsg && (
				<div
					role="alert"
					className="flex items-start gap-2.5 border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive"
				>
					<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
					<span>{errorMsg}</span>
				</div>
			)}

			<section className="space-y-4">
				<h2 className="font-display text-lg font-semibold">
					Antrean Tiket RMA ({returnsQuery.data?.items.length ?? 0})
				</h2>

				{returnsQuery.isLoading ? (
					<div className="border border-border bg-card p-8 text-center text-xs text-muted-foreground">
						<Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />
						Memuat daftar RMA...
					</div>
				) : returnsQuery.data?.items.length ? (
					<div className="space-y-4">
						{returnsQuery.data.items.map((rma) => (
							<AdminRmaActionCard
								key={rma.id}
								rma={rma}
								role={role ?? "customer"}
								onSuccessMessage={(msg) => {
									setErrorMsg(null);
									setFeedbackMsg(msg);
								}}
								onErrorMessage={(msg) => {
									setFeedbackMsg(null);
									setErrorMsg(msg);
								}}
							/>
						))}
					</div>
				) : (
					<div className="border border-border bg-card p-8 text-center text-xs text-muted-foreground">
						Belum ada pengajuan RMA.
					</div>
				)}
			</section>

			{role === "admin" && (
				<section className="space-y-4">
					<h2 className="font-display text-lg font-semibold">
						Rekonsiliasi Pembayaran Refund (
						{refundsQuery.data?.items.length ?? 0})
					</h2>
					<div className="overflow-x-auto border border-border bg-card p-4">
						<table className="w-full text-left border-collapse">
							<thead>
								<tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
									<th className="py-2 pr-4">Refund Key</th>
									<th className="py-2 pr-4">Order</th>
									<th className="py-2 pr-4">RMA</th>
									<th className="py-2 pr-4">Kanal</th>
									<th className="py-2 pr-4">Nominal</th>
									<th className="py-2 pr-4">Status</th>
									<th className="py-2">Bank Confirmed</th>
								</tr>
							</thead>
							<tbody>
								{refundsQuery.data?.items.length ? (
									refundsQuery.data.items.map((refund) => (
										<AdminRefundLedgerRow key={refund.id} refund={refund} />
									))
								) : (
									<tr>
										<td
											colSpan={7}
											className="py-6 text-center text-xs text-muted-foreground"
										>
											Belum ada catatan transaksi refund.
										</td>
									</tr>
								)}
							</tbody>
						</table>
					</div>
				</section>
			)}
		</div>
	);
}
