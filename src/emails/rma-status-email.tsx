import { Column, Heading, Hr, Row, Section, Text } from "react-email";
import {
	EmailActionButton,
	type EmailBadgeTone,
	EmailKeyValueRow,
	EmailStatusBadge,
	formatEmailIdr,
	NocturaEmailLayout,
} from "./components/email-layout";

export type RmaEmailRequestType = "size_exchange" | "refund";

export type RmaEmailStatus =
	| "approved"
	| "rejected"
	| "qc_passed"
	| "qc_failed"
	| "exchange_shipped"
	| "refunded";

export interface RmaStatusEmailProps {
	customerName: string;
	rmaNumber: string;
	orderNumber: string;
	requestType: RmaEmailRequestType;
	status: RmaEmailStatus;
	originalItemLabel: string;
	replacementItemLabel?: string;
	warehouseReturnAddress?: string;
	returnDeadlineDays?: number;
	exchangeAwbNumber?: string;
	exchangeCourierLabel?: string;
	refundAmountIdr?: number;
	refundChannelLabel?: string;
	refundReference?: string;
	decisionNotes?: string;
	actionUrl: string;
	appBaseUrl?: string;
}

const RMA_REQUEST_TYPE_LABELS: Record<RmaEmailRequestType, string> = {
	size_exchange: "Tukar Ukuran (Size Exchange)",
	refund: "Pengembalian Dana (Refund)",
};

const RMA_STATUS_META: Record<
	RmaEmailStatus,
	{
		badgeLabel: string;
		tone: EmailBadgeTone;
		heading: string;
		summary: string;
	}
> = {
	approved: {
		badgeLabel: "Pengajuan Disetujui",
		tone: "success",
		heading: "Pengajuan Retur Anda Telah Disetujui",
		summary:
			"Tim Customer Service Noctura telah menyetujui pengajuan Anda. Silakan kirimkan kembali produk sesuai instruksi di bawah ini dan masukkan nomor resi retur pada halaman pesanan.",
	},
	rejected: {
		badgeLabel: "Pengajuan Ditolak",
		tone: "danger",
		heading: "Pembaruan Status Pengajuan Retur",
		summary:
			"Mohon maaf, pengajuan retur Anda belum dapat disetujui berdasarkan hasil peninjauan tim kami. Silakan periksa catatan di bawah ini untuk detail lengkap.",
	},
	qc_passed: {
		badgeLabel: "Lolos QC Gudang",
		tone: "success",
		heading: "Produk Retur Lolos Pemeriksaan Kualitas",
		summary:
			"Produk yang Anda kirimkan telah tiba di gudang Noctura dan dinyatakan lolos pemeriksaan kualitas (QC). Proses penyelesaian lanjutan sedang dijalankan.",
	},
	qc_failed: {
		badgeLabel: "Tidak Lolos QC",
		tone: "danger",
		heading: "Hasil Pemeriksaan Kualitas Gudang",
		summary:
			"Produk retur yang diterima di gudang tidak memenuhi kriteria kondisi pengembalian (hangtag/kondisi fisik). Tim kami akan menghubungi Anda terkait pengembalian unit.",
	},
	exchange_shipped: {
		badgeLabel: "Barang Pengganti Dikirim",
		tone: "success",
		heading: "Ukuran Pengganti Anda Sedang Dikirim",
		summary:
			"Produk ukuran pengganti telah diserahkan ke kurir ekspedisi. Pantau pergerakan paket menggunakan nomor resi pengiriman pengganti di bawah ini.",
	},
	refunded: {
		badgeLabel: "Dana Dikembalikan",
		tone: "success",
		heading: "Konfirmasi Pengembalian Dana Berhasil",
		summary:
			"Pengembalian dana (refund) untuk pengajuan RMA Anda telah diproses dan diselesaikan. Simpan bukti referensi pengembalian dana berikut untuk arsip Anda.",
	},
};

export function RmaStatusEmail({
	customerName = "Pelanggan Noctura",
	rmaNumber = "RMA-000000-0000",
	orderNumber = "INV-000000-0000",
	requestType = "size_exchange",
	status = "approved",
	originalItemLabel = "Produk Noctura",
	replacementItemLabel,
	warehouseReturnAddress,
	returnDeadlineDays = 5,
	exchangeAwbNumber,
	exchangeCourierLabel,
	refundAmountIdr,
	refundChannelLabel,
	refundReference,
	decisionNotes,
	actionUrl = "https://noctura.yannn.fun/orders",
	appBaseUrl,
}: RmaStatusEmailProps) {
	const meta = RMA_STATUS_META[status] ?? RMA_STATUS_META.approved;
	const requestTypeLabel =
		RMA_REQUEST_TYPE_LABELS[requestType] ??
		RMA_REQUEST_TYPE_LABELS.size_exchange;

	return (
		<NocturaEmailLayout
			documentTitle={`Pembaruan RMA ${rmaNumber} — Noctura`}
			previewText={`${rmaNumber} (${orderNumber}): ${meta.badgeLabel}.`}
			categoryLabel="Retur &amp; RMA"
			appBaseUrl={appBaseUrl}
		>
			<EmailStatusBadge label={meta.badgeLabel} tone={meta.tone} />

			<Heading
				as="h1"
				className="m-0 mt-4 text-2xl font-bold tracking-tight text-brand-ink leading-8"
			>
				{meta.heading}
			</Heading>

			<Text className="m-0 mt-4 text-base leading-6 text-brand-body">
				Halo {customerName},
			</Text>

			<Text className="m-0 mt-2 text-base leading-6 text-brand-body">
				{meta.summary}
			</Text>

			{/* Ringkasan Tiket RMA */}
			<Section className="mt-5 p-4 bg-brand-subtle border border-solid border-brand-border">
				<Row>
					<Column className="w-1/2 align-top pr-2">
						<Text className="m-0 text-[11px] font-semibold uppercase tracking-wider text-brand-muted">
							Nomor RMA
						</Text>
						<Text className="m-0 mt-1 font-mono text-sm font-bold text-brand-ink">
							{rmaNumber}
						</Text>
					</Column>
					<Column className="w-1/2 align-top pl-2">
						<Text className="m-0 text-[11px] font-semibold uppercase tracking-wider text-brand-muted">
							Nomor Pesanan
						</Text>
						<Text className="m-0 mt-1 font-mono text-sm font-semibold text-brand-ink">
							{orderNumber}
						</Text>
					</Column>
				</Row>
				<Hr className="border-solid border-brand-border my-3" />
				<Text className="m-0 text-[11px] font-semibold uppercase tracking-wider text-brand-muted">
					Jenis Layanan
				</Text>
				<Text className="m-0 mt-1 text-sm font-semibold text-brand-ink">
					{requestTypeLabel}
				</Text>
				<Text className="m-0 mt-2 text-xs text-brand-body">
					Item Asal: <strong>{originalItemLabel}</strong>
				</Text>
				{replacementItemLabel && (
					<Text className="m-0 mt-1 text-xs text-brand-body">
						Varian Pengganti: <strong>{replacementItemLabel}</strong>
					</Text>
				)}
			</Section>

			{/* Instruksi Pengiriman Balik (Approved) */}
			{status === "approved" && warehouseReturnAddress && (
				<Section className="mt-5 p-4 bg-brand-surface border border-solid border-brand-ink">
					<Heading
						as="h2"
						className="m-0 text-sm font-bold uppercase tracking-wider text-brand-ink"
					>
						Instruksi Pengiriman Balik ke Gudang
					</Heading>
					<Text className="m-0 mt-2 text-xs leading-5 text-brand-body">
						1. Pastikan pakaian belum dicuci, bebas noda, dan label hangtag
						Noctura masih terpasang utuh.
					</Text>
					<Text className="m-0 mt-1 text-xs leading-5 text-brand-body">
						2. Cantumkan nomor <strong>{rmaNumber}</strong> pada paket dan
						kirimkan maksimal dalam <strong>{returnDeadlineDays} hari</strong>{" "}
						ke alamat gudang berikut:
					</Text>
					<Text className="m-0 mt-2 p-3 bg-brand-subtle border border-solid border-brand-border text-xs font-medium leading-5 text-brand-ink">
						{warehouseReturnAddress}
					</Text>
					<Text className="m-0 mt-2 text-xs leading-5 text-brand-muted">
						3. Setelah mengirim paket, segera input nomor resi retur melalui
						tombol di bawah agar tim gudang dapat memverifikasi kedatangan.
					</Text>
				</Section>
			)}

			{/* Resi Pengiriman Pengganti */}
			{status === "exchange_shipped" && exchangeAwbNumber && (
				<Section className="mt-5 p-4 bg-brand-ink text-brand-surface border border-solid border-brand-ink">
					<Heading
						as="h2"
						className="m-0 text-xs font-semibold uppercase tracking-[0.16em] text-brand-canvas"
					>
						Nomor Resi Ukuran Pengganti
					</Heading>
					<Text className="m-0 mt-2 font-mono text-xl font-bold tracking-wider text-brand-surface">
						{exchangeAwbNumber}
					</Text>
					{exchangeCourierLabel && (
						<Text className="m-0 mt-1 text-xs text-brand-canvas">
							Ekspedisi: {exchangeCourierLabel}
						</Text>
					)}
				</Section>
			)}

			{/* Bukti Konfirmasi Refund */}
			{status === "refunded" && typeof refundAmountIdr === "number" && (
				<Section className="mt-5 p-4 bg-brand-surface border border-solid border-brand-border">
					<Heading
						as="h2"
						className="m-0 mb-3 text-sm font-bold uppercase tracking-wider text-brand-ink"
					>
						Bukti Konfirmasi Pengembalian Dana
					</Heading>
					<EmailKeyValueRow
						label="Nominal Refund"
						value={formatEmailIdr(refundAmountIdr)}
						isStrong
					/>
					{refundChannelLabel && (
						<EmailKeyValueRow
							label="Kanal Pengembalian"
							value={refundChannelLabel}
						/>
					)}
					{refundReference && (
						<EmailKeyValueRow
							label="Referensi Transaksi"
							value={refundReference}
						/>
					)}
				</Section>
			)}

			{decisionNotes && (
				<Section className="mt-4 p-4 bg-brand-subtle border-none border-l-4 border-l-brand-ink">
					<Heading
						as="h2"
						className="m-0 text-xs font-bold uppercase tracking-wider text-brand-ink"
					>
						Catatan Tim Noctura
					</Heading>
					<Text className="m-0 mt-1.5 text-xs leading-5 text-brand-body">
						{decisionNotes}
					</Text>
				</Section>
			)}

			<Section className="mt-6">
				<EmailActionButton href={actionUrl} label="Kelola Status Retur Anda" />
			</Section>
		</NocturaEmailLayout>
	);
}

RmaStatusEmail.PreviewProps = {
	customerName: "Raka Pratama",
	rmaNumber: "RMA-261202-0008",
	orderNumber: "INV-261202-0042",
	requestType: "size_exchange",
	status: "approved",
	originalItemLabel: "Architectural Poplin Overshirt — Chalk White · Ukuran M",
	replacementItemLabel:
		"Architectural Poplin Overshirt — Chalk White · Ukuran L (Stok dikunci untuk Anda)",
	warehouseReturnAddress:
		"Gudang Noctura Atelier (Up: Tim QC RMA) · Jl. Kemang Raya No. 112, Jakarta Selatan 12730 · Telp: 021-5550-1920",
	returnDeadlineDays: 5,
	decisionNotes:
		"Stok ukuran L telah direservasi selama pengiriman balik berlangsung.",
	actionUrl:
		"https://noctura.yannn.fun/orders/8f3c6a74-5e2b-4d4a-9f18-9d2a1b4e5c10/return",
	appBaseUrl: "https://noctura.yannn.fun",
} satisfies RmaStatusEmailProps;

export default RmaStatusEmail;
