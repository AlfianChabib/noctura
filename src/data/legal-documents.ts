import { ACTIVE_PRIVACY_POLICY_VERSION } from "@/shared/schemas/privacy";

export interface LegalDocumentSection {
	id: string;
	heading: string;
	paragraphs: readonly string[];
	bullets?: readonly string[];
}

export interface LegalDocumentSpec {
	slug: "/privacy-policy" | "/terms";
	eyebrow: string;
	title: string;
	subtitle: string;
	version: string;
	effectiveDateLabel: string;
	legalBasis: string;
	sections: readonly LegalDocumentSection[];
}

export const PRIVACY_POLICY_DOCUMENT: LegalDocumentSpec = {
	slug: "/privacy-policy",
	eyebrow: "Kepatuhan UU PDP No. 27/2022 & PP No. 33/2026",
	title: "Kebijakan Privasi & Pemrosesan Data Pribadi",
	subtitle:
		"Dokumen resmi yang menjelaskan bagaimana PT Noctura Busana Indonesia mengumpulkan, memproses, mengamankan, menyimpan, dan menghapus data pribadi Anda secara transparan dan teraudit.",
	version: ACTIVE_PRIVACY_POLICY_VERSION,
	effectiveDateLabel: "24 November 2026",
	legalBasis:
		"UU No. 27 Tahun 2022 (UU PDP), PP No. 33 Tahun 2026, & UU KUP Pasal 28 ayat (11)",
	sections: [
		{
			id: "pengendali-data",
			heading: "1. Identitas Pengendali Data Pribadi",
			paragraphs: [
				"Pengendali Data Pribadi untuk layanan perdagangan elektronik Noctura (noctura.yannn.fun) adalah PT Noctura Busana Indonesia, berkedudukan di Jl. Senopati No. 88, Kebayoran Baru, Jakarta Selatan 12190, Indonesia.",
				"Pertanyaan, permohonan hak subjek data, atau pelaporan insiden privasi dapat diajukan melalui Pusat Privasi akun Anda atau email resmi Petugas Pelindung Data (DPO) di privacy@yannn.fun dan support@yannn.fun.",
			],
		},
		{
			id: "data-yang-dikumpulkan",
			heading: "2. Kategori Data Pribadi yang Dikumpulkan",
			paragraphs: [
				"Kami hanya mengumpulkan data pribadi yang relevan, terbatas, dan diperlukan untuk penyelenggaraan transaksi ritel busana secara aman:",
			],
			bullets: [
				"Data Identitas & Kontak: nama lengkap, alamat email terverifikasi, dan nomor telepon/WhatsApp.",
				"Data Pengiriman: alamat lengkap tujuan, kelurahan/kecamatan RajaOngkir, kode pos, serta koordinat pin-point opsional.",
				"Data Transaksi & Logistik: riwayat pesanan, nomor invoice, SKU varian, metode pembayaran non-kartu (VA, QRIS, E-Wallet dari Midtrans), nomor resi AWB, dan permohonan retur/tukar ukuran (RMA).",
				"Rekam Jejak Persetujuan (Consent Ledger): tipe persetujuan, status persetujuan, versi kebijakan, timestamp, alamat IP, dan User-Agent sesuai Pasal 24 UU PDP.",
			],
		},
		{
			id: "tujuan-dan-pihak-ketiga",
			heading: "3. Tujuan Pemrosesan & Pemroses Pihak Ketiga",
			paragraphs: [
				"Data pribadi diproses berdasarkan persetujuan eksplisit Anda dan pelaksanaan perjanjian jual beli untuk keperluan berikut:",
			],
			bullets: [
				"Autentikasi Akun & Keamanan Sesi: dikelola dengan cookie sesi terenkripsi berbendera HttpOnly, Secure, dan SameSite=Lax.",
				"Pemrosesan Pembayaran (Midtrans Snap): Noctura tidak pernah menyimpan nomor kartu kredit/debit atau CVV di server aplikasi.",
				"Kalkulasi Ongkos Kirim & Pelacakan Resi (RajaOngkir Komerce V2 & Ekspedisi): data tujuan pengiriman diteruskan untuk penghitungan tarif volumetrik dan pelacakan AWB.",
				"Email Transaksional (Resend): pengiriman tautan verifikasi akun, reset kata sandi, konfirmasi pesanan, resi pengiriman, status RMA, dan notifikasi tiket privasi (DSR).",
			],
		},
		{
			id: "hak-subjek-data",
			heading: "4. Hak Subjek Data & SLA 3×24 Jam Kalender",
			paragraphs: [
				"Sesuai UU PDP No. 27/2022 dan PP No. 33/2026, Anda berhak mengajukan akses data (Pasal 6), perbaikan data (Pasal 7), penarikan persetujuan (Pasal 9), pembatasan pemrosesan (Pasal 11), portabilitas salinan data terenkripsi AES-256-GCM (Pasal 13), maupun penghapusan/pseudonimisasi akun (Pasal 8).",
				"Seluruh permohonan hak subjek data (DSR) yang diajukan melalui menu Pusat Privasi diproses dengan batas waktu Service Level Agreement (SLA) maksimal 3×24 jam kalender (72 jam) dengan sistem eskalasi otomatis H-24 jam sebelum tenggat.",
			],
		},
		{
			id: "retensi-kup-dan-penghapusan",
			heading: "5. Harmonisasi Hak Hapus UU PDP & Retensi 10 Tahun UU KUP",
			paragraphs: [
				"Saat permintaan penghapusan akun (Right to Erasure) disetujui, sistem melakukan pseudonimisasi permanen terhadap identitas akun pada tabel pengguna, mencabut seluruh sesi aktif dan kredensial login, serta menghapus alamat tersimpan, keranjang, dan wishlist.",
				"Untuk memenuhi kewajiban hukum perpajakan dan pembukuan nasional selama 10 tahun berdasarkan Pasal 28 ayat (11) UU Ketentuan Umum dan Tata Cara Perpajakan (UU KUP), catatan finansial inti transaksi (nomor invoice, item SKU, nominal pembayaran, diskon, ongkos kirim, dan mutasi retur) tetap dipertahankan secara aman. Alamat pengiriman historis pada pesanan yang telah melewati masa retur H+7 di-masking menjadi [REDACTED] sembari mempertahankan atribut geografis agregat untuk keperluan audit pajak.",
			],
		},
		{
			id: "notifikasi-insiden",
			heading: "6. Keamanan & Pemberitahuan Kegagalan Pelindungan Data",
			paragraphs: [
				"Seluruh komunikasi dilindungi enkripsi TLS/HTTPS, verifikasi webhook SHA-512 timing-safe, pembatasan laju permintaan (rate limiting), serta pembersihan token/PII dari log server.",
				"Apabila terjadi kegagalan pelindungan data pribadi (data breach), PT Noctura Busana Indonesia berkomitmen menyampaikan pemberitahuan tertulis kepada subjek data yang terdampak serta Lembaga Penyelenggara PDP dalam waktu paling lambat 3×24 jam kalender sejak insiden terdeteksi sesuai Pasal 46 UU PDP.",
			],
		},
	],
};

export const TERMS_CONDITIONS_DOCUMENT: LegalDocumentSpec = {
	slug: "/terms",
	eyebrow: "Ketentuan Transaksi & Layanan E-Commerce",
	title: "Syarat & Ketentuan Layanan Noctura",
	subtitle:
		"Ketentuan resmi yang mengatur penggunaan situs noctura.yannn.fun, pendaftaran akun, pemesanan produk busana, pembayaran Midtrans, pengiriman domestik, serta prosedur retur H+7.",
	version: ACTIVE_PRIVACY_POLICY_VERSION,
	effectiveDateLabel: "24 November 2026",
	legalBasis:
		"KUHPerdata, UU ITE, UU Perlindungan Konsumen, UU PDP 27/2022, & UU KUP",
	sections: [
		{
			id: "akun-dan-persetujuan",
			heading: "1. Pendaftaran Akun & Persetujuan Hukum",
			paragraphs: [
				"Dengan mendaftarkan akun atau melakukan transaksi di Noctura, Anda menyatakan telah membaca, memahami, dan menyetujui Syarat & Ketentuan Layanan serta Kebijakan Privasi versi aktif (v1.0-2026).",
				"Pengguna wajib memberikan alamat email yang sah dan menyelesaikan verifikasi email sebelum mengakses fitur checkout dan portal pelanggan.",
			],
		},
		{
			id: "katalog-dan-reservasi-stok",
			heading: "2. Ketersediaan Produk & Reservasi Stok Atomik",
			paragraphs: [
				"Seluruh harga ditampilkan dalam Rupiah Indonesia (IDR) dan bersifat final sesuai ringkasan checkout sebelum pembayaran dikonfirmasi.",
				"Saat Anda menekan tombol pembayaran, sistem mengunci stok varian secara atomik selama 24 jam (atau 15 menit pada periode peluncuran terbatas/flash sale). Pesanan yang tidak dibayar hingga batas waktu berakhir akan dibatalkan otomatis dan stok dilepas kembali ke inventaris.",
			],
		},
		{
			id: "pembayaran-midtrans",
			heading: "3. Metode Pembayaran (Midtrans Snap)",
			paragraphs: [
				"Pembayaran diproses melalui Midtrans Snap (QRIS, Virtual Account Bank, E-Wallet, Kartu, dan Gerai Ritel). Status pesanan berubah menjadi Lunas secara otomatis setelah notifikasi webhook terverifikasi diterima oleh server Noctura.",
				"Apabila popup Snap tertutup sebelum pembayaran selesai, pelanggan dapat membuat ulang token pembayaran pada halaman pesanan selama masa reservasi stok masih berlaku.",
			],
		},
		{
			id: "pengiriman-dan-volumetrik",
			heading: "4. Pengiriman Domestik & Perhitungan Berat Volumetrik",
			paragraphs: [
				"Pengiriman dilakukan dari gudang Jakarta Selatan (Senayan, Kebayoran Baru) menggunakan mitra ekspedisi terdaftar pada RajaOngkir Komerce V2 (JNE, J&T, SiCepat, Lion Parcel, POS Indonesia).",
				"Untuk produk berdimensi besar seperti sepatu, kotak, atau outerwear berstruktur, ongkos kirim dihitung berdasarkan nilai terbesar antara berat aktual kemasan dan berat volumetrik ((P × L × T) / pembagi kurir 6.000 reguler atau 4.000 kargo). Apabila layanan tarif real-time ekspedisi mengalami latensi tinggi, sistem dapat menampilkan tarif cadangan dari cache resmi atau estimasi standar agar proses checkout tetap berjalan.",
			],
		},
		{
			id: "kebijakan-retur-h7",
			heading: "5. Kebijakan Retur & Tukar Ukuran (H+7)",
			paragraphs: [
				"Pelanggan berhak mengajukan permohonan retur atau tukar ukuran (RMA) maksimal 7 hari kalender (H+7) sejak status paket dinyatakan terkirim.",
			],
			bullets: [
				"Produk wajib dalam kondisi baru, belum dicuci, belum dipakai di luar ruangan, dan seluruh label/tag harga serta kemasan asli masih utuh.",
				"Setelah barang diterima dan lulus inspeksi Quality Control (QC) gudang, penukaran ukuran akan dikirimkan atau pengembalian dana diproses melalui API refund online Midtrans atau transfer bank manual untuk kanal Virtual Account/gerai ritel.",
			],
		},
		{
			id: "retensi-dan-hukum",
			heading: "6. Arsip Faktur, Kekayaan Intelektual & Hukum yang Berlaku",
			paragraphs: [
				"Faktur elektronik dan catatan pembukuan transaksi disimpan paling singkat 10 tahun sesuai ketentuan perpajakan Republik Indonesia (UU KUP Pasal 28 ayat 11).",
				"Seluruh konten visual, desain antarmuka, dan merek dagang NOCTURA dilindungi hukum hak cipta. Syarat & Ketentuan ini tunduk pada dan ditafsirkan berdasarkan hukum Negara Kesatuan Republik Indonesia.",
			],
		},
	],
};
