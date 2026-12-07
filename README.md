# NOCTURA Fashion E-Commerce Platform

Noctura is a B2C fashion e-commerce platform built for the Indonesian market with a full-stack, type-safe architecture powered by **TanStack Start**, **Hono**, **Drizzle ORM (PostgreSQL / Neon)**, **Better Auth**, **Midtrans Snap**, **RajaOngkir Komerce V2**, **Resend + React Email**, and **ImageKit**, ready to deploy on **Cloudflare Workers**.

---

## Architecture & Tech Stack

- **Frontend & SSR**: TanStack Start, TanStack Router (file-based routing), TanStack Query, TanStack Form, TanStack Table, Zustand, `nuqs`, Tailwind CSS v4, Radix UI, Framer Motion, Lucide React
- **Backend API & Validation**: Hono (`/api/$` proxy in `src/routes/api/$.ts` mounted to `src/server/app.ts`) with `hc<AppType>` RPC, Zod v4 (`src/shared/schemas/`), `@t3-oss/env-core` (`src/env.ts` + public runtime hydration in `src/lib/public-env.ts` / `src/server/public-env.ts`)
- **Database & Authentication**: PostgreSQL via `@neondatabase/serverless` + Drizzle ORM (`src/db/`, `drizzle.config.ts`), Better Auth with 5 RBAC roles (`customer`, `warehouse_staff`, `cs_staff`, `merchandiser`, `admin` in `src/lib/auth-access.ts`)
- **Payments & Logistics**: Midtrans Snap API + idempotent SHA-512 webhook verification, RajaOngkir Komerce V2 (subdistrict Direct Search, volumetric weight calculation, shipping rate caching, AWB waybill tracking)
- **Transactional Emails**: Resend + React Email (`src/emails/`, `src/server/routes/email-webhooks.ts`)
- **Media & Storage**: ImageKit DAM (`src/lib/imagekit.ts`, `src/server/services/media.service.ts`)
- **Deployment & Tooling**: Cloudflare Workers (`@cloudflare/vite-plugin`, `wrangler.jsonc`), Biome (`biome.json`), TypeScript, `tsx` + `node:test`

---

## Key Features

- **Storefront & Fashion Catalog** (`/`, `/products`, `/products/$slug`): URL-synced multi-faceted filtering, color & size selectors, size guide, wishlist (`/wishlist`), Schema.org JSON-LD SEO, and `sitemap.xml`.
- **Guest Cart & Sync**: Local cart persistence via Zustand (`src/store/guest-cart.store.ts`) that automatically merges upon login (`POST /api/cart/merge`) with real-time stock adjustment.
- **Atomic Checkout & Volumetric Shipping** (`/checkout`):
  - Subdistrict/postal code lookup via RajaOngkir Direct Search (`GET /api/shipping/destinations`) and saved address book management (`/account`).
  - Actual vs. volumetric weight calculation with shipping rate caching (`POST /api/shipping/quote`, `shipping_rate_cache` table).
  - Voucher code validation (`POST /api/vouchers/validate`: percentage, fixed amount, free shipping).
  - Atomic checkout transactions with `Idempotency-Key` headers and PostgreSQL `SELECT ... FOR UPDATE` row locking (`POST /api/checkout`) to prevent overselling.
  - Midtrans Snap payments + token retry (`POST /api/orders/:id/retry-payment`), SHA-512 webhook handler (`POST /api/webhooks/midtrans`), and expired stock reservation cleanup worker (`npm run worker:stock-cleaner`).
- **Post-Purchase, A4 Invoices, Tracking & Returns** (`/orders`, `/orders/$id`, `/orders/$id/return`, `/orders/$orderId/success`):
  - Order history with status tabs and pagination.
  - Print-ready electronic sales invoice (`@media print` A4).
  - AWB waybill tracking (`GET /api/orders/:id/tracking`) with 30-minute caching, last-5-digits recipient phone validation for JNE, automatic `delivered` status sync + H+7 return window activation, and official portal links for non-tracking couriers (`sicepat`, `ide`, `sentral`, `rex`).
  - Customer RMA return requests (`/orders/$id/return`, `src/server/routes/returns.ts`) and Midtrans refund handling (`src/server/routes/refunds.ts`).
- **Privacy & Data Subject Rights (UU PDP / DSR)** (`/privacy`, `/privacy-policy`, `/admin/privacy`): Customer data export/deletion requests, consent/anonymization workflows, and DSR escalation worker (`scripts/run-dsr-worker.ts`).
- **Admin & Operations Console** (`/admin`):
  - Dashboard KPIs (`/admin`)
  - Product catalog, SKU variant matrix, and ImageKit media uploads (`/admin/products`, `/admin/products/new`, `/admin/products/$id/edit`)
  - Inventory management (`/admin/inventory`)
  - Order fulfillment & shipping management (`/admin/orders`, `/admin/orders/$id`)
  - Return & refund processing (`/admin/returns`, `/admin/returns/$id`)
  - User & RBAC management (`/admin/users`) and privacy/DSR console (`/admin/privacy`)

---

## Project Structure

```text
src/
├── components/        # UI components (storefront, catalog, checkout, orders, admin, form, ui)
├── db/                # Neon/Drizzle connection & PostgreSQL schema (src/db/schema/)
├── emails/            # React Email templates for transactional notifications
├── hooks/             # Custom React hooks (useMidtransSnap, useSyncCart, useDestinationSearch, etc.)
├── integrations/      # TanStack Query provider & Better Auth integration
├── lib/               # Shared utilities, RPC API client, auth, ImageKit, query options, public-env
├── routes/            # TanStack Router pages (_authenticated, _admin, api/$, auth, products)
├── server/            # Hono app, RBAC/validation/error middleware, routes, services, types, workers
├── shared/            # Zod v4 schemas & pure helpers shared between client and server
└── store/             # Zustand client UI state (guest cart, auth modal, toast, UI)
scripts/               # CLI utilities (prod migrations, RBAC account seeding, stock/DSR workers, simulations)
tests/                 # Unit, integration, load concurrency, and security test suites (node:test + tsx)
drizzle/               # Drizzle SQL migration files
```

---

## Getting Started (Local Development)

### 1. Prerequisites
- **Node.js** 22+ and **npm**
- **PostgreSQL** database (**Neon** recommended)
- API credentials for **Midtrans** (Sandbox/Production), **RajaOngkir Komerce V2**, **Resend**, and **ImageKit**

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables (`.env`)
Copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

Fill in `.env` (refer to `.env.example` for all options; core variables include):
- **Database**: `DATABASE_URL` and `DATABASE_URL_POOLER`
- **Better Auth**: `BETTER_AUTH_SECRET` (minimum 32 characters) and `BETTER_AUTH_URL` (`http://localhost:3000` for local)
- **App**: `SERVER_URL`, `CORS_ALLOWED_ORIGINS`, `VITE_APP_TITLE`, `VITE_APP_URL` (`http://localhost:3000` for local)
- **Midtrans**: `MIDTRANS_IS_PRODUCTION`, `MIDTRANS_SERVER_KEY`, `MIDTRANS_CLIENT_KEY`, `MIDTRANS_SIGNATURE_SECRET_KEY`, `MIDTRANS_SNAP_URL`, `VITE_MIDTRANS_CLIENT_KEY`, `VITE_MIDTRANS_SNAP_URL`
- **RajaOngkir V2**: `RAJAONGKIR_BASE_URL`, `RAJAONGKIR_API_KEY`, `RAJAONGKIR_ORIGIN_SUBDISTRICT_ID`
- **Resend**: `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `RESEND_WEBHOOK_SECRET`
- **ImageKit**: `IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT`, `VITE_IMAGEKIT_PUBLIC_KEY`, `VITE_IMAGEKIT_URL_ENDPOINT`

### 4. Database Migrations & Seed Demo Accounts

Run PostgreSQL schema migrations against your database:

```bash
npm run db:migrate
```

*(Or `npm run db:push` for quick schema syncing in development.)*

To create demo test accounts for all RBAC roles (`admin`, `merchandiser`, `warehouse_staff`, `cs_staff`, `customer`):

```bash
npm run db:seed:accounts
```

Default accounts created by `scripts/seed-accounts.ts` (default dev password: `NocturaDev!2026`, or configure via `SEED_DEFAULT_PASSWORD`):
- `admin@noctura.id` (`admin`)
- `merchandiser@noctura.id` (`merchandiser`)
- `warehouse@noctura.id` (`warehouse_staff`)
- `cs@noctura.id` (`cs_staff`)
- `customer@noctura.id` (`customer`)

### 5. Start the Development Server

```bash
npm run dev
```

The application will run at `http://localhost:3000`.

> **Local Midtrans Webhook Testing Note**:
> Midtrans servers cannot deliver webhooks directly to `http://localhost:3000`. To test automatic payment status updates (VA/QRIS/Simulator) locally, expose port `3000` with a tunnel (e.g., `cloudflared` or `ngrok`) and register `https://<tunnel-domain>/api/webhooks/midtrans` under **Midtrans Dashboard → Settings → Configuration → Payment Notification URL**.

---

## Deploying to Cloudflare Workers

This project supports a single `.env` configuration source for clean Cloudflare Workers deployments alongside `wrangler.jsonc`:

1. **Prepare environment variables for your target domain** (ensure `BETTER_AUTH_URL`, `SERVER_URL`, `CORS_ALLOWED_ORIGINS`, and `VITE_APP_URL` point to your Worker domain, e.g., `https://noctura.example.com`, and ensure Midtrans Sandbox/Production keys match the `snap.js` URL).
2. **Option A — Deploy via Cloudflare Dashboard (Git Integration)**:
   - Open **Workers & Pages → Your Worker → Settings → Variables and Secrets**.
   - Select **Paste / Import `.env`** and paste your `.env` contents.
   - *(Public runtime config such as `VITE_MIDTRANS_CLIENT_KEY` and `VITE_IMAGEKIT_URL_ENDPOINT` is automatically hydrated during SSR from the Worker runtime.)*
3. **Option B — Deploy via Wrangler CLI**:

   ```bash
   npx wrangler login
   # Upload .env.production.local to the production Worker environment (or use `npm run cf:secrets` for `.env`)
   npm run cf:secrets:prod
   npm run deploy:prod
   ```

---

## Useful Commands

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start the Vite + TanStack Start dev server on port `3000` |
| `npm run build` | Build the client & Cloudflare Worker SSR bundle for production |
| `npm run preview` | Preview the production build locally |
| `npm run api:routes` | List registered Hono API routes from `src/server/app.ts` |
| `npm run email` | Launch the React Email preview server (`src/emails`) on port `3001` |
| `npm run check` | Run Biome lint and formatting checks across the project |
| `npm run format` / `npm run lint` | Run Biome formatter or linter |
| `npm run db:generate` | Generate Drizzle migration files from `src/db/schema/` |
| `npm run db:migrate` | Apply Drizzle migrations to the local/target database |
| `npm run db:migrate:prod` | Run production migrations (`scripts/db-migrate-prod.ts`) |
| `npm run db:studio` | Open Drizzle Studio for database inspection |
| `npm run db:seed:accounts` | Seed demo accounts for all RBAC roles |
| `npm run worker:stock-cleaner` | Run the expired order stock reservation cleanup worker |
| `npm run cf:secrets` | Upload `.env` variables as secrets to the default Cloudflare Worker |
| `npm run cf:secrets:prod` | Upload `.env.production.local` variables as secrets to the `production` Cloudflare Worker (`noctura`) |
| `npm run deploy:prod` | Build for production and deploy to Cloudflare Workers (`--env production`) |
| `npm run test:concurrency` | Run the checkout concurrency load test |
| `npm run test:security` | Run webhook timing, RBAC penetration, and rate-limit/security header tests |
| `npm run simulate:flash-sale` | Run the flash-sale simulation script (`scripts/simulate-flash-sale.ts`) |

### Testing & Typechecking

```bash
# TypeScript typecheck
npx tsc --noEmit

# Run unit/integration test files (examples)
npx tsx --test tests/tracking-waybill.test.ts
npx tsx --test tests/public-env.test.ts
```
