# System Architecture — Al Doha DXB

Last updated: 2026-12-16

## 1. Technology stack

| Layer | Choice | Why |
|-------|--------|-----|
| Runtime / hosting | Node 24 (LTS line) on VPS or Docker, Nitro `node-server` output | Single long-lived process supports embedded SQLite, on-prem Focus6 bridge and webhooks. No vendor-specific edge runtime. |
| Framework | TanStack Start + TanStack Router + React 19 | Full-stack type-safe routes, server functions (`createServerFn`) for mutations, file-based routing. Actively maintained, MIT licensed. |
| Build | Vite 8 + Tailwind CSS v4 (lightningcss) | Fast builds, zero-config Tailwind, no post-processing pipeline. |
| Data | SQLite via built-in `node:sqlite` (`DatabaseSync`), WAL mode | Zero-ops, transactional, single file to back up; sufficient for a single-storefront workload (<100 concurrent writers). Schema is portable to PostgreSQL if the site grows to multi-instance. |
| Payments | Stripe Hosted Checkout + webhooks + Refunds API | Card data never touches our servers (PCI DSS SAQ-A scope). Hosted page handles 3DS/SCA, wallets (Apple/Google Pay), regional methods. |
| Validation | Zod | Input validation at every server boundary. |
| Tests | Vitest + Testing Library | Unit and component tests. |

## 2. Current code map (Phase 2 — live)

```
src/
  server.ts                 HTTP entry; security headers (CSP, HSTS, XFO, etc.)
  start.ts                  Request middleware (CSRF protection for server functions)
  routes/
    __root.tsx              Root layout, error boundary
    index.tsx               Homepage (HeroCarousel + storefront sections)
    products.tsx            Catalogue with search/filter
    cart.tsx / checkout.tsx Cart and checkout flow (promo code + loyalty redemption)
    favourites.tsx          Saved items
    login.tsx / register.tsx  Session auth pages
    account.tsx             Customer account: profile, orders, returns, cards, addresses, loyalty
    admin.tsx               Role-guarded admin shell (separate full-screen layout)
    admin.*.tsx             Dashboard, orders, inventory, payments, returns, offers, users, reports, settings
    about.tsx / trade.tsx / branches.tsx / contact.tsx
    api/webhooks/stripe.ts  Verified Stripe webhook receiver (payments, refunds, disputes, setup)
  components/
    site/HeroCarousel.tsx   Embla-powered interactive hero carousel (reduced-motion aware)
    admin/AdminUi.tsx       Shared admin UI primitives
  lib/
    db.server.ts            Central SQLite connection, schema migrations, transactions
    auth.server.ts / auth.ts  Sessions, scrypt passwords, RBAC guards, login/register server fns
    rbac.ts                 Roles and permission matrix
    password.ts             Password hashing and policy checks
    fraud.ts                Risk scoring rules (velocity, value, disposable domains)
    promotions.ts           Pure promotion/loyalty engine (unit-tested)
    promotions.server.ts    Promotion CRUD, usage counters, checkout evaluation
    returns.server.ts       Returns, refunds (Stripe or demo) and dispute sync
    account.server.ts / account.ts  Customer account server functions
    admin.server.ts / admin.ts      Admin server functions
    commerce.ts             Server functions: getCatalogue, startCheckout, getCheckoutStatus
    checkout-core.ts        Pure pricing/validation (unit-tested)
    catalog.server.ts       Catalogue loader (Focus6 live overlay + static fallback)
    orders.server.ts        Orders, payments, inventory, audit, fraud flags
    payments.server.ts      Stripe API client, signature verification, coupons, customers, refunds
    focus6.server.ts        Focus6 read path (timeout, retry, TTL cache)
    shop-data.ts            Built-in catalogue (fallback until DB/Focus6 seeded)
    site-data.ts            Static marketing content
    cart.tsx / favourites.tsx  localStorage-backed client state
data/orders.sqlite          Persistent database (not in git)
```

## 3. Request and payment flow

1. Browser calls `startCheckout` server function with line items and customer details.
2. Server loads the authoritative catalogue (`loadCatalogue()` — Focus6 prices when configured), recomputes prices/SKUs/options in `buildCheckoutLines`, rejects unknown products, invalid options, out-of-stock items and quantities outside 1–99.
3. Server creates a `pending` order (unique reference `AD-YYYYMMDD-XXXXXX`) in a transaction-safe insert, then either:
   - **Stripe mode** (configured): creates a Hosted Checkout session bound to `order_id`/`reference`, stores the session ID on the order, returns the redirect URL.
   - **Demo mode** (`PAYMENTS_DEMO=true` and no Stripe key): marks the order paid immediately for local development only.
4. Customer pays on Stripe's domain.
5. Stripe calls `POST /api/webhooks/stripe`. Signature is verified (HMAC-SHA256, 5-minute tolerance, constant-time compare). Events are deduplicated in `webhook_events`. `checkout.session.completed` (when `payment_status=paid`) or `async_payment_succeeded` marks the order paid via `markOrderPaid`: status + payment ledger row + negative `inventory_logs` rows + audit entry, all in one SQLite transaction, idempotent.
6. Browser returns to `/checkout?status=success&session_id=...`. The page polls `getCheckoutStatus`, which reconciles against Stripe's session if the webhook has not arrived yet. Cart clears only when the server reports `paid`.

## 4. Data storage architecture

All persistent data lives in one SQLite database at `ORDERS_DB_PATH` (default `data/orders.sqlite`) on the app server's encrypted disk.

| Data | Store | Table(s) / location | Retention |
|------|-------|---------------------|-----------|
| User profiles | SQLite (planned Phase 2) | `users`, `user_addresses` | Account lifetime + 30 days after deletion request |
| Order records | SQLite | `orders` (customer PII in JSON column until field encryption lands) | 5 years (UAE VAT / audit) |
| Payment transactions | SQLite + Stripe dashboard | `payments`, `webhook_events` | 5 years; no card data stored ever |
| Inventory logs | SQLite (pushed to Focus6 in Phase 3) | `inventory_logs` | 5 years |
| Offer rules | SQLite (Phase 2) | `promotions`, `promotion_redemptions`, `loyalty_ledger` | Lifetime of promotion + 2 years |
| Audit trails | SQLite | `audit_logs` | 2 years minimum, append-only |
| Focus6 sync queue | SQLite (Phase 3) | `focus6_outbox`, `focus6_sync_state` | 90 days after acknowledgement |
| Sessions | SQLite (Phase 2) | `sessions` (hashed token, httpOnly cookie) | Expiry + 30 days |
| Uploads / media | Local filesystem `public/` (bundled) | static assets | Indefinite |

### Security controls

- **In transit**: HTTPS terminated at reverse proxy (Caddy/nginx) with HSTS; cookies `Secure; HttpOnly; SameSite=Lax`; Stripe and Focus6 bridge calls over TLS. Focus6 bridge must be reachable over TLS or a private WireGuard/VPN tunnel.
- **At rest**: host disk full-disk encryption (LUKS on Linux, BitLocker on Windows) + encrypted backups (age/GPG or `restic`). Phase 2 adds application-level encryption (AES-256-GCM) for customer PII fields with key from environment/KMS.
- **Backups**: nightly `sqlite3 .backup` (or `.backup()` API) + WAL checkpoint, uploaded encrypted off-site, 30 daily / 12 monthly retention, quarterly restore drill. See `docs/deployment.md`.
- **Privacy**: UAE Federal Decree-Law No. 45/2021 (PDPL) and GDPR-aligned practices — data minimisation (only contact + delivery fields needed to fulfil an order), purpose limitation, right of access/erasure workflow in Phase 2 admin, no card data, no third-party analytics scripts.

## 5. Payment architecture

- **PCI DSS**: SAQ-A. Cardholder data is entered only on Stripe-hosted pages. Our servers store only Stripe IDs and amounts.
- **Multiple methods**: Stripe Checkout dynamically offers cards, Apple Pay, Google Pay, and any wallets/BNPL/regional methods enabled in the Stripe dashboard (AED supported). No code change needed to enable new methods.
- **Fraud detection**: Stripe Radar rules + 3D Secure on Checkout (enabled via dashboard/Radar), plus planned server-side checks (Phase 2): velocity limits per IP/email/phone on pending orders, amount anomaly flags written to `audit_logs` and surfaced in admin.
- **Returns / refunds / partial refunds** (Phase 2, client helper already in `payments.server.ts`):
  - `returns` table: order line, quantity, reason, status (`requested → approved → received → refunded / rejected`).
  - `refunds` table: order_id, payment_id, amount, reason, Stripe refund ID, status.
  - Refunds call `createStripeRefund({paymentIntentId, amount})` with an idempotency key; webhook `charge.refunded` / `refund.updated` updates ledger.
  - Partial refunds = refund any amount ≤ captured amount minus prior refunds; inventory restocked via positive `inventory_logs` on receipt.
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
| Order processing | ✓ | ✓ | ✓ | read | own orders |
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

- Types: `percent_off`, `fixed_off`, `fixed_price`, `bundle` (product set price), `tiered` (quantity thresholds), `flash_sale` (windowed percent override); loyalty redemption applied last as an additional discount.
- Fields: code (nullable for auto-apply), type, value, scope (products/categories), min subtotal, max discount, per-customer limit, total usage limit, starts_at/ends_at, stackable flag, active.
- Application: a valid code is evaluated first; if it is non-stackable, automatic offers are skipped. Otherwise automatic offers apply by descending discount with stacking rules enforced. Loyalty points (1 point per AED paid, 1 point = 1 fils) redeem against the remaining total.
- Orders store `discount`, `promo_code`, `promo_name`; Stripe discounts are passed as a one-time coupon (`amount_off`). Redemptions are recorded in `promotion_redemptions` with usage-limit checks.

## 9. Returns, refunds, disputes and fraud (Phase 2 — implemented)

- **Returns**: customers request returns from `/account` (`returns` table, lifecycle `requested → approved → received → refunded` or `rejected`), with ownership and returnable-quantity checks. Staff manage them on `/admin/returns`.
- **Refunds**: admin refunds (full or partial, standalone or tied to a return) go through `createRefund` in `returns.server.ts`: Stripe refund via the order's PaymentIntent when Stripe is configured, otherwise a demo refund record. Refundable balance = succeeded payments minus succeeded/pending refunds. Return-linked refunds restock inventory (`inventory_logs`) and update the order to `refunded`/`partially_refunded`. Webhooks `refund.created/updated` and `charge.refunded` sync provider state.
- **Disputes**: `disputes` table synced from `charge.dispute.created/updated/closed`; orders are marked `disputed` while open and restored to their settled state on close.
- **Saved payment methods**: Stripe Checkout in `setup` mode creates a SetupIntent for the customer; the `checkout.session.completed` webhook retrieves the payment method and stores brand/last4/expiry in `payment_methods`. Customers can add/remove methods from `/account`.
- **Fraud screening**: `assessOrderRisk` scores email/IP velocity (10-minute windows), high-value orders, disposable email domains and missing IP. `block` decisions reject checkout with a generic error; `review` decisions are recorded in `fraud_flags` and surfaced on `/admin/settings`.

## 10. Delivery roadmap

- **Phase 1 (done)**: security audit and fixes, server-authoritative checkout, Stripe webhook + reconciliation, SQLite ledger schema, Focus6 read hardening, local images, security headers, tests, docs.
- **Phase 2 (done)**: auth/sessions/RBAC, users/accounts, admin modules, promotions engine, returns/refunds/partial refunds/disputes, fraud rules, saved payment methods (Stripe Customers + SetupIntents), homepage hero carousel, page audit implementation.
- **Phase 3 (next)**: Focus6 ODBC bridge and bidirectional sync, rate limiting/edge hardening, nonce-based CSP, PII field encryption + retention jobs, real catalogue seeded from Focus6, E2E/performance testing, Docker/systemd deployment.
