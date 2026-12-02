import { formOptions } from "@tanstack/react-form";
import { createFileRoute, Link, useRouteContext } from "@tanstack/react-router";
import { AnimatePresence } from "framer-motion";
import {
	AlertCircle,
	ArrowLeft,
	CheckCircle2,
	ClipboardCheck,
	CreditCard,
	ExternalLink,
	Landmark,
	Loader2,
	Package,
	RefreshCw,
	Truck,
	XCircle,
	ZoomIn,
} from "lucide-react";
import { useState } from "react";
import { QcInspectionDialog } from "@/components/admin/qc-inspection-dialog";
import {
	ImageUpload,
	type ImageUploadValue,
} from "@/components/common/image-upload";
import { useAppForm, validateWithZodSchema } from "@/components/form";
import {
	getRmaReasonCodeLabel,
	getRmaRequestTypeLabel,
	RmaStatusBadge,
} from "@/components/orders/rma-status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatIdr } from "@/lib/format";
import { buildFashionImageUrl } from "@/lib/imagekit";
import {
	adminReturnDetailQueryOptions,
	useAdminReturnDetailQuery,
	useConfirmManualRefundMutation,
	useExecuteAdminRefundMutation,
	useReviewRmaMutation,
} from "@/lib/queries/admin-refunds";
import { ReturnApiError } from "@/lib/queries/returns";
import { reviewRmaRequestSchema } from "@/shared/schemas/returns";
import { toastActions } from "@/store/toast.store";

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	dateStyle: "medium",
	timeStyle: "short",
});

export const Route = createFileRoute("/_admin/admin/returns/$id")({
	loader: async ({ context, params }) => {
		await context.queryClient.ensureQueryData(
			adminReturnDetailQueryOptions(params.id),
		);
	},
	component: AdminReturnDetailPage,
});

const rejectFormOpts = formOptions({
	defaultValues: {
		action: "reject" as const,
		notes: "",
	},
});

function RejectRmaForm({
	returnId,
	rmaNumber,
	onCancel,
}: {
	returnId: string;
	rmaNumber: string;
	onCancel: () => void;
}) {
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

function AdminReturnDetailPage() {
	const { id } = Route.useParams();
	const { role } = useRouteContext({ from: "/_admin" });
	const detailQuery = useAdminReturnDetailQuery(id);
	const reviewMutation = useReviewRmaMutation();
	const executeRefundMutation = useExecuteAdminRefundMutation();
	const confirmManualMutation = useConfirmManualRefundMutation();

	const [showRejectForm, setShowRejectForm] = useState(false);
	const [isQcDialogOpen, setIsQcDialogOpen] = useState(false);
	const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);
	const [proofUploads, setProofUploads] = useState<ImageUploadValue[]>([]);
	const [transferReference, setTransferReference] = useState("");
	const [confirmNotes, setConfirmNotes] = useState("");

	const canReview = role === "admin" || role === "cs_staff";
	const canQc = role === "admin" || role === "warehouse_staff";
	const isAdmin = role === "admin";

	if (detailQuery.isLoading) {
		return (
			<div className="border border-border bg-card p-12 text-center space-y-3">
				<Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
				<p className="text-xs uppercase tracking-widest text-muted-foreground">
					Memuat rincian tiket RMA &amp; bukti foto...
				</p>
			</div>
		);
	}

	if (detailQuery.isError || !detailQuery.data?.returnRequest) {
		return (
			<div className="mx-auto max-w-lg border border-border bg-card p-8 text-center space-y-4">
				<AlertCircle className="mx-auto h-6 w-6 text-destructive" />
				<h1 className="font-display text-lg font-semibold text-foreground">
					Tiket RMA Tidak Ditemukan
				</h1>
				<p className="text-xs text-muted-foreground">
					{detailQuery.error instanceof Error
						? detailQuery.error.message
						: "Data pengajuan retur tidak tersedia."}
				</p>
				<Button asChild variant="outline" size="sm">
					<Link to="/admin/returns">Kembali ke Antrean RMA</Link>
				</Button>
			</div>
		);
	}

	const rma = detailQuery.data.returnRequest;
	const isSizeExchange = rma.requestType === "size_exchange";

	const handleApprove = async () => {
		setActionError(null);
		try {
			await reviewMutation.mutateAsync({
				returnId: rma.id,
				payload: {
					action: "approve",
					notes: isSizeExchange
						? "Pengajuan tukar ukuran disetujui dan stok pengganti telah diamankan."
						: "Pengajuan retur refund disetujui oleh Customer Service.",
				},
			});
			toastActions.success(
				`Tiket ${rma.rmaNumber} Disetujui`,
				isSizeExchange
					? "Stok varian pengganti berhasil di-soft-reserve dan email instruksi dikirim ke pembeli."
					: "Pengajuan disetujui dan email instruksi kirim balik dikirim ke pembeli.",
			);
		} catch (err) {
			const msg =
				err instanceof ReturnApiError
					? err.message
					: "Gagal menyetujui pengajuan RMA.";
			setActionError(msg);
		}
	};

	const handleExecuteRefund = async () => {
		setActionError(null);
		try {
			const res = await executeRefundMutation.mutateAsync({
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
			toastActions.success(
				`Refund ${res.refund.refundKey} Diproses`,
				`Kanal ${res.refund.refundChannel} · status ${res.refund.status}.`,
			);
		} catch (err) {
			setActionError(
				err instanceof ReturnApiError
					? err.message
					: "Gagal mengeksekusi pengembalian dana.",
			);
		}
	};

	const handleConfirmManualRefund = async () => {
		if (!rma.refund || !proofUploads[0]?.url) {
			setActionError(
				"Unggah foto bukti transfer bank via ImageKit terlebih dahulu.",
			);
			return;
		}
		setActionError(null);
		try {
			const res = await confirmManualMutation.mutateAsync({
				refundId: rma.refund.id,
				payload: {
					proofImageUrl: proofUploads[0].url,
					...(transferReference.trim()
						? { transferReference: transferReference.trim() }
						: {}),
					...(confirmNotes.trim() ? { notes: confirmNotes.trim() } : {}),
				},
			});
			toastActions.success(
				`Refund Manual ${res.refund.refundKey} Dikonfirmasi`,
				"Status refund diperbarui menjadi confirmed.",
			);
		} catch (err) {
			setActionError(
				err instanceof ReturnApiError
					? err.message
					: "Gagal mengonfirmasi transfer refund manual.",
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
		<div className="space-y-6">
			{/* Header & Action Bar */}
			<div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
				<div className="space-y-2">
					<Button
						asChild
						variant="ghost"
						size="sm"
						className="-ml-2 px-2 text-xs uppercase tracking-wider"
					>
						<Link to="/admin/returns">
							<ArrowLeft className="h-3.5 w-3.5" />
							Kembali ke Antrean RMA
						</Link>
					</Button>

					<div className="flex flex-wrap items-center gap-3">
						<h1 className="font-display text-2xl font-semibold tracking-tight font-mono">
							{rma.rmaNumber}
						</h1>
						<Badge variant="outline" className="text-[11px] uppercase">
							{getRmaRequestTypeLabel(rma.requestType)}
						</Badge>
					</div>

					<RmaStatusBadge status={rma.status} showDescription />

					<div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground pt-1">
						<span>
							Pesanan:{" "}
							<Link
								to="/admin/orders/$id"
								params={{ id: rma.orderId }}
								className="font-mono font-medium text-foreground hover:underline inline-flex items-center gap-1"
							>
								{rma.orderNumber ?? rma.orderId}
								<ExternalLink className="h-3 w-3" />
							</Link>
						</span>
						<span>·</span>
						<span>
							Diajukan:{" "}
							<span className="font-mono">
								{DATE_TIME_FORMATTER.format(new Date(rma.createdAt))}
							</span>
						</span>
					</div>
				</div>

				<div className="flex flex-wrap items-center gap-2 shrink-0">
					<Button
						type="button"
						variant="outline"
						size="sm"
						onClick={() => void detailQuery.refetch()}
						disabled={detailQuery.isFetching}
					>
						<RefreshCw
							className={
								detailQuery.isFetching
									? "h-3.5 w-3.5 animate-spin"
									: "h-3.5 w-3.5"
							}
						/>
						Muat Ulang
					</Button>

					{canReview && rma.status === "requested" && (
						<>
							<Button
								type="button"
								size="sm"
								disabled={reviewMutation.isPending}
								onClick={() => void handleApprove()}
							>
								{reviewMutation.isPending ? (
									<Loader2 className="h-3.5 w-3.5 animate-spin" />
								) : (
									<CheckCircle2 className="h-3.5 w-3.5" />
								)}
								{isSizeExchange ? "Setujui Tukar Ukuran" : "Setujui Pengajuan"}
							</Button>

							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={reviewMutation.isPending}
								onClick={() => setShowRejectForm((prev) => !prev)}
								className="border-destructive/50 text-destructive hover:bg-destructive hover:text-destructive-foreground"
							>
								<XCircle className="h-3.5 w-3.5" />
								Tolak Pengajuan
							</Button>
						</>
					)}

					{canQc && rma.status === "item_shipped_back" && (
						<Button
							type="button"
							size="sm"
							onClick={() => setIsQcDialogOpen(true)}
						>
							<ClipboardCheck className="h-3.5 w-3.5" />
							Inspeksi QC Gudang
						</Button>
					)}
				</div>
			</div>

			{actionError && (
				<div
					role="alert"
					className="flex items-start gap-2.5 border border-destructive/40 bg-destructive/5 px-4 py-3 text-xs text-destructive"
				>
					<AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
					<span>{actionError}</span>
				</div>
			)}

			{showRejectForm && canReview && rma.status === "requested" && (
				<RejectRmaForm
					returnId={rma.id}
					rmaNumber={rma.rmaNumber}
					onCancel={() => setShowRejectForm(false)}
				/>
			)}

			{/* Product Comparison: Original vs Replacement / Refund */}
			<div className="grid gap-4 md:grid-cols-2">
				<section className="border border-border bg-card p-5 space-y-3 text-xs">
					<h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
						Produk Awal Yang Dibeli
					</h2>
					{rma.orderItem ? (
						<div className="space-y-2">
							<p className="text-sm font-semibold text-foreground">
								{rma.orderItem.productNameSnapshot}
							</p>
							<p className="font-mono text-muted-foreground">
								SKU: {rma.orderItem.skuSnapshot}
							</p>
							<div className="flex flex-wrap items-center gap-3 pt-1">
								<span>
									Warna:{" "}
									<strong className="text-foreground">
										{rma.orderItem.colorSnapshot}
									</strong>
								</span>
								<span>·</span>
								<span>
									Ukuran:{" "}
									<strong className="font-mono text-foreground">
										{rma.orderItem.sizeSnapshot}
									</strong>
								</span>
								<span>·</span>
								<span className="font-mono tabular-nums">
									Qty: {rma.orderItem.quantity}
								</span>
							</div>
							<p className="font-mono tabular-nums text-muted-foreground pt-1 border-t border-border">
								Nilai Item: {formatIdr(rma.orderItem.subtotalIdr)}
							</p>
						</div>
					) : (
						<p className="text-muted-foreground">Data item tidak tersedia.</p>
					)}
				</section>

				<section className="border border-border bg-card p-5 space-y-3 text-xs">
					<h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
						{isSizeExchange
							? "Ukuran Pengganti Yang Diminta"
							: "Rincian Pengembalian Dana (Refund)"}
					</h2>

					{isSizeExchange ? (
						rma.replacementVariant ? (
							<div className="space-y-2">
								<div className="flex items-center justify-between gap-2">
									<span className="font-mono text-sm font-semibold text-foreground">
										{rma.replacementVariant.sku}
									</span>
									<Badge
										variant={
											rma.replacementVariant.inStock ? "success" : "danger"
										}
										size="sm"
									>
										{rma.replacementVariant.inStock
											? `Tersedia: ${rma.replacementVariant.availableQuantity} pcs`
											: "Stok Kosong (0)"}
									</Badge>
								</div>
								<div className="flex items-center gap-2">
									<span
										className="inline-block h-3.5 w-3.5 border border-border shrink-0"
										style={{ backgroundColor: rma.replacementVariant.colorHex }}
										aria-hidden="true"
									/>
									<span>{rma.replacementVariant.colorName}</span>
									<span className="text-muted-foreground">·</span>
									<span>
										Ukuran Pengganti:{" "}
										<strong className="font-mono text-foreground">
											{rma.replacementVariant.sizeLabel}
										</strong>
									</span>
								</div>
								{rma.exchangeShipment && (
									<div className="border-t border-border pt-2 mt-2 space-y-1">
										<p className="text-[11px] uppercase tracking-wider text-muted-foreground inline-flex items-center gap-1.5">
											<Truck className="h-3.5 w-3.5" />
											Pengiriman Pengganti (exchange_outbound)
										</p>
										<p className="font-mono text-foreground">
											{rma.exchangeShipment.courierCode.toUpperCase()} ·{" "}
											{rma.exchangeShipment.courierService} ·{" "}
											{rma.exchangeShipment.awbNumber ?? "Menunggu Resi"}
										</p>
									</div>
								)}
							</div>
						) : (
							<p className="text-muted-foreground">
								Varian ukuran pengganti belum tercatat.
							</p>
						)
					) : (
						<div className="space-y-2">
							<p className="font-mono tabular-nums text-lg font-semibold text-foreground">
								{formatIdr(
									rma.refund?.amountIdr ??
										rma.refundAmountIdr ??
										rma.orderItem?.subtotalIdr ??
										0,
								)}
							</p>
							{rma.refund ? (
								<>
									<p className="text-muted-foreground">
										Kanal:{" "}
										<span className="font-mono text-foreground">
											{rma.refund.refundChannel}
										</span>{" "}
										· Status:{" "}
										<span className="font-mono text-foreground">
											{rma.refund.status}
										</span>
									</p>
									{rma.refund.manualBankInfo && (
										<p className="text-muted-foreground">
											Rekening: {rma.refund.manualBankInfo.bankName} ·{" "}
											<span className="font-mono text-foreground">
												{rma.refund.manualBankInfo.accountNumber}
											</span>{" "}
											({rma.refund.manualBankInfo.accountHolderName})
										</p>
									)}
								</>
							) : (
								<p className="text-muted-foreground">
									Eksekusi refund tersedia setelah paket lolos inspeksi QC
									gudang.
								</p>
							)}
						</div>
					)}
				</section>
			</div>

			{/* Reason & Return Logistics */}
			<section className="grid gap-4 md:grid-cols-2">
				<div className="border border-border bg-card p-5 space-y-2.5 text-xs">
					<h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
						Catatan Alasan Pengajuan Pembeli
					</h2>
					<p className="font-medium text-foreground">
						{getRmaReasonCodeLabel(rma.reasonCode)} (
						<code className="font-mono text-[11px]">{rma.reasonCode}</code>)
					</p>
					<p className="leading-relaxed text-muted-foreground">
						{rma.reasonDetail || "Tidak ada catatan tambahan dari pembeli."}
					</p>
					{rma.qcNotes && (
						<div className="border-t border-border pt-2.5 space-y-1">
							<p className="text-[10px] uppercase tracking-wider text-muted-foreground">
								Catatan Keputusan CS / QC Gudang
							</p>
							<p className="text-foreground">{rma.qcNotes}</p>
						</div>
					)}
				</div>

				<div className="border border-border bg-card p-5 space-y-2.5 text-xs">
					<h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
						Pengiriman Balik Pembeli ke Gudang
					</h2>
					<div className="space-y-1.5">
						<div className="flex items-center justify-between">
							<span className="text-muted-foreground">Kurir Retur</span>
							<span className="font-mono uppercase text-foreground">
								{rma.returnCourier ?? "Belum dikirim balik"}
							</span>
						</div>
						<div className="flex items-center justify-between">
							<span className="text-muted-foreground">Nomor Resi Retur</span>
							<span className="font-mono font-semibold text-foreground">
								{rma.returnAwb ?? "—"}
							</span>
						</div>
					</div>
				</div>
			</section>

			{/* Customer Evidence Photo Gallery */}
			<section className="border border-border bg-card p-5 space-y-4">
				<div className="flex items-center justify-between">
					<div>
						<h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
							Galeri Foto Bukti Hangtag &amp; Kondisi Pakaian (Pembeli)
						</h2>
						<p className="text-xs text-muted-foreground mt-0.5">
							Klik foto untuk memperbesar detail hangtag dan jahitan via
							ImageKit.
						</p>
					</div>
					<span className="font-mono text-xs text-muted-foreground">
						{rma.evidenceUrls.length} foto
					</span>
				</div>

				{rma.evidenceUrls.length > 0 ? (
					<div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
						{rma.evidenceUrls.map((url, idx) => (
							<button
								key={url}
								type="button"
								onClick={() => setPreviewImageUrl(url)}
								className="group relative aspect-[3/4] border border-border bg-secondary overflow-hidden text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
							>
								<img
									src={buildFashionImageUrl(url, { width: 480 })}
									alt={`Bukti hangtag RMA ${rma.rmaNumber} #${idx + 1}`}
									className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
								/>
								<span className="absolute bottom-2 right-2 inline-flex items-center gap-1 bg-background/85 px-2 py-1 text-[10px] font-mono text-foreground border border-border">
									<ZoomIn className="h-3 w-3" />
									Perbesar
								</span>
							</button>
						))}
					</div>
				) : (
					<div className="border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
						<Package className="mx-auto h-5 w-5 mb-2 opacity-60" />
						Tidak ada foto bukti yang terlampir.
					</div>
				)}
			</section>

			{/* Warehouse QC Proof Gallery (When Present) */}
			{rma.qcEvidenceUrls.length > 0 && (
				<section className="border border-border bg-card p-5 space-y-4">
					<div className="flex items-center justify-between">
						<h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
							Foto Bukti Inspeksi QC Gudang
						</h2>
						<span className="font-mono text-xs text-muted-foreground">
							{rma.qcEvidenceUrls.length} foto
						</span>
					</div>

					<div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
						{rma.qcEvidenceUrls.map((url, idx) => (
							<button
								key={url}
								type="button"
								onClick={() => setPreviewImageUrl(url)}
								className="group relative aspect-[3/4] border border-border bg-secondary overflow-hidden text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
							>
								<img
									src={buildFashionImageUrl(url, { width: 480 })}
									alt={`Bukti QC gudang ${rma.rmaNumber} #${idx + 1}`}
									className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
								/>
								<span className="absolute bottom-2 right-2 inline-flex items-center gap-1 bg-background/85 px-2 py-1 text-[10px] font-mono text-foreground border border-border">
									<ZoomIn className="h-3 w-3" />
									Perbesar
								</span>
							</button>
						))}
					</div>
				</section>
			)}

			{/* Admin Refund Execution / Manual Bank Confirmation */}
			{isAdmin &&
				rma.requestType === "refund" &&
				rma.status === "qc_passed" && (
					<section className="border border-border bg-card p-5 space-y-4">
						<div className="flex flex-wrap items-center justify-between gap-3">
							<div>
								<h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
									Eksekusi Pengembalian Dana (Admin)
								</h2>
								<p className="text-xs text-muted-foreground mt-0.5">
									Picu API Midtrans Refund atau konfirmasi transfer bank manual.
								</p>
							</div>

							{(!rma.refund ||
								rma.refund.status === "requested" ||
								rma.refund.status === "failed") && (
								<Button
									size="sm"
									onClick={() => void handleExecuteRefund()}
									disabled={executeRefundMutation.isPending}
								>
									{executeRefundMutation.isPending ? (
										<Loader2 className="h-3.5 w-3.5 animate-spin" />
									) : (
										<CreditCard className="h-3.5 w-3.5" />
									)}
									Eksekusi Refund
								</Button>
							)}
						</div>

						{showManualProofStep && (
							<div className="border border-border bg-muted/15 p-4 space-y-4">
								<p className="text-xs font-medium text-foreground">
									Konfirmasi Bukti Transfer Bank Manual ({rma.refund?.refundKey}
									)
								</p>
								<ImageUpload
									purpose="refund_proof"
									returnRequestId={rma.id}
									maxFiles={1}
									value={proofUploads}
									onChange={setProofUploads}
								/>
								<div className="grid gap-3 sm:grid-cols-2">
									<div className="space-y-1">
										<Label htmlFor="manual-ref" className="text-xs">
											Nomor Referensi Transfer (Opsional)
										</Label>
										<Input
											id="manual-ref"
											value={transferReference}
											onChange={(e) => setTransferReference(e.target.value)}
											placeholder="Contoh: TRF-BCA-20261202"
											className="h-8 text-xs font-mono"
										/>
									</div>
									<div className="space-y-1">
										<Label htmlFor="manual-note" className="text-xs">
											Catatan Rekonsiliasi (Opsional)
										</Label>
										<Input
											id="manual-note"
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
										onClick={() => void handleConfirmManualRefund()}
										disabled={
											confirmManualMutation.isPending || !proofUploads[0]?.url
										}
									>
										{confirmManualMutation.isPending ? (
											<Loader2 className="h-3.5 w-3.5 animate-spin" />
										) : (
											<Landmark className="h-3.5 w-3.5" />
										)}
										Konfirmasi Transfer Refund
									</Button>
								</div>
							</div>
						)}
					</section>
				)}

			<QcInspectionDialog
				open={isQcDialogOpen}
				onOpenChange={setIsQcDialogOpen}
				rma={rma}
			/>

			<Dialog
				open={Boolean(previewImageUrl)}
				onOpenChange={(open) => {
					if (!open) setPreviewImageUrl(null);
				}}
			>
				<AnimatePresence>
					{previewImageUrl ? (
						<DialogContent className="max-w-3xl p-4 gap-3">
							<DialogTitle className="text-sm font-mono">
								Bukti Foto — {rma.rmaNumber}
							</DialogTitle>
							<div className="border border-border bg-secondary overflow-hidden max-h-[75vh] flex items-center justify-center">
								<img
									src={buildFashionImageUrl(previewImageUrl, { width: 1200 })}
									alt={`Pratinjau foto bukti ${rma.rmaNumber}`}
									className="max-h-[72vh] w-auto object-contain"
								/>
							</div>
						</DialogContent>
					) : null}
				</AnimatePresence>
			</Dialog>
		</div>
	);
}
