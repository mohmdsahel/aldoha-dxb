# System Architecture — Al Doha DXB

Last updated: 2026-12-25

## 1. Technology stack

| Layer | Choice | Why |
|-------|--------|-----|
| Runtime / hosting | Netlify Free (Nitro `netlify` preset, serverless functions) or a Node 24 process (`node-server`) | Serverless-friendly with Postgres; the same code also runs as a long-lived Node server via `node .output/server/index.mjs`. |
| Framework | TanStack Start + TanStack Router + React 19 | Full-stack type-safe routes, server functions (`createServerFn`) for mutations, file-based routing. Actively maintained, MIT licensed. |
| Build | Vite 8 + Tailwind CSS v4 (lightningcss) | Fast builds, zero-config Tailwind, no post-processing pipeline. |
| Data | Supabase Postgres (managed, free tier) over `pg` Pool | Client-server database works from serverless functions; schema and seed run automatically on first request under an advisory lock. Local tests use embedded PGlite. See `docs/deployment.md`. |
| Media | Supabase Storage public bucket (`catalogue-media`) with local disk fallback | Admin catalogue uploads are served from Supabase public URLs and allowed in the CSP `img-src`; local dev falls back to `public/uploads/catalogue`. |
| Payments | Shopify Storefront API + hosted checkout (when configured); Stripe Hosted Checkout fallback | In Shopify mode, Shopify owns products, stock, cart, delivery, payment, orders and refunds. Card data never touches our servers. The legacy Stripe path remains available when Shopify is not configured. |
| Validation | Zod | Input validation at every server boundary. |
| Tests | Vitest + Testing Library | Unit and component tests. |

## 2. Current code map

```
src/
  server.ts                 HTTP entry; security headers (CSP, HSTS, XFO, etc.)
  start.ts                  Request middleware (CSRF protection for server functions)
  routes/
    __root.tsx              Root layout, error boundary
    index.tsx               Homepage (HeroCarousel + storefront sections)
    products.tsx            Catalogue with search/filter
    cart.tsx / checkout.tsx Cart and checkout flow (promo codes, delivery options, VAT quote)
    favourites.tsx          Saved items
    login.tsx / register.tsx  Session auth pages
    account.tsx             Customer account: profile, orders, returns, cards, addresses
    documents.$documentId.tsx           Printable customer tax invoice / credit note
    admin.tsx               Role-guarded admin shell (separate full-screen layout)
    admin.*.tsx             Dashboard, orders, catalogue, inventory, payments, returns, offers, shipping, invoices, users, reports, settings
    admin.documents.$documentId.tsx  Printable admin tax invoice / credit note
    about.tsx / trade.tsx / branches.tsx / contact.tsx
    api/webhooks/stripe.ts  Verified Stripe webhook receiver (payments, refunds, disputes, setup)
    api/admin/media.ts      Same-origin multipart image upload (catalogue.write)
    api/admin/catalogue/import.ts  Same-origin multipart catalogue validate/apply import (catalogue.write)
    uploads.catalogue.$filename.ts Local media file GET handler (supports CATALOGUE_MEDIA_DIR override)
  components/
    site/HeroCarousel.tsx   Embla-powered interactive hero carousel (reduced-motion aware)
    admin/AdminUi.tsx       Shared admin UI primitives
    admin/Catalogue*.tsx    Catalogue admin workspace: products, categories, media and validated import
    admin/ShippingTaxSettings.tsx  VAT/seller settings, shipping zone & rate CRUD
    tax/DocumentView.tsx    Printable tax invoice / credit note layout
  lib/
    db.server.ts            Postgres pool, schema creation, startup seeding, advisory-locked initialization, transactions
    media.server.ts         Supabase Storage (or local disk fallback) catalogue media, magic-byte validation, usage tracking and deletion guards
    inventory.server.ts     Database catalogue loader, authoritative stock levels, reservations, ledger and adjustments
    pricing.ts              Pure shipping matching, rate calculation, UAE VAT and order-total helpers (unit-tested)
    pricing.server.ts       Tax/seller settings persistence, shipping zone/rate CRUD, checkout quote with config
    invoicing.ts            Pure tax document types, numbering and cumulative credit-note VAT allocation (unit-tested)
    invoices.server.ts      Invoice/credit-note issuance, numbering sequences, document queries
    audit.server.ts         Transaction-aware audit log helper
    auth.server.ts / auth.ts  Sessions, scrypt passwords, RBAC guards, login/register server fns
    rbac.ts                 Roles and permission matrix
    password.ts             Password hashing and policy checks
    fraud.ts                Risk scoring rules (velocity, value, disposable domains)
    promotions.ts           Pure promotion engine (unit-tested)
    promotions.server.ts    Promotion CRUD, usage counters, checkout evaluation
    returns.server.ts       Returns, Stripe refunds, restocking and dispute sync
    account.server.ts / account.ts  Customer account server functions
    admin.server.ts / admin.ts      Admin server functions
    catalogue.server.ts     Admin product/category CRUD with validation, audit and inventory initialization
    catalogue-import.server.ts  Dependency-free CSV/TSV/XLSX parser, validation, dry-run and transactional import
    catalogue-admin.ts      Shared admin catalogue/media/import types and import column list
    commerce.ts             Server functions: getCatalogue, startShopifyCheckout, startCheckout, getCheckoutStatus
    checkout-core.ts        Pure pricing/validation (unit-tested)
    shopify.server.ts       Shopify Storefront API: catalogue, variant resolution, cartCreate hosted checkout
    catalog.server.ts       Catalogue loader (Shopify when configured; otherwise Postgres catalogue with Focus6 overlay; static fallback only if the database fails)
    orders.server.ts        Orders, payments, reservation commit/release, audit, fraud flags
    payments.server.ts      Stripe API client, signature verification, coupons, customers, refunds
    focus6.server.ts        Focus6 read path (timeout, retry, TTL cache)
    catalog-meta.ts         Category metadata used for catalogue seeding
    stock-catalogue.ts      Imported stock snapshot used only for initial catalogue/inventory seeding
    shop-data.ts            Built-in catalogue (last-resort fallback only)
    site-data.ts            Static marketing content
    cart.tsx / favourites.tsx  localStorage-backed client state
```

## 3. Request and payment flow

### Shopify mode (active when `SHOPIFY_STORE_DOMAIN` + `SHOPIFY_STOREFRONT_API_TOKEN` are set)

1. `loadCatalogue()` reads published products from the Shopify Storefront API (`shopify.server.ts`), caches them briefly, and maps them to the storefront `Product` shape (handle as id, variants as options, min variant price, availability, CDN image).
2. `getCatalogue` feeds `/`, `/products`, `/favourites` and the header search palette. `/admin` shows Shopify backend status.
3. Browser calls `startShopifyCheckout` with line items (product handle, selected options, quantity), optional email and note.
4. Server resolves each line to a live Shopify variant by handle + selected options, rejects unknown/out-of-stock variants, merges duplicate lines and calls Storefront `cartCreate` with variant IDs only (no browser prices).
5. Browser redirects to Shopify's hosted `checkoutUrl`; Shopify collects delivery details and payment, calculates taxes/shipping/discounts, creates the order and sends confirmations. No local pending order is created in Shopify mode.
6. Details and current limitations (customer accounts, local promotions, cart clearing, webhooks, Focus6 bridge) are in `docs/shopify.md`.

### Stripe fallback mode (only when Shopify is not configured)

1. Browser calls `startCheckout` server function with line items and customer details.
2. Server loads the authoritative catalogue (`loadCatalogue()` — Postgres catalogue with Focus6 overlay when configured), recomputes prices/SKUs/options in `buildCheckoutLines`, rejects unknown products, invalid options, out-of-stock items and quantities outside 1–99.
3. Server atomically creates a `pending` order (unique reference `AD-YYYYMMDD-XXXXXX`) and holds stock in `inventory_reservations` and `inventory_levels.reserved` (40-minute hold; conditional updates prevent oversell and short stock rolls back the order). It matches the delivery zone/rate for the customer's country/emirate, computes UAE VAT from `/admin/shipping` settings, stores the shipping/tax snapshot on the order (legacy orders default to zero shipping/tax), creates a Hosted Checkout session bound to `order_id`/`reference` with a 35-minute expiry (product lines, optional delivery line, optional VAT line when prices exclude VAT, and a fixed coupon for discounts), stores the session ID on the order, and returns the redirect URL. Checkout fails with a clear message if Stripe is not configured or delivery is unavailable; orders can never be marked paid from the browser.
4. Customer pays on Stripe's domain.
5. Stripe calls `POST /api/webhooks/stripe`. Signature is verified (HMAC-SHA256, 5-minute tolerance, constant-time compare). Events are deduplicated in `webhook_events`. `checkout.session.completed` (when `payment_status=paid`) or `async_payment_succeeded` marks the order paid via `markOrderPaid`: status + payment ledger row + reservation commit (on-hand and reserved both decremented) + promotion redemptions + automatic tax invoice + audit entry, all in one Postgres transaction, idempotent. Failed/expired sessions and admin cancellations release the hold; stale holds are lazily expired on the next stock read or checkout, and a late payment after expiry falls back to an idempotent sale movement.
6. Browser returns to `/checkout?status=success&session_id=...`. The page polls `getCheckoutStatus`, which reconciles against Stripe's session if the webhook has not arrived yet. Cart clears only when the server reports `paid`.

### Checkout quote, delivery and VAT (local/Stripe path)

- `/checkout` calls `getCheckoutQuote` (debounced) whenever items, country/emirate/city, promo code or selected delivery option change. The quote returns available delivery options, default/selected rate, VAT breakdown and payable total from server rules; checkout submission is disabled while a fresh quote is loading or errored.
- The quote and `startCheckout` share `priceCheckout` in `src/lib/pricing.ts`: zone chosen by highest priority among active matches (country match or `*` wildcard; optional UAE emirate filter); active rates in the zone are offered in sort order; rates are flat or per-item, with an optional free-delivery threshold compared against discounted merchandise; VAT can be disabled, set to any rate, and inclusive or exclusive of catalogue prices.
- Local shipping/VAT settings apply to the Stripe/local checkout path. In Shopify mode Shopify calculates its own delivery, taxes and totals on its hosted checkout.

## 4. Data storage architecture

**Database decision:** Supabase Postgres (managed free tier) is used instead of embedded SQLite because Netlify Functions have no persistent disk. The app connects with a `pg` Pool (one connection per serverless instance, using the transaction pooler URI on port 6543). Schema creation and seeding are idempotent and guarded by a Postgres advisory lock (`pg_advisory_xact_lock`) so concurrent cold starts are safe.

All persistent data lives in the Supabase Postgres database at `DATABASE_URL` (Transaction pooler URI). Catalogue media lives in the public `catalogue-media` Supabase Storage bucket (local disk fallback in development). See `docs/deployment.md` for setup and backups.

| Data | Store | Table(s) / location | Retention |
|------|-------|---------------------|-----------|
| Product catalogue | Postgres | `categories`, `products` (price in fils; options/specs JSON) | Lifetime of product + 2 years |
| Inventory levels | Postgres | `inventory_levels` (per product/warehouse on-hand and reserved) | Current state; history in ledger |
| Stock reservations | Postgres | `inventory_reservations` (order/product hold, expiry, status: active/committed/released/expired) | 1 year after order completion |
| Inventory ledger | Postgres (pushed to Focus6 in Phase 3) | `inventory_ledger` (immutable movements with on-hand delta, reserved delta, balance/available after) | 5 years |
| Schema / seed metadata | Postgres | `app_meta` | Indefinite |
| User profiles | Postgres | `users`, `addresses` | Account lifetime + 30 days after deletion request |
| Order records | Postgres | `orders` (customer PII in JSON column until field encryption lands; shipping/VAT snapshot columns) | 5 years (UAE VAT / audit) |
| Shipping & tax config | Postgres | `shipping_zones`, `shipping_rates`, `app_meta.tax_settings` (VAT toggles/rate, seller snapshot incl. TRN) | Lifetime of configuration + audit |
| Tax invoices / credit notes | Postgres | `invoices`, `credit_notes`, `document_sequences` (snapshots of seller, buyer and lines) | 5 years (UAE VAT) |
| Payment transactions | Postgres + Stripe dashboard | `payments`, `webhook_events` | 5 years; no card data stored ever |
| Offer rules | Postgres | `promotions`, `promotion_redemptions` | Lifetime of promotion + 2 years |
| Audit trails | Postgres | `audit_logs` | 2 years minimum, append-only |
| Focus6 sync queue | Postgres (Phase 3, planned) | `focus6_outbox`, `focus6_sync_state` | 90 days after acknowledgement |
| Sessions | Postgres | `sessions` (hashed token, httpOnly cookie) | Expiry + 30 days |
| Uploads / media | Supabase Storage bucket `catalogue-media` (local disk fallback in dev) | uploaded images served from public Supabase URLs or `/uploads/catalogue/...` | Indefinite |

### Catalogue, inventory and initialization (Phase 1 data foundation)

- **Schema**: all tables are defined in `SCHEMA_STATEMENTS` in `src/lib/db.server.ts` using idempotent DDL (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`). There are no separate migration files; schema changes are additive and run automatically on the next cold start inside the advisory-locked initialization transaction.
- **Initial seeding**: on first start, initialization seeds 8 categories, 14,420 priced products (including sold-out items with zero stock) and matching `inventory_levels` for warehouse `main`, based on the supplied stock snapshot in `stock-catalogue.ts`. 4,039 products start with quantity > 0. The seed is guarded by `app_meta.catalogue_seed_version`, so restarts and later manual edits are not overwritten. Product IDs keep the existing storefront ID scheme so carts, favourites and historical orders stay compatible.
- **Legacy inventory migration**: old `inventory_logs` rows are copied into `inventory_ledger` with running `balance_after`, `reference_type='legacy'`, and idempotency keys, then the old table is dropped. `inventory_ledger.product_id` intentionally has no foreign key so historical entries survive products being removed.
- **Authoritative stock**: storefront availability reads `inventory_levels` (`quantity - reserved > 0`). Manual adjustments from `/admin/inventory` update the level, append a ledger row with `balance_after`/`available_after` and audit entry; negative manual adjustments are rejected and adjustments cannot cut into reserved units. Paid orders commit reservations, and successful return restocks increase stock using idempotency keys in the same transaction as payments/refunds.
- **Stock reservations (oversell protection)**: `startCheckout` reserves every cart line atomically with the order insert using conditional `UPDATE ... WHERE quantity - reserved >= ?`; insufficient stock throws a user-safe message and rolls back the order/audit row. Holds expire after 40 minutes (Stripe Checkout session expires at 35 minutes). `markOrderPaid` commits active holds once (on-hand and reserved both decrease, ledger `sale` carries both deltas); failed/expired webhook events, checkout-session failures, reconciliation expiry and admin cancellations release holds; expired holds are swept lazily on catalogue/inventory reads and before new checkouts, marking pending orders `expired`. Every hold, release, expiry, sale and manual movement writes an `inventory_ledger` row with `delta`, `reserved_delta`, `balance_after` and `available_after`.
- **Manual workflow now**: staff update stock in `/admin/inventory` (search by SKU/name/category, +/- delta, reason, recent ledger). Product/category metadata, media uploads and bulk catalogue imports are managed in `/admin/catalogue`; the Focus6 bridge can later read/reconcile these tables and push adjustment outbox rows without changing the storefront data model.
- **Catalogue admin CRUD, media & validated import (done 2026-12-22)**:
  - `/admin/catalogue` provides Products (search/filter/paginate, create/edit/delete, options/spec JSON editors, image picker), Categories (title, blurb, image, sort order, delete guard), Media (upload PNG/JPEG/WebP/GIF up to 5 MB, alt text, copy path, delete guard) and Import tabs. Write actions require `catalogue.write`; read-only roles can view the workspace.
  - Product saves validate SKU format/uniqueness, local image paths, price, options and specs; SKU is immutable after creation. Creating a product with stock posts an `initial_stock` ledger row; edits never mutate stock. Deleting a product is blocked when any order references it or it has active reservations (archive instead). Category slugs are immutable because products and promotions reference them, and categories with products cannot be deleted. All mutations write `audit_logs`.
  - `media_assets` stores metadata/alt text. When Supabase Storage is configured (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`), uploads go to the public `catalogue-media` bucket and are served from its public URL; without it, files are written under `public/uploads/catalogue` and served locally at `/uploads/catalogue/...`. Upload validates magic-byte MIME type (`image/png|jpeg|webp|gif`) and 5 MB limit; usage counts come from `products.image` and `categories.image`, and used files cannot be deleted.
  - Import accepts CSV, TSV and XLSX (first worksheet; stored/deflated ZIP entries parsed with `node:zlib`; legacy `.xls` rejected). Required columns `sku`, `name`, `category`, `price`; optional `stock`, `status`, `slug`, `description`, `image`, `options`, `specs`, `currency` with header aliases. Validate mode is a pure dry-run with row-level errors and preview; apply re-validates in one transaction and writes nothing if any row has errors. Rows upsert by SKU (preserving existing product IDs/SKUs), can create missing categories when explicitly enabled, reject local image paths outside `/...`, enforce options/spec JSON limits, and adjust stock only through `applyInventoryMovement` with idempotency keys and reserved-stock guards. Applied imports record a `catalogue.import.applied` audit entry.
  - Storefront category metadata is loaded from the Postgres `categories` table (`loadStoreCategories`) so admin edits to title, blurb, image and sort order appear in navigation/category cards immediately; the static `stockCategories` list remains only as a fallback when no database categories are available.
  - Admin HTTP upload/import routes perform their own same-origin check (`Origin` vs `Host`/`X-Forwarded-Host`, `Sec-Fetch-Site`) because the server-function CSRF middleware does not cover raw route handlers.

### Security controls

- **In transit**: HTTPS terminated at reverse proxy (Caddy/nginx) with HSTS; cookies `Secure; HttpOnly; SameSite=Lax`; Stripe and Focus6 bridge calls over TLS. Focus6 bridge must be reachable over TLS or a private WireGuard/VPN tunnel.
- **At rest**: host disk full-disk encryption (LUKS on Linux, BitLocker on Windows) + encrypted backups (age/GPG or `restic`). Phase 2 adds application-level encryption (AES-256-GCM) for customer PII fields with key from environment/KMS.
- **Backups**: scheduled `pg_dump` against Supabase (or dashboard backups), stored encrypted off-site, 30 daily / 12 monthly retention, periodic restore drill. See `docs/deployment.md`.
- **Privacy**: UAE Federal Decree-Law No. 45/2021 (PDPL) and GDPR-aligned practices — data minimisation (only contact + delivery fields needed to fulfil an order), purpose limitation, right of access/erasure workflow in Phase 2 admin, no card data, no third-party analytics scripts.

## 5. Payment architecture

- **PCI DSS**: SAQ-A. Cardholder data is entered only on Stripe-hosted pages. Our servers store only Stripe IDs and amounts.
- **Multiple methods**: Stripe Checkout dynamically offers cards, Apple Pay, Google Pay, and any wallets/BNPL/regional methods enabled in the Stripe dashboard (AED supported). No code change needed to enable new methods.
- **Fraud detection**: Stripe Radar rules + 3D Secure on Checkout (enabled via dashboard/Radar), plus planned server-side checks (Phase 2): velocity limits per IP/email/phone on pending orders, amount anomaly flags written to `audit_logs` and surfaced in admin.
- **Returns / refunds / partial refunds** (Phase 2, client helper already in `payments.server.ts`):
  - `returns` table: order line, quantity, reason, status (`requested → approved → received → refunded / rejected`).
  - `refunds` table: order_id, payment_id, amount, reason, Stripe refund ID, status.
  - Refunds call `createStripeRefund({paymentIntentId, amount})` with an idempotency key; webhook `charge.refunded` / `refund.updated` updates ledger.
  - Partial refunds = refund any amount ≤ captured amount minus prior refunds; inventory restocked via positive `inventory_ledger` movements on receipt.
- **Disputes** (Phase 2): `disputes` table tracking Stripe dispute ID, status, evidence due date, outcome; webhooks `charge.dispute.created/closed`; admin page to submit evidence via Stripe dashboard/API.

## 6. Focus6 6.0130 ODBC bidirectional sync (Phase 3 design)

Focus6 is a Windows desktop/SQL Server ERP; the website cannot talk ODBC directly. Architecture:

```
Website (Node)  <--HTTPS JSON, API key-->  On-prem Focus6 Bridge (Windows service, Node/Python/.NET)
                                              |  ODBC Driver for SQL Server
                                              v  Focus6 company database (read views + stored procs)
```

**Read path (live now, hardened)**: `focus6.server.ts` calls `GET {FOCUS6_API_URL}{FOCUS6_STOCK_PATH}` with auth header, timeout, retry and 60s cache. Expected rows `{sku, stock, price, currency}`.

**Write path (Phase 3)**:
- Website writes stock adjustments to `focus6_outbox` inside the same DB transaction as order/return events.
- A worker posts batches to the bridge `POST /api/stock/adjustments` (idempotent by outbox ID), bridge applies them to Focus6 via stored procedure, returns acknowledgement; failed items retry with exponential backoff and surface in admin.
- Bridge exposes `GET /api/stock?since=<cursor>` for delta pulls; website stores cursor in `focus6_sync_state` and reconciles nightly against a full snapshot.

**Required from you before implementation**: Focus6 bridge host/OS, database engine + version, DSN/connection details (via secret store, not email), item master schema (SKU column, stock/warehouse table, price list table), whether write access is via API/stored procedures, sync frequency, and a test company database.

## 7. Authentication, RBAC and page audit

Roles (Phase 2, implemented): `customer`, `support`, `warehouse`, `manager`, `admin`. Permissions are declared in `src/lib/rbac.ts` and enforced by `requirePermission` inside every admin server function; admin navigation filters links by permission. Passwords use scrypt with per-user salts (`src/lib/password.ts`). Sessions are random 32-byte tokens stored as SHA-256 hashes in `sessions`, sent in an httpOnly `SameSite=Lax` cookie (`aldoha_session`, 30 days, `Secure` on HTTPS). The first admin is bootstrapped from `ADMIN_EMAIL`/`ADMIN_PASSWORD` on startup.

| Module | Admin | Manager | Support | Warehouse | Customer |
|--------|-------|---------|---------|-----------|----------|
| Inventory management | ✓ | ✓ | read | ✓ | — |
| Catalogue management (products, categories, media, import) | ✓ | ✓ | read | read | — |
| Order processing & fulfillment | ✓ | ✓ | ✓ | ✓ (no paid cancellation/refunds) | own orders |
| Transactional email outbox | ✓ | ✓ | ✓ | — | — |
| Payment reconciliation | ✓ | ✓ | read | — | — |
| Offer configuration | ✓ | ✓ | — | — | — |
| User management | ✓ | read | read | — | own account |
| Reporting & analytics | ✓ | ✓ | ✓ | — | — |
| System settings | ✓ | read | — | — | — |

**Page audit decisions**:
- Keep: Home, Products, Product detail, Cart, Checkout, Order confirmation, Account (profile, addresses, orders, returns, saved payment methods), Favourites, About, Trade, Branches, Contact.
- Merge/remove: no separate "search" page (search is in header command palette + filters on Products); no standalone wishlist marketing page; login/register become dialogs or two minimal routes.
- Add: `/admin` area (separate layout, role guard), `/account` area, `/orders/:reference` tracking/public status via signed reference + email verification.

## 8. Promotion engine (Phase 2 — implemented)

Rule model evaluated server-side during `startCheckout` before order creation (`src/lib/promotions.ts`, `promotions.server.ts`):

- Types: `percent_off`, `fixed_off`, `fixed_price`, `bundle` (product set price), `tiered` (quantity thresholds), `flash_sale` (windowed percent override).
- Fields: code (nullable for auto-apply), type, value, scope (products/categories), min subtotal, max discount, per-customer limit, total usage limit, starts_at/ends_at, stackable flag, active.
- Application: a valid code is evaluated first; if it is non-stackable, automatic offers are skipped. Otherwise automatic offers apply by descending discount with stacking rules enforced.
- Orders store `discount`, `promo_code`, `promo_name` and applied promotions; Stripe discounts are passed as a one-time coupon (`amount_off`). Redemptions are recorded in `promotion_redemptions` inside `markOrderPaid` when payment succeeds, so abandoned or failed checkouts never consume usage limits.

## 9. Returns, refunds, disputes and fraud (Phase 2 — implemented)

- **Returns**: customers request returns from `/account` (`returns` table, lifecycle `requested → approved → received → refunded` or `rejected`), with ownership and returnable-quantity checks. Staff manage them on `/admin/returns`.
- **Refunds**: admin refunds (full or partial, standalone or tied to a return) go through `createRefund` in `returns.server.ts`: Stripe refund via the order's PaymentIntent (requires configured Stripe and a settled payment; fails otherwise). Refundable balance = succeeded payments minus succeeded/pending refunds. Return-linked refunds restock inventory (`inventory_levels` + `inventory_ledger`) and update the order to `refunded`/`partially_refunded` once the refund succeeds. Pending provider refunds stay `pending` until the webhook confirms them. Webhooks `refund.created/updated` and `charge.refunded` sync provider state.
- **Disputes**: `disputes` table synced from `charge.dispute.created/updated/closed`; orders are marked `disputed` while open. On close, won/warning-closed disputes restore the order to its settled/refunded state based on succeeded refunds; lost/charge-refunded disputes mark the order `refunded`.
- **Saved payment methods**: Stripe Checkout in `setup` mode creates a SetupIntent for the customer; the `checkout.session.completed` webhook retrieves the payment method and stores brand/last4/expiry in `payment_methods`. Customers can add/remove methods from `/account`.
- **Fraud screening**: `assessOrderRisk` scores email/IP velocity (10-minute windows), high-value orders, disposable email domains and missing IP. `block` decisions reject checkout with a generic error; `review` decisions are recorded in `fraud_flags` and surfaced on `/admin/settings`.

## 10. Shipping, VAT and tax documents (Phase 2 slice — implemented 2026-12-22)

- **Configuration (`/admin/shipping`, permission `settings.read` / `settings.write`)**: VAT enable toggle, VAT rate in basis points (default 500 = 5%), whether catalogue prices include VAT, and seller name/TRN/address/email/phone printed on documents. Seller TRN must be 15 digits when present and the UI/admin dashboard warns while it is blank. Shipping zones have a name, normalized country list (`AE`, ISO codes or `*` wildcard), optional UAE emirate filter, priority (higher wins) and active flag. Each zone has rates with flat or per-item charge, optional free-delivery threshold against discounted merchandise, optional delivery-day range, active flag, sort order and description. All mutations write audit entries.
- **Initial defaults**: migration `0003_shipping_tax_invoices` creates the tables and startup seeds three zones (Dubai priority 30; other UAE emirates priority 20; international `*` priority 10) with Standard/Express Dubai rates, Other UAE delivery and International delivery; the seed is guarded by `app_meta.shipping_seed_version` and not overwritten on restart.
- **Order snapshot and totals**: orders store `shipping_rate_id`, `shipping_name`, `shipping_amount`, `tax_rate_bp`, `tax_amount`, `tax_inclusive` and `taxable_amount` in minor units. `orderTotalAmount` returns discounted merchandise + shipping + VAT only when exclusive; legacy orders default these columns to zero so historical totals are unchanged. Checkout, Stripe line items, admin orders/payments/returns, account history and reports all use these helpers.
- **Tax invoices**: `markOrderPaid` calls `ensureInvoiceForOrderInTransaction` in the same transaction as status/payment/stock, including already-settled/retry paths for legacy paid orders. Invoices are unique per order (`invoices.order_id`), numbered `INV-YYYY-000001` via `document_sequences`, and store snapshots of seller (with TRN), buyer (including emirate), lines, subtotal, discount, delivery, VAT rate/inclusive flag, taxable amount, VAT, total and payment reference. Audited as `invoice.issued`.
- **Credit notes**: when a refund succeeds (`createRefund` or `syncRefundFromProvider`), `issueCreditNoteForRefundInTransaction` issues one credit note per refund (`credit_notes.refund_id` unique), numbered `CN-YYYY-000001`, linked to the order's invoice and carrying the refund reason and lines (return items when linked, otherwise a single refund line). VAT is allocated proportionally and cumulatively from the invoice VAT based on cumulative succeeded refunds (rounded, capped at invoice VAT) so partial refunds never over-credit. Legacy refunds ensure the invoice exists first. Audited as `credit_note.issued`.
- **Viewing/printing**: `/admin/invoices` lists both document types; `/admin/documents/$documentId` and `/documents/$documentId` render `DocumentView` with a print/save-PDF action and print-only styling. Customer access requires sign-in and ownership by `order.userId` or matching customer email; admin access requires `orders.read`. Admin orders and account history link directly to issued documents.
- **Reporting**: dashboard and reports show net revenue excluding VAT alongside VAT collected; top-product revenue is net of included VAT.

## 11. Fulfillment, notifications and account completion (Phase 4 — implemented 2026-12-22)

- **Fulfillment model (`src/lib/fulfillment.ts`, `src/lib/fulfillment.server.ts`)**: `shipments` (reference `SHP-YYYYMMDD-XXXXXX`, carrier, service, tracking number/URL, status `pending → shipped → delivered` or `cancelled`, notes, timestamps, creator) and `shipment_items` (line index, stable line key `productId:sortedOptions`, product/SKU/name/options snapshot, quantity). `buildFulfillmentSummary` derives per-line ordered/allocated/shipped/pending/remaining and overall `unfulfilled | partially_fulfilled | fulfilled`, ignoring cancelled shipments. Shipments can be partial or full, created pending and dispatched later, marked delivered (idempotent), or cancelled while pending/shipped. Validation rejects non-integer quantities, duplicate/unknown lines, zero quantities, over-allocation and non-http(s) tracking URLs.
- **Order automation and cancellation**: when all ordered quantities are shipped, `recomputeOrderFulfillmentInTransaction` moves `paid → fulfilled` and sets `orders.fulfilled_by_shipments = 1`; cancelling a shipment on an auto-fulfilled order reopens it to `paid` with an "Order reopened" event, while manually fulfilled orders are left untouched. Manual admin status changes reset the flag. `cancelOrderWithRestock` closes unpaid orders directly; for paid orders it refunds the remaining refundable balance through Stripe (`createRefund`, credit note issued), cancels open shipments, restocks unreturned quantities through the inventory ledger with idempotency keys (`order:<id>:cancel_restock:<lineIndex>`) and records audit/events. The admin action requires `payments.write` when the order is paid; delivered shipments cannot be cancelled.
- **Timeline**: `order_events` stores customer-visible order/shipment/refund/return/dispute/status events with actor, description and JSON metadata (stripped from admin DTOs). Customers see visible events on `/account`; staff see the full timeline on `/admin/shipments`.
- **Transactional email (`src/lib/notifications.server.ts`, `src/lib/email.server.ts`, `src/lib/email-templates.ts`)**: HTML + plain-text templates for order confirmation, shipment shipped, shipment delivered, order cancelled, refund issued, return status update, password reset and email verification, with all user-supplied values escaped. Every event enqueues into `email_outbox` inside the same transaction with a unique `dedupe_key`. Delivery uses Resend's REST API (`RESEND_API_KEY`, `EMAIL_FROM`, optional `EMAIL_REPLY_TO`). Failures retry with backoff 1/5/30/120/360 minutes up to 5 attempts then `failed`; stale `sending` rows (over 10 minutes) are recovered; unconfigured environments leave rows `queued`. After commit, webhook/checkout/auth/account/admin actions make a best-effort outbox pass. Staff manage the queue at `/admin/emails`; SPF/DKIM/DMARC setup is documented in `docs/deployment.md`.
- **Account auth recovery (`src/lib/auth-recovery.server.ts`, `/forgot-password`, `/reset-password`, `/verify-email`)**: email verification tokens (24 hours) and password reset tokens (60 minutes) are random 32-byte values stored as SHA-256 hashes, single use, invalidated by newer requests, and rate-limited (3 per 15 minutes). Reset requests always return a generic response; completing a reset updates the password and revokes all sessions. Registration sends a verification email and `/account` shows a resend banner until verified.
- **Admin fulfillment and packing slips**: `/admin/shipments` (permission `fulfillment.read` / `fulfillment.write`) lists paid orders awaiting fulfillment with per-line remaining quantities, creates partial/full shipments, dispatches pending shipments, marks deliveries, cancels shipments, shows timeline/returns/refunds and provides a cancel-order form with restock/refund summary. `/admin/packing-slips/$orderId` renders a printable packing slip with seller details, ship-to address, remaining quantities, shipment/tracking details and signature lines.
- **Migration `0004_fulfillment_notifications_auth`**: adds `users.email_verified_at` (existing users backfilled as verified), `orders.fulfilled_by_shipments`, `shipments`, `shipment_items`, `order_events`, `email_outbox`, `password_reset_tokens`, `email_verification_tokens` and backfills `order_events` for existing orders.

## 12. Delivery roadmap

- **Phase 1 (done)**: security audit and fixes, server-authoritative checkout, Stripe webhook + reconciliation, inventory ledger schema, Focus6 read hardening, local images, security headers, tests, docs.
- **Phase 1 data foundation (done 2026-12-22)**: typed database schema + seeded catalogue/inventory from the supplied stock snapshot (14,420 products, 4,039 in stock), inventory levels/ledger wired to checkout, returns and `/admin/inventory`; **stock reservations/oversell protection (done 2026-12-22)**: atomic checkout holds, expiry release, idempotent reservation commit on payment, release on failure/cancel and concurrency/ledger tests; loyalty removed; Focus6 access deferred until bridge credentials.
- **Phase 2 (done)**: auth/sessions/RBAC, users/accounts, admin modules, promotions engine, returns/refunds/partial refunds/disputes, fraud rules, saved payment methods (Stripe Customers + SetupIntents), homepage hero carousel, page audit implementation.
- **Catalogue admin CRUD, media & validated import (done 2026-12-22)**: `/admin/catalogue` product/category/media CRUD, media storage (`media_assets`; Supabase Storage/`public` uploads), CSV/TSV/XLSX validated dry-run/atomic import with ledgered stock, dynamic database-driven storefront category metadata, `catalogue.read`/`catalogue.write` RBAC permissions, audit entries and tests.
- **Shipping zones/rates, UAE VAT and tax invoices/credit notes (done 2026-12-22)**: seeded zones/rates, `/admin/shipping` configuration, checkout delivery/VAT quote and Stripe line items, automatic idempotent invoices on payment and credit notes on successful refunds with proportional VAT allocation, printable admin/customer documents, net-of-VAT reporting and tests.
- **Phase 4 — fulfillment, notifications and account completion (done 2026-12-22)**: partial/full shipments, tracking, packing slips, auto-fulfillment and reopen rules, order cancellation with Stripe refund + idempotent restock; order timeline for staff and customers; Resend transactional templates with durable outbox, retries, dedupe and `/admin/emails` resend/retry; single-use expiring password reset and email verification with rate limits and session revocation; tests for fulfillment transitions, outbox/Resend payloads/templates and auth token expiry/single use.
- **Netlify Free + Supabase Free deployment (done 2026-12-25)**: migration from embedded SQLite/Drizzle to Supabase Postgres over async `pg`, Nitro `netlify` preset build, Supabase Storage media with CSP allowance, admin password reconciliation on bootstrap, full test suite on embedded PGlite, Netlify/Supabase setup docs in `docs/deployment.md`.
- **Next slices**: Focus6 ODBC bridge, rate limiting/edge hardening, nonce-based CSP, PII field encryption + retention jobs, E2E/performance testing, Docker/systemd deployment.
