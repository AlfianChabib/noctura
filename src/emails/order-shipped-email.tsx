import { Column, Heading, Hr, Row, Section, Text } from "react-email";
import {
	EmailActionButton,
	EmailStatusBadge,
	formatEmailDateTime,
	NocturaEmailLayout,
} from "./components/email-layout";

export interface OrderShippedEmailProps {
	customerName: string;
	orderNumber: string;
	courierName: string;
	courierService: string;
	awbNumber: string;
	etd: string;
	shippedAt: string;
	destinationCity: string;
	requiresLastPhoneDigits?: boolean;
	trackingUrl: string;
	appBaseUrl?: string;
}

export function OrderShippedEmail({
	customerName = "Pelanggan Noctura",
	orderNumber = "INV-000000-0000",
	courierName = "JNE",
	courierService = "REG",
	awbNumber = "AWB-000000000",
	etd = "2–3 hari kerja",
	shippedAt = "2026-12-02T14:30:00.000Z",
	destinationCity = "Indonesia",
	requiresLastPhoneDigits = false,
	trackingUrl = "https://noctura.yannn.fun/orders",
	appBaseUrl,
}: OrderShippedEmailProps) {
	return (
		<NocturaEmailLayout
			documentTitle={`Pesanan ${orderNumber} Telah Dikirim — Noctura`}
			previewText={`Resi ${awbNumber} (${courierName}) untuk pesanan ${orderNumber} sudah aktif.`}
			categoryLabel="Update Pengiriman"
			appBaseUrl={appBaseUrl}
		>
			<EmailStatusBadge label="Dalam Pengiriman" tone="neutral" />

			<Heading
				as="h1"
				className="m-0 mt-4 text-2xl font-bold tracking-tight text-brand-ink leading-8"
			>
				Paket Anda Telah Diserahkan ke Kurir
			</Heading>

			<Text className="m-0 mt-4 text-base leading-6 text-brand-body">
				Halo {customerName},
			</Text>

			<Text className="m-0 mt-2 text-base leading-6 text-brand-body">
				Pesanan <strong>{orderNumber}</strong> telah selesai dikemas dan
				dikirimkan menuju <strong>{destinationCity}</strong>. Gunakan nomor resi
				berikut untuk memantau posisi paket Anda secara berkala.
			</Text>

			{/* Nomor Resi AWB Besar */}
			<Section className="mt-5 p-5 bg-brand-ink text-brand-surface border border-solid border-brand-ink">
				<Text className="m-0 text-[11px] font-semibold tracking-[0.18em] uppercase text-brand-canvas">
					Nomor Resi (AWB)
				</Text>
				<Text className="m-0 mt-2 font-mono text-2xl font-bold tracking-wider text-brand-surface">
					{awbNumber}
				</Text>
				<Text className="m-0 mt-2 text-xs text-brand-canvas">
					Ekspedisi: {courierName} ({courierService})
				</Text>
			</Section>

			{/* Detail Ekspedisi & Estimasi */}
			<Section className="mt-4 p-4 bg-brand-subtle border border-solid border-brand-border">
				<Row>
					<Column className="w-1/2 align-top pr-2">
						<Text className="m-0 text-[11px] font-semibold uppercase tracking-wider text-brand-muted">
							Estimasi Tiba
						</Text>
						<Text className="m-0 mt-1 text-sm font-bold text-brand-ink">
							{etd}
						</Text>
					</Column>
					<Column className="w-1/2 align-top pl-2">
						<Text className="m-0 text-[11px] font-semibold uppercase tracking-wider text-brand-muted">
							Waktu Penyerahan Kurir
						</Text>
						<Text className="m-0 mt-1 text-xs text-brand-body">
							{formatEmailDateTime(shippedAt)}
						</Text>
					</Column>
				</Row>
			</Section>

			{requiresLastPhoneDigits && (
				<Section className="mt-4 p-4 bg-status-warning-bg border border-solid border-status-warning-border">
					<Heading
						as="h2"
						className="m-0 text-xs font-bold uppercase tracking-wider text-status-warning-fg"
					>
						Verifikasi Pelacakan JNE
					</Heading>
					<Text className="m-0 mt-1.5 text-xs leading-5 text-status-warning-fg">
						Kurir {courierName} memerlukan 5 digit terakhir nomor telepon
						penerima saat Anda membuka detail pelacakan manifes pada sistem.
					</Text>
				</Section>
			)}

			<Section className="mt-6">
				<EmailActionButton href={trackingUrl} label="Lacak Paket Anda" />
			</Section>

			<Hr className="border-solid border-brand-border my-6" />

			<Heading
				as="h2"
				className="m-0 text-sm font-bold uppercase tracking-wider text-brand-ink"
			>
				Catatan Penerimaan Paket
			</Heading>
			<Text className="m-0 mt-2 text-xs leading-5 text-brand-muted">
				Mohon rekam video pembukaan paket (unboxing) dan jaga keutuhan label
				hangtag apabila Anda memerlukan pengajuan tukar ukuran atau retur dalam
				batas waktu H+7 setelah paket diterima.
			</Text>
		</NocturaEmailLayout>
	);
}

OrderShippedEmail.PreviewProps = {
	customerName: "Raka Pratama",
	orderNumber: "INV-261202-0042",
	courierName: "JNE",
	courierService: "REG",
	awbNumber: "JNE0123456789012",
	etd: "2–3 hari kerja",
	shippedAt: "2026-12-02T14:30:00.000Z",
	destinationCity: "Jakarta Selatan, DKI Jakarta",
	requiresLastPhoneDigits: true,
	trackingUrl:
		"https://noctura.yannn.fun/orders/8f3c6a74-5e2b-4d4a-9f18-9d2a1b4e5c10",
	appBaseUrl: "https://noctura.yannn.fun",
} satisfies OrderShippedEmailProps;

export default OrderShippedEmail;
