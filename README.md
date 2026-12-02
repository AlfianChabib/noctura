# NOCTURA — Fashion E-Commerce Platform

Noctura adalah platform e-commerce fashion B2C untuk pasar Indonesia yang dibangun dengan arsitektur *full-stack type-safe* berbasis **TanStack Start**, **Hono**, **Drizzle ORM (PostgreSQL / Neon)**, **Better Auth**, **Midtrans Snap**, **RajaOngkir Komerce V2**, dan **ImageKit**, serta siap di-deploy ke **Cloudflare Workers**.

---

## Arsitektur & Tech Stack

- **Frontend & SSR**: TanStack Start, TanStack Router (file-based routing), TanStack Query, TanStack Form, TanStack Table, Zustand, `nuqs`, Tailwind CSS v4, Radix UI, Lucide React
- **Backend API & Validasi**: Hono (`/api/$` proxy di `src/routes/api/$.ts` menuju `src/server/app.ts`) dengan `hc<AppType>` RPC, Zod v4 (`src/shared/schemas/`), `@t3-oss/env-core` (`src/env.ts` + hidrasi runtime publik di `src/lib/public-env.ts`)
- **Database & Autentikasi**: PostgreSQL via `@neondatabase/serverless` + Drizzle ORM (`src/db/`, `drizzle.config.ts`), Better Auth dengan 5 role RBAC (`customer`, `warehouse_staff`, `cs_staff`, `merchandiser`, `admin` di `src/lib/auth-access.ts`)
- **Pembayaran & Logistik**: Midtrans Snap API + verifikasi webhook SHA-512 idempoten, RajaOngkir Komerce V2 (Direct Search kelurahan, kalkulasi berat volumetrik, cache ongkir, pelacakan resi AWB)
- **Media & Storage**: ImageKit DAM (`src/lib/imagekit.ts`, `src/server/services/media.service.ts`)
- **Deployment & Tooling**: Cloudflare Workers (`@cloudflare/vite-plugin`, `wrangler.jsonc`), Biome (`biome.json`), TypeScript, `tsx` + `node:test`

---

## Fitur Utama

- **Storefront & Katalog Fashion** (`/`, `/products`, `/products/$slug`): Filter multi-faset berbasis URL, pemilih warna & ukuran, panduan ukuran, wishlist (`/wishlist`), JSON-LD Schema.org SEO, dan `sitemap.xml`.
- **Keranjang Tamu & Sinkronisasi**: Penyimpanan keranjang lokal via Zustand (`src/store/guest-cart.store.ts`) yang otomatis digabungkan saat login (`POST /api/cart/merge`) dengan penyesuaian terhadap sisa stok riil.
- **Checkout Atomik & Ongkir Volumetrik** (`/checkout`):
  - Pencarian alamat kelurahan/kode pos via RajaOngkir Direct Search (`GET /api/shipping/destinations`) dan manajemen buku alamat (`/account`).
  - Perhitungan berat aktual vs volumetrik dengan caching tarif (`POST /api/shipping/quote`, tabel `shipping_rate_cache`).
  - Validasi kode voucher (`POST /api/vouchers/validate`: persen, nominal tetap, gratis ongkir).
  - Transaksi checkout atomik dengan header `Idempotency-Key` dan penguncian baris PostgreSQL `SELECT ... FOR UPDATE` (`POST /api/checkout`) untuk mencegah *overselling*.
  - Pembayaran Midtrans Snap + retry token (`POST /api/orders/:id/retry-payment`), handler webhook SHA-512 (`POST /api/webhooks/midtrans`), dan worker pembersihan reservasi stok kedaluwarsa (`npm run worker:stock-cleaner`).
- **Post-Purchase, Faktur A4 & Pelacakan Resi AWB** (`/orders`, `/orders/$id`, `/orders/$orderId/success`):
  - Riwayat pesanan dengan tab status dan pagination.
  - Faktur penjualan elektronik siap cetak (`@media print` A4).
  - Pelacakan resi AWB (`GET /api/orders/:id/tracking`) dengan cache 30 menit, validasi 5 digit terakhir telepon penerima untuk JNE, sinkronisasi otomatis status `delivered` + aktivasi jendela retur H+7, serta tautan portal resmi untuk ekspedisi non-tracking (`sicepat`, `ide`, `sentral`, `rex`).
- **Panel Admin & Merchandiser** (`/admin`, `/admin/products`, `/admin/products/new`, `/admin/products/$id/edit`): Pengelolaan katalog produk, matriks varian SKU, stok, dan unggah foto ke ImageKit.

---

## Struktur Proyek

```text
src/
├── components/        # Komponen UI (storefront, catalog, checkout, orders, admin, form, ui)
├── db/                # Koneksi Neon/Drizzle & skema PostgreSQL (src/db/schema/)
├── hooks/             # Custom React hooks (useMidtransSnap, useSyncCart, useDestinationSearch, dll.)
├── integrations/      # Provider TanStack Query & Better Auth header
├── lib/               # Utilitas bersama, API client RPC, auth, ImageKit, query options, public-env
├── routes/            # Halaman TanStack Router (_authenticated, _admin, api/$, auth, products)
├── server/            # Aplikasi Hono, middleware RBAC/validasi/error, routes, services, types, workers
├── shared/            # Skema Zod v4 & helper murni yang dipakai bersama oleh client & server
└── store/             # Client UI state Zustand (guest cart, auth modal, toast, UI)
scripts/               # Utilitas CLI (migrasi prod, seed akun RBAC, worker stok kedaluwarsa)
tests/                 # Suite unit & integrasi (node:test + tsx)
drizzle/               # Berkas migrasi SQL Drizzle
```

---

## Cara Penggunaan (Menjalankan Secara Lokal)

### 1. Prasyarat
- **Node.js** 22+ dan **npm**
- Database **PostgreSQL** (direkomendasikan **Neon**)
- Kredensial API untuk **Midtrans** (Sandbox/Production), **RajaOngkir Komerce V2**, dan **ImageKit**

### 2. Instalasi Dependensi

```bash
npm install
```

### 3. Konfigurasi Environment (`.env`)
Salin `.env.example` menjadi `.env`:

```bash
cp .env.example .env
```

Isi nilai pada `.env` (minimal variabel berikut untuk menjalankan fitur penuh):
- **Database**: `DATABASE_URL` dan `DATABASE_URL_POOLER`
- **Better Auth**: `BETTER_AUTH_SECRET` (minimal 32 karakter) dan `BETTER_AUTH_URL` (`http://localhost:3000` untuk lokal)
- **App**: `VITE_APP_TITLE`, `VITE_APP_URL` (`http://localhost:3000` untuk lokal)
- **Midtrans**: `MIDTRANS_IS_PRODUCTION`, `MIDTRANS_SERVER_KEY`, `MIDTRANS_CLIENT_KEY`, `MIDTRANS_SIGNATURE_SECRET_KEY`, `MIDTRANS_SNAP_URL`, `VITE_MIDTRANS_CLIENT_KEY`, `VITE_MIDTRANS_SNAP_URL`
- **RajaOngkir V2**: `RAJAONGKIR_BASE_URL`, `RAJAONGKIR_API_KEY`, `RAJAONGKIR_ORIGIN_SUBDISTRICT_ID`
- **ImageKit**: `IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT`, `VITE_IMAGEKIT_PUBLIC_KEY`, `VITE_IMAGEKIT_URL_ENDPOINT`

### 4. Migrasi Database & Seed Akun Demo

Jalankan migrasi skema PostgreSQL ke database Anda:

```bash
npm run db:migrate
```

*(Atau `npm run db:push` untuk sinkronisasi cepat di lingkungan dev).*

Untuk membuat akun uji coba bagi seluruh role RBAC (`admin`, `merchandiser`, `warehouse_staff`, `cs_staff`, `customer`):

```bash
npm run db:seed:accounts
```

Daftar akun default yang dibuat oleh `scripts/seed-accounts.ts` (password dev default: `NocturaDev!2026`, atau atur melalui `SEED_DEFAULT_PASSWORD`):
- `admin@noctura.id` (`admin`)
- `merchandiser@noctura.id` (`merchandiser`)
- `warehouse@noctura.id` (`warehouse_staff`)
- `cs@noctura.id` (`cs_staff`)
- `customer@noctura.id` (`customer`)

### 5. Menjalankan Server Development

```bash
npm run dev
```

Aplikasi akan berjalan di `http://localhost:3000`.

> **Catatan Pengujian Webhook Midtrans Lokal**:
> Server Midtrans tidak dapat mengirim webhook ke `http://localhost:3000`. Untuk menguji update status pembayaran otomatis (VA/QRIS/Simulator) secara lokal, ekspos port `3000` menggunakan tunnel (mis. `cloudflared` atau `ngrok`) dan daftarkan URL `https://<domain-tunnel>/api/webhooks/midtrans` pada **Midtrans Dashboard → Settings → Configuration → Payment Notification URL**.

---

## Deploy ke Cloudflare Workers

Proyek ini menggunakan satu sumber konfigurasi `.env` agar mudah di-deploy ke Cloudflare Workers tanpa konflik dengan `wrangler.jsonc` maupun `.env.production`:

1. **Siapkan `.env` untuk domain target** (pastikan `BETTER_AUTH_URL` dan `VITE_APP_URL` mengarah ke domain Worker Anda, mis. `https://noctura.example.com`, serta konsisten antara kunci Sandbox/Production Midtrans dan URL `snap.js`).
2. **Opsi A — Deploy via Cloudflare Dashboard (Git Integration)**:
   - Buka **Workers & Pages → Worker Anda → Settings → Variables and Secrets**.
   - Pilih **Paste / Import `.env`** lalu tempel seluruh isi `.env` Anda.
   - *(Konfigurasi runtime publik seperti `VITE_MIDTRANS_CLIENT_KEY` dan `VITE_IMAGEKIT_URL_ENDPOINT` otomatis dihidrasi saat SSR dari runtime Worker).*
3. **Opsi B — Deploy via Wrangler CLI**:

   ```bash
   npx wrangler login
   npm run cf:secrets:prod
   npm run deploy:prod
   ```

---

## Daftar Perintah Penting

| Perintah | Kegunaan |
| :--- | :--- |
| `npm run dev` | Menjalankan dev server Vite + TanStack Start di port `3000` |
| `npm run build` | Build aplikasi client & SSR Cloudflare Worker untuk produksi |
| `npm run preview` | Preview hasil build secara lokal |
| `npm run check` | Menjalankan lint dan cek format Biome pada seluruh proyek |
| `npm run format` / `npm run lint` | Menjalankan formatter atau linter Biome |
| `npm run db:generate` | Generate file migrasi Drizzle dari `src/db/schema/` |
| `npm run db:migrate` | Menjalankan migrasi Drizzle ke database lokal/target |
| `npm run db:migrate:prod` | Menjalankan migrasi produksi (`scripts/db-migrate-prod.ts`) |
| `npm run db:studio` | Membuka Drizzle Studio untuk inspeksi database |
| `npm run db:seed:accounts` | Membuat akun demo untuk seluruh role RBAC |
| `npm run worker:stock-cleaner` | Menjalankan worker pelepasan reservasi stok pesanan kedaluwarsa |
| `npm run cf:secrets:prod` | Mengunggah seluruh variabel `.env` sebagai secrets ke Cloudflare Worker `noctura` |
| `npm run deploy:prod` | Build produksi dan deploy ke Cloudflare Workers (`--env production`) |

### Pengujian & Typecheck

```bash
# TypeScript typecheck
npx tsc --noEmit

# Menjalankan file pengujian (contoh)
npx tsx --test tests/tracking-waybill.test.ts
npx tsx --test tests/public-env.test.ts
```
