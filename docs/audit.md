# Code Audit — Al Doha DXB

Date: 2026-12-16
Scope: every hand-written file under `src/`, `scripts/`, `vite.config.ts`, `package.json`, `.env.example`, plus the data layer.

Status legend: **Fixed** = resolved in this change set; **Phase N** = scheduled in the delivery roadmap (`docs/architecture.md`).

## Critical (security / money loss)

| # | Finding | Evidence | Resolution | Status |
|---|---------|----------|------------|--------|
| C1 | **Client-controlled prices.** Checkout took `unitAmount`/`name` from the browser and, for unknown product IDs, fell back to the client value (allowing zero/arbitrary price orders). | old `src/lib/payments.ts`, `src/lib/commerce.ts` `placeOrder` | Prices, names, SKUs and options are now rebuilt from the authoritative catalogue in `src/lib/checkout-core.ts` (`buildCheckoutLines`). Unknown products, invalid options and out-of-stock items are rejected. | Fixed |
| C2 | **Client could mark any order paid.** `confirmOrder` set status `paid` for any `paymentRef` supplied by the browser; demo mode was active automatically whenever no Stripe key existed, so anyone could place free "paid" orders. | old `src/lib/commerce.ts` `confirmOrder` / `placeOrder` | Orders only become `paid` through a signature-verified Stripe webhook or server-side Stripe reconciliation. All demo payment/data scaffolding was removed: checkout requires configured Stripe and never marks orders paid from the browser. `confirmOrder` removed. | Fixed |
| C3 | **No payment webhook.** No way to trust payment outcomes; status depended on the browser returning. | — | Added `POST /api/webhooks/stripe` with HMAC-SHA256 signature verification (`verifyStripeSignature`), timestamp tolerance, idempotent event log, handlers for completed / async succeeded / async failed / expired. | Fixed |
| C4 | **Open redirect / origin injection.** `success_url` and `cancel_url` used a client-supplied `origin`; Stripe error bodies were returned to the browser. | old `src/lib/payments.ts` | Origin is derived server-side from `APP_ORIGIN` or the request URL. Provider errors are logged server-side and replaced with a generic message. | Fixed |
| C5 | **Bidirectional Focus6 write path absent and not authenticated.** | `src/lib/focus6.server.ts` header | Read path hardened (timeout, retry, cache, URL scheme check). Bidirectional sync via an authenticated ODBC bridge is specified in `docs/architecture.md`; implementation is **Phase 3** pending Focus6 connection details. | Partly fixed / Phase 3 |

## High

| # | Finding | Resolution | Status |
|---|---------|------------|--------|
| H1 | Payment session and order were created by two separate browser calls; failures left orphan sessions or missing orders. | Single `startCheckout` server function persists the order, then creates the Stripe session from the same server lines and stores the session ID (`setOrderPaymentRef`). | Fixed |
| H2 | Cart was cleared whenever URL contained `?status=success`, even if payment was unpaid, failed or forged. | Cart clears only after server reports the order as `paid`; success page polls status and shows processing / failure states. | Fixed |
| H3 | **All product, category and banner images pointed at `/api/ide/v1/text_to_image` — an endpoint that does not exist outside Lovable. Storefront rendered broken images everywhere.** | Mapped to local files in `public/` (`shop-data.ts`, `site-data.ts`). No external image endpoints remain. | Fixed |
| H4 | Focus6 fetch had no timeout, no retries, no cache; every catalogue load called the ERP; errors were swallowed without logging. | `AbortSignal.timeout`, 2 attempts, TTL cache (`FOCUS6_CACHE_TTL_MS`), URL scheme validation, logged fallback. | Fixed |
| H5 | No HTTP security headers (CSP, HSTS, frame, sniffing, referrer, permissions). | Added in `src/server.ts` (`withSecurityHeaders`) on every response. CSP currently allows inline scripts/styles required by the framework; nonce/hash tightening is scheduled. | Fixed |
| H6 | Checkout is unauthenticated and unlimited (no rate limiting, no bot protection). | Server pricing + stock checks remove the financial risk. Rate limiting / CAPTCHA is **Phase 3** (edge/reverse-proxy layer). | Phase 3 |

## Medium

| # | Finding | Resolution | Status |
|---|---------|------------|--------|
| M1 | `placeOrder` accepted unknown `productId` with client price and did not validate option values or stock. | `buildCheckoutLines` enforces known product, valid options/values, `inStock`, quantity 1–99 and merges duplicate lines. | Fixed |
| M2 | Order DB had no `updated_at`, no unique reference, no WAL/busy timeout, no ledger, no Cloudflare-free simplification. | `orders.server.ts` rewritten for Node SQLite: WAL, foreign keys, busy timeout, schema migration, unique reference, `payments`, `inventory_logs`, `audit_logs`, `webhook_events` tables. Dead Cloudflare D1 branch removed (hosting is Node/VPS). | Fixed |
| M3 | Order status transitions were unconstrained (`setOrderStatus` accepted any string). | Typed `OrderStatus` union; paid transition is idempotent and transactional, verifies paid amount ≥ order total, writes payment ledger + inventory + audit entries. | Fixed |
| M4 | Displayed prices (live Focus6) could differ from order prices (static catalogue). | Both display and checkout use `loadCatalogue()` (`src/lib/catalog.server.ts`). | Fixed |
| M5 | PII (name, phone, address) stored as plain JSON in SQLite; `npm run orders` prints it. | Storage relies on disk encryption + encrypted backups; application-level field encryption, retention purge and redacted operator views remain planned. | Partly fixed / Phase 3 |
| M6 | No authentication, accounts, RBAC, admin or returns/refund flows. | Delivered in Phase 2: scrypt auth + hashed cookie sessions, RBAC matrix, `/account`, `/admin/*` modules, promotions, returns/refunds/disputes, fraud scoring, saved payment methods. | Fixed |
| M7 | Catalogue is deterministic placeholder data (fake ratings/reviews, generated SKUs) served from code. | Real product/inventory tables seeded from Focus6 item master are **Phase 3**. | Phase 3 |
| M8 | Unused legacy exports (`getProductById`, `isFocus6Configured`, old `payments.ts`). | Removed. | Fixed |

## Low / maintainability

| # | Finding | Resolution | Status |
|---|---------|------------|--------|
| L1 | Two lockfiles (`bun.lock` pinned to Lovable's private registry, `package-lock.json`). | Removed `bun.lock`, regenerated npm lockfile (done in previous change). | Fixed |
| L2 | Lovable coupling (`@lovable.dev/vite-tanstack-config`, `.lovable`, telemetry, CDN asset pointers). | Removed; standalone `vite.config.ts` builds `node-server` (done in previous change). | Fixed |
| L3 | Only one routing test; no tests for pricing, payments or signatures. | Added unit tests for pricing, Stripe signatures, promotions, fraud, RBAC and password hashing (demo-seed tests removed with the demo scaffolding). | Fixed |
| L4 | Stale `.wrangler/` Cloudflare artefact directory. | Safe to delete; left untouched. | Housekeeping |
| L5 | `scripts/list-orders.mjs` prints full customer PII. | Operator console script retained; authenticated admin pages now provide the standard order view. Restrict to server operators. | Partly fixed |
| L6 | `error-capture.ts` monkey-patches `console.error` globally. | Kept: it is the workaround for h3 swallowing SSR errors. Documented. | Accepted |

## Verified after fixes

- `npm run typecheck` — clean.
- `npm run build` — succeeds, Nitro `node-server` output.
- `npm test` — all remaining unit tests pass (demo-seed tests removed).
- Runtime smoke test — `/` and `/products` return 200 with security headers, local images resolve, `/api/webhooks/stripe` returns 503 when unconfigured, existing SQLite database migrates in place and `npm run orders` still reads it. `/login`, `/register`, `/account`, `/admin` (role-gated) and the hero carousel on `/` are live. Demo mode and seeded demo accounts have been removed; the application runs only on real accounts and real Stripe payments.
