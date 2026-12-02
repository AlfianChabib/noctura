import { Column, Heading, Hr, Row, Section, Text } from "react-email";
import {
	EmailActionButton,
	EmailKeyValueRow,
	EmailStatusBadge,
	formatEmailDateTime,
	formatEmailIdr,
	NocturaEmailLayout,
	normalizeBaseUrl,
} from "./components/email-layout";

export interface OrderConfirmationItem {
	productName: string;
	sku: string;
	color: string;
	size: string;
	quantity: number;
	unitPriceIdr: number;
	subtotalIdr: number;
}

export interface OrderConfirmationAddress {
	recipientName: string;
	recipientPhone: string;
	addressLine: string;
	subdistrictName: string;
	districtName: string;
	cityName: string;
	provinceName: string;
	postalCode: string;
}

export interface OrderConfirmationEmailProps {
	customerName: string;
	orderId: string;
	orderNumber: string;
	paidAt: string;
	paymentMethodLabel: string;
	items: OrderConfirmationItem[];
	subtotalIdr: number;
	discountIdr: number;
	voucherCode?: string;
	shippingCostIdr: number;
	courierLabel: string;
	grandTotalIdr: number;
	shippingAddress: OrderConfirmationAddress;
	appBaseUrl?: string;
}

const EMPTY_SHIPPING_ADDRESS: OrderConfirmationAddress = {
	recipientName: "Pelanggan Noctura",
	recipientPhone: "-",
	addressLine: "-",
	subdistrictName: "-",
	districtName: "-",
	cityName: "-",
	provinceName: "-",
	postalCode: "-",
};

export function OrderConfirmationEmail({
	customerName = "Pelanggan Noctura",
	orderId = "00000000-0000-0000-0000-000000000000",
	orderNumber = "INV-000000-0000",
	paidAt = "2026-12-02T11:15:00.000Z",
	paymentMethodLabel = "Midtrans",
	items = [],
	subtotalIdr = 0,
	discountIdr = 0,
	voucherCode,
	shippingCostIdr = 0,
	courierLabel = "Kurir Reguler",
	grandTotalIdr = 0,
	shippingAddress = EMPTY_SHIPPING_ADDRESS,
	appBaseUrl,
}: OrderConfirmationEmailProps) {
	const resolvedBaseUrl = normalizeBaseUrl(appBaseUrl);
	const orderDetailUrl = `${resolvedBaseUrl}/orders/${orderId}`;

	return (
		<NocturaEmailLayout
			documentTitle={`Konfirmasi Pesanan ${orderNumber} — Noctura`}
			previewText={`Pembayaran ${orderNumber} terkonfirmasi (${formatEmailIdr(grandTotalIdr)}).`}
			categoryLabel="Nota Pesanan"
			appBaseUrl={appBaseUrl}
		>
			<EmailStatusBadge label="Pembayaran Terkonfirmasi" tone="success" />

			<Heading
				as="h1"
				className="m-0 mt-4 text-2xl font-bold tracking-tight text-brand-ink leading-8"
			>
				Terima Kasih atas Pesanan Anda
			</Heading>

			<Text className="m-0 mt-4 text-base leading-6 text-brand-body">
				Halo {customerName},
			</Text>

			<Text className="m-0 mt-2 text-base leading-6 text-brand-body">
				Pembayaran untuk pesanan <strong>{orderNumber}</strong> telah kami
				terima. Tim gudang Noctura sedang menyiapkan item Anda untuk proses
				pengemasan.
			</Text>

			{/* Metadata Invoice */}
			<Section className="mt-5 p-4 bg-brand-subtle border border-solid border-brand-border">
				<Row>
					<Column className="w-1/2 align-top pr-2">
						<Text className="m-0 text-[11px] font-semibold uppercase tracking-wider text-brand-muted">
							Nomor Pesanan
						</Text>
						<Text className="m-0 mt-1 font-mono text-sm font-bold text-brand-ink">
							{orderNumber}
						</Text>
					</Column>
					<Column className="w-1/2 align-top pl-2">
						<Text className="m-0 text-[11px] font-semibold uppercase tracking-wider text-brand-muted">
							Metode Pembayaran
						</Text>
						<Text className="m-0 mt-1 text-sm font-semibold text-brand-ink">
							{paymentMethodLabel}
						</Text>
					</Column>
				</Row>
				<Hr className="border-solid border-brand-border my-3" />
				<Row>
					<Column className="w-1/2 align-top pr-2">
						<Text className="m-0 text-[11px] font-semibold uppercase tracking-wider text-brand-muted">
							Waktu Pelunasan
						</Text>
						<Text className="m-0 mt-1 text-xs text-brand-body">
							{formatEmailDateTime(paidAt)}
						</Text>
					</Column>
					<Column className="w-1/2 align-top pl-2">
						<Text className="m-0 text-[11px] font-semibold uppercase tracking-wider text-brand-muted">
							Kurir Pengiriman
						</Text>
						<Text className="m-0 mt-1 text-xs text-brand-body">
							{courierLabel}
						</Text>
					</Column>
				</Row>
			</Section>

			{/* Rincian Produk (Tabular Data) */}
			<Heading
				as="h2"
				className="m-0 mt-7 mb-3 text-base font-bold uppercase tracking-wider text-brand-ink"
			>
				Rincian Item Pesanan
			</Heading>

			<table
				className="w-full border-collapse border border-solid border-brand-border"
				cellPadding={0}
				cellSpacing={0}
			>
				<thead>
					<tr className="bg-brand-subtle border-none border-b border-brand-border">
						<th
							scope="col"
							className="text-left p-3 text-[11px] font-semibold uppercase tracking-wider text-brand-muted"
						>
							Produk &amp; Varian
						</th>
						<th
							scope="col"
							className="text-right p-3 text-[11px] font-semibold uppercase tracking-wider text-brand-muted"
						>
							Qty
						</th>
						<th
							scope="col"
							className="text-right p-3 text-[11px] font-semibold uppercase tracking-wider text-brand-muted"
						>
							Subtotal
						</th>
					</tr>
				</thead>
				<tbody>
					{items.map((item) => (
						<tr
							key={`${item.sku}-${item.size}`}
							className="border-none border-b border-brand-border"
						>
							<td className="p-3 align-top">
								<Text className="m-0 text-sm font-semibold text-brand-ink">
									{item.productName}
								</Text>
								<Text className="m-0 mt-0.5 text-xs text-brand-muted">
									Varian: {item.color} · Ukuran {item.size}
								</Text>
								<Text className="m-0 mt-0.5 font-mono text-[11px] text-brand-muted">
									SKU: {item.sku} · {formatEmailIdr(item.unitPriceIdr)}/pcs
								</Text>
							</td>
							<td className="p-3 text-right align-top">
								<Text className="m-0 text-sm font-medium text-brand-body">
									{item.quantity}
								</Text>
							</td>
							<td className="p-3 text-right align-top">
								<Text className="m-0 text-sm font-semibold text-brand-ink">
									{formatEmailIdr(item.subtotalIdr)}
								</Text>
							</td>
						</tr>
					))}
				</tbody>
			</table>

			{/* Ringkasan Pembayaran */}
			<Section className="mt-5 p-4 border border-solid border-brand-border bg-brand-surface">
				<EmailKeyValueRow
					label="Subtotal Produk"
					value={formatEmailIdr(subtotalIdr)}
				/>
				{discountIdr > 0 && (
					<EmailKeyValueRow
						label={
							voucherCode ? `Diskon Voucher (${voucherCode})` : "Diskon Voucher"
						}
						value={`-${formatEmailIdr(discountIdr)}`}
					/>
				)}
				<EmailKeyValueRow
					label={`Ongkos Kirim (${courierLabel})`}
					value={formatEmailIdr(shippingCostIdr)}
				/>
				<Hr className="border-solid border-brand-ink my-3" />
				<EmailKeyValueRow
					label="Grand Total Dibayar"
					value={formatEmailIdr(grandTotalIdr)}
					isStrong
				/>
			</Section>

			{/* Alamat Pengiriman */}
			<Heading
				as="h2"
				className="m-0 mt-7 mb-3 text-base font-bold uppercase tracking-wider text-brand-ink"
			>
				Alamat Tujuan Pengiriman
			</Heading>

			<Section className="p-4 bg-brand-subtle border border-solid border-brand-border">
				<Text className="m-0 text-sm font-semibold text-brand-ink">
					{shippingAddress.recipientName} ({shippingAddress.recipientPhone})
				</Text>
				<Text className="m-0 mt-1 text-xs leading-5 text-brand-body">
					{shippingAddress.addressLine}
				</Text>
				<Text className="m-0 mt-0.5 text-xs leading-5 text-brand-body">
					Kel. {shippingAddress.subdistrictName}, Kec.{" "}
					{shippingAddress.districtName}, {shippingAddress.cityName},{" "}
					{shippingAddress.provinceName} {shippingAddress.postalCode}
				</Text>
			</Section>

			<Section className="mt-6">
				<EmailActionButton
					href={orderDetailUrl}
					label="Lihat Detail Pesanan &amp; Invoice"
				/>
			</Section>
		</NocturaEmailLayout>
	);
}

OrderConfirmationEmail.PreviewProps = {
	customerName: "Raka Pratama",
	orderId: "8f3c6a74-5e2b-4d4a-9f18-9d2a1b4e5c10",
	orderNumber: "INV-261202-0042",
	paidAt: "2026-12-02T11:15:00.000Z",
	paymentMethodLabel: "BCA Virtual Account",
	items: [
		{
			productName: "Noctura Structured Wool Overcoat",
			sku: "NOC-OW-001-BLK-M",
			color: "Obsidian Black",
			size: "M",
			quantity: 1,
			unitPriceIdr: 2490000,
			subtotalIdr: 2490000,
		},
		{
			productName: "Architectural Poplin Overshirt",
			sku: "NOC-SH-014-CHW-L",
			color: "Chalk White",
			size: "L",
			quantity: 2,
			unitPriceIdr: 890000,
			subtotalIdr: 1780000,
		},
	],
	subtotalIdr: 4270000,
	discountIdr: 250000,
	voucherCode: "ATELIER250",
	shippingCostIdr: 28000,
	courierLabel: "JNE — REG",
	grandTotalIdr: 4048000,
	shippingAddress: {
		recipientName: "Raka Pratama",
		recipientPhone: "081298765432",
		addressLine: "Jl. Kemang Timur No. 45, Blok B2",
		subdistrictName: "Bangka",
		districtName: "Mampang Prapatan",
		cityName: "Jakarta Selatan",
		provinceName: "DKI Jakarta",
		postalCode: "12730",
	},
	appBaseUrl: "https://noctura.yannn.fun",
} satisfies OrderConfirmationEmailProps;

export default OrderConfirmationEmail;
