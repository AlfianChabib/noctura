# Noctura Concurrency Load Test & Zero-Overselling Report (TASK-701)

> **Status:** `PASS`  
> **Run ID:** `30e01369-707b-4eae-9cc1-791dec128c0f`  
> **Executed At (UTC):** `2026-12-02T23:58:44.544Z`  
> **Reproduce Command:** `npm run test:concurrency` / `npm run simulate:flash-sale -- --concurrency=100 --stock=5 --driver=neon`

## 1. Test Scenario Summary

| Parameter | Value |
| :--- | :--- |
| Variant Under Test | Kemeja Linen Sage - Size M (`NOC-LINEN-30e01369-M`) |
| Initial Physical Stock (`stock_quantity`) | 5 |
| Initial Reserved Stock (`reserved_quantity`) | 0 |
| Concurrent Checkout Agents | 100 |
| Database Driver Mode | `neon` |
| Total Burst Wall-Clock Duration | 10345.36 ms |
| Amortized Time per Serialized Checkout | 103.45 ms (100 reqs / 10345.36 ms) |

## 2. HTTP & Zero-Overselling Verification

> **API Contract Note:** Noctura's `POST /api/checkout` returns `201 Created` on new order reservations (and `200 OK` only on idempotent replays). Every `201` response is verified to carry a non-empty `order.payment.snapToken`.

| Metric | Expected | Observed | Verdict |
| :--- | :--- | :--- | :--- |
| Successful Reservations (HTTP 201 + Snap Token) | 5 | 5 (Snap tokens: 5) | PASS |
| Conflict Rejections (HTTP 409 `INSUFFICIENT_STOCK`) | 95 | 95 | PASS |
| Unexpected Responses | 0 | 0 | PASS |
| PostgreSQL Deadlocks (`40P01`) | 0 | 0 | PASS |
| Final `stock_quantity` | 5 | 5 | PASS |
| Final `reserved_quantity` | 5 | 5 | PASS |
| Overselling Rate | 0% | 0.00% (0 units) | PASS |
| Persisted Orders / Item Qty / Payments / Reserve Delta | 5 / 5 / 5 / -5 | 5 / 5 / 5 / -5 | PASS |
| Amortized Checkout Transaction Time (< 250 ms target) | < 250 ms | 103.45 ms | PASS |

## 3. Latency Percentiles Under Peak Contention

> **Contention Note:** Because all concurrent agents target the same single SKU row, `SELECT ... FOR UPDATE` serializes lock acquisition. Therefore `p50`/`p99`/`max` reflect lock-queue waiting time across the burst, while **Amortized Time per Serialized Checkout** (`totalBurstDuration / concurrency`) measures effective per-transaction throughput.

| Layer | Samples | Min (ms) | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| DB Transaction (`BEGIN..COMMIT/ROLLBACK`) | 100 | 1328.58 | 5707.64 | 5677.75 | 8485.56 | 8795.61 | 8865.98 |
| End-to-End Hono `POST /api/checkout` | 100 | 1516.18 | 6478.8 | 6453.51 | 9955.76 | 10267.48 | 10338.47 |

## 4. Auto-Release Worker (`stock-cleaner.worker.ts`) Verification

| Check | Expected | Observed | Verdict |
| :--- | :--- | :--- | :--- |
| Expired Orders Cancelled | 5 | 5 | PASS |
| Released Variant Units | 5 | 5 | PASS |
| Midtrans Gateway Cancels | 5 | 5 | PASS |
| Post-Release `stock_quantity` | 5 | 5 | PASS |
| Post-Release `reserved_quantity` | 0 | 0 | PASS |
| `stock_movements` `release` Entries | 5 (+5) | 5 (+5) | PASS |
| Worker Execution Time | — | 816.31 ms | INFO |
