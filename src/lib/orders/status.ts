import type { CheckoutOrderResponse } from "@/shared/schemas/checkout";
import type { OrderStatus, OrderStatusTab } from "@/shared/schemas/orders";

export type OrderBadgeVariant =
	| "default"
	| "secondary"
	| "outline"
	| "editorial"
	| "sale"
	| "muted"
	| "warning"
	| "info"
	| "success"
	| "danger"
	| "pending_payment"
	| "paid"
	| "packing"
	| "shipped"
	| "delivered"
	| "completed"
	| "cancelled"
	| "returned";

export interface OrderStatusMeta {
	status: string;
	label: string;
	badgeVariant: OrderBadgeVariant;
	nextStep: string;
}

const ORDER_STATUS_META: Record<OrderStatus, OrderStatusMeta> = {
	pending_payment: {
		status: "pending_payment",
		label: "Menunggu Pembayaran",
		badgeVariant: "pending_payment",
		nextStep:
			"Selesaikan pembayaran sebelum batas reservasi berakhir agar stok varian tetap diamankan.",
	},
	paid: {
		status: "paid",
		label: "Pembayaran Lunas",
		badgeVariant: "paid",
		nextStep:
			"Pembayaran telah terverifikasi. Pesanan diteruskan ke tim gudang Noctura untuk dipersiapkan.",
	},
	fraud_review: {
		status: "fraud_review",
		label: "Verifikasi Keamanan",
		badgeVariant: "warning",
		nextStep:
			"Transaksi sedang ditinjau oleh sistem verifikasi pembayaran sebelum pengemasan dimulai.",
	},
	packing: {
		status: "packing",
		label: "Sedang Dikemas",
		badgeVariant: "packing",
		nextStep:
			"Tim gudang sedang memeriksa kualitas pakaian dan menyiapkan paket untuk diserahkan ke kurir.",
	},
	shipped: {
		status: "shipped",
		label: "Dalam Pengiriman",
		badgeVariant: "shipped",
		nextStep:
			"Paket telah dikirim bersama kurir ekspedisi. Pantau pengiriman menggunakan nomor resi AWB.",
	},
	delivered: {
		status: "delivered",
		label: "Paket Tiba",
		badgeVariant: "delivered",
		nextStep:
			"Pesanan telah tiba di alamat tujuan. Anda dapat mengajukan tukar ukuran atau retur hingga H+7.",
	},
	completed: {
		status: "completed",
		label: "Selesai",
		badgeVariant: "completed",
		nextStep:
			"Pesanan telah selesai. Simpan faktur elektronik ini sebagai arsip pembelian resmi Anda.",
	},
	cancelled: {
		status: "cancelled",
		label: "Dibatalkan",
		badgeVariant: "cancelled",
		nextStep:
			"Pesanan dibatalkan dan reservasi stok telah dilepaskan kembali ke katalog.",
	},
	returned: {
		status: "returned",
		label: "Diretur",
		badgeVariant: "returned",
		nextStep:
			"Proses retur atau penukaran pesanan telah tercatat pada layanan purnajual Noctura.",
	},
};

export const ORDER_STATUS_TAB_OPTIONS: ReadonlyArray<{
	value: OrderStatusTab;
	label: string;
}> = [
	{ value: "all", label: "Semua" },
	{ value: "pending_payment", label: "Menunggu Pembayaran" },
	{ value: "processing", label: "Diproses" },
	{ value: "shipped", label: "Dikirim" },
	{ value: "completed", label: "Selesai" },
	{ value: "cancelled", label: "Dibatalkan" },
];

export function getOrderStatusMeta(orderStatus: string): OrderStatusMeta {
	if (orderStatus in ORDER_STATUS_META) {
		return ORDER_STATUS_META[orderStatus as OrderStatus];
	}
	return {
		status: orderStatus,
		label: orderStatus.replace(/_/g, " "),
		badgeVariant: "outline",
		nextStep: "Pantau pembaruan status pesanan secara berkala.",
	};
}

export function formatPaymentStatusLabel(paymentStatus: string): string {
	switch (paymentStatus) {
		case "paid":
			return "Lunas";
		case "unpaid":
			return "Belum Dibayar";
		case "expired":
			return "Kedaluwarsa";
		case "failed":
			return "Gagal";
		case "partial_refunded":
			return "Refund Sebagian";
		case "refunded":
			return "Dana Dikembalikan";
		default:
			return paymentStatus.replace(/_/g, " ");
	}
}

export function formatPaymentMethod(order: CheckoutOrderResponse): string {
	const payment = order.payment;
	if (!payment) return "—";
	const parts = [
		payment.paymentType?.replace(/_/g, " ").toUpperCase(),
		payment.acquiringBank?.toUpperCase(),
	].filter(Boolean);
	if (parts.length > 0) {
		return parts.join(" · ");
	}
	return "Midtrans Snap";
}
