# API Specification — Al Doha DXB

Last updated: 2026-12-16

Server functions (`createServerFn`) are TanStack Start RPC endpoints invoked from the browser bundle; they validate input with Zod and are never trusted for pricing. HTTP API routes live under `/api/`.

## 1. Server functions

### `getCatalogue` (GET)

Returns the authoritative product catalogue.

- **Response**: `{ products: Product[], live: boolean }`
- `live: true` when prices/stock were overlaid from Focus6; `false` when the built-in catalogue is used.
- `Product`: `{ id, slug, sku, name, category, description, price, currency, image, options: {name, values[]}[], rating, reviews, inStock }`

### `startCheckout` (POST)

Creates a pending order and starts payment.

- **Input**:
  ```json
  {
    "items": [{ "productId": "string", "options": { "Option name": "value" }, "quantity": 1 }],
    "customer": {
      "name": "string (2-120)",
      "email": "valid email",
      "phone": "string (5-30)",
      "address": "string (5-200)",
      "city": "string (2-80)",
      "country": "string (2-80, default United Arab Emirates)",
      "notes": "string (optional)"
    }
  }
  ```
- **Behaviour**: rebuilds every line from the server catalogue (authoritative price, SKU, name), validates options, stock and quantities 1–99, merges duplicate lines, creates a `pending` order, then creates a Stripe Checkout session (or marks paid in demo mode).
- **Response**:
  - Stripe: `{ mode: "stripe", url: string, orderId: string, reference: string }`
  - Demo: `{ mode: "demo", orderId: string, reference: string, total: number, currency: "AED" }`
- **Errors** (thrown as Error with user-safe message): invalid input, empty cart, unknown product, invalid option, out of stock, payment not configured, payment provider failure (`Payment could not be started. Please try again.`).

### `getCheckoutStatus` (POST)

Returns the payment status of an order by Stripe Checkout session ID and reconciles with Stripe if the webhook has not arrived yet.

- **Input**: `{ sessionId: string (8-200) }`
- **Response**: `{ reference: string, status: "pending"|"paid"|"failed"|"expired"|"cancelled", currency: string, subtotal: number, paid: boolean } | null`
- `null` when no order matches the session.

## 2. HTTP routes

### `POST /api/webhooks/stripe`

Receives Stripe events.

- **Headers**: `stripe-signature: t=<unix>,v1=<hex>[,v1=...]` — verified against `STRIPE_WEBHOOK_SECRET` (HMAC-SHA256 of `"<t>.<raw body>"`, 300s tolerance, constant-time compare).
- **Responses**:
  - `200 { received: true, duplicate?: true }` — processed or duplicate event
  - `400` — invalid signature, invalid JSON or event shape
  - `403` — invalid signature (returned as 400 by handler)
  - `503` — webhook secret not configured
  - `500` — processing error; Stripe retries automatically
- **Handled events**:
  - `checkout.session.completed` — marks order paid if `payment_status === "paid"`; in `setup` mode stores the saved payment method from the SetupIntent
  - `checkout.session.async_payment_succeeded` / `async_payment_failed` / `expired`
  - `refund.created`, `refund.updated`, `charge.refunded` — sync refund ledger and order refund status
  - `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed` — sync disputes and order dispute state
- Idempotency: event IDs stored in `webhook_events`; `markOrderPaid` is transactional and checks existing payment rows.

## 3. Order status values

`pending | paid | failed | expired | cancelled | fulfilled | refunded | partially_refunded | disputed`

## 4. Phase 2 server functions

All admin functions require a staff session and the listed RBAC permission; they throw user-safe errors otherwise.

### Auth (`src/lib/auth.ts`)

| Function | Input | Result |
|----------|-------|--------|
| `registerAccount` | `{ name, email, password, phone? }` | `SessionUser` (sets `aldoha_session` cookie) |
| `loginAccount` | `{ email, password }` | `SessionUser`; generic error on bad credentials or suspended account |
| `logoutAccount` | — | deletes session row and cookie |
| `getCurrentUser` | — | `SessionUser \| null` |

### Account (`src/lib/account.ts`)

| Function | Permission | Purpose |
|----------|------------|---------|
| `getAccount` | signed in | Profile, orders, addresses, saved cards, returns, refunds, loyalty points |
| `saveProfile` | signed in | Update name/phone |
| `updatePassword` | signed in | Verify current password, enforce policy, rehash |
| `createAddress` / `removeAddress` | signed in | Address book |
| `submitReturnRequest` | signed in | Create return for owned paid/fulfilled order with quantity validation |
| `startPaymentMethodSetup` | signed in | Create Stripe SetupIntent Checkout session (requires Stripe) |
| `removePaymentMethod` | signed in | Detach from Stripe and delete local record |

### Checkout (`src/lib/commerce.ts`)

- `startCheckout` input now accepts `promoCode?: string` (max 40) and `redeemPoints?: boolean` (signed-in customers). Demo response: `{ mode: "demo", orderId, reference, subtotal, discount, total, currency, promotions: string[] }`.
- `getCheckoutStatus` response adds `discount`, `total`; `paid` is true for `paid | fulfilled | partially_refunded | refunded | disputed`.

### Admin (`src/lib/admin.ts`)

| Function | Permission | Purpose |
|----------|------------|---------|
| `getAdminDashboard` | `orders.read` | KPIs, integration status, recent orders |
| `getAdminOrders` / `setAdminOrderStatus` | `orders.read` / `orders.write` | List/filter orders; manual transitions (fulfil, cancel pending/paid, reopen) |
| `getAdminInventory` / `setInventoryAdjustment` | `inventory.read` / `inventory.write` | Stock view and logged adjustments |
| `getAdminPayments` / `reconcileAdminPayment` | `payments.read` / `payments.write` | Payment ledger; reconcile pending order with Stripe |
| `getAdminReturns` / `updateAdminReturn` | `orders.read` / `orders.write` | Return approvals, receipts, notes |
| `createAdminRefund` | `payments.write` | Full/partial refund (optional return link) |
| `getAdminPromotions` / `saveAdminPromotion` / `removeAdminPromotion` | `offers.read` / `offers.write` | Promotion rules CRUD |
| `getAdminUsersList` / `setAdminUserRole` / `setAdminUserStatus` | `users.read` / `users.write` | Roles and suspension (cannot change own role/status) |
| `getAdminReports` | `reports.read` | Revenue, discounts, refunds, daily series, top products, status mix |
| `getAdminSettingsInfo` / `getAdminAudit` / `getAdminFraudFlags` | `settings.read` / `settings.read` / `orders.read` | Env readiness, audit trail, fraud screening log |

## 5. Phase 3 endpoints (planned)

| Area | Function / Route | Purpose |
|------|------------------|---------|
| Focus6 | Bridge `GET /api/stock?since=`, `POST /api/stock/adjustments` | Bidirectional sync with outbox/retry |
| Auth | `requestPasswordReset`, `verifyEmail` | Email-based recovery and verification |
