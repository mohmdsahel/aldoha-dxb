# API Specification — Al Doha DXB

Last updated: 2026-12-22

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
      "emirate": "Dubai | Abu Dhabi | Sharjah | Ajman | Umm Al Quwain | Ras Al Khaimah | Fujairah (optional)",
      "notes": "string (optional)"
    },
    "promoCode": "string (optional)",
    "shippingRateId": "string (optional, one of the delivery options quoted for the address)"
  }
  ```
- **Behaviour**: atomically creates a `pending` order plus active stock reservations in `inventory_reservations` / `inventory_levels.reserved` (conditional update prevents oversell; short stock throws `Only N of <product> available.` or `<product> is out of stock.` and rolls back the order). Total hold TTL is 40 minutes; the Stripe Checkout session expires after 35 minutes via `expires_at`. Every line is rebuilt from the server catalogue (authoritative price, SKU, name); validates options, stock and quantities 1–99, merges duplicate lines, applies promotions, then matches the delivery zone/rate (priority-based, emirate/country/wildcard) and computes UAE VAT (default 5% inclusive, configurable in `/admin/shipping`). The shipping and tax snapshot is stored on the order. When prices exclude VAT, a separate VAT line is added to Stripe; inclusive VAT is not charged twice. Promotion redemptions are written only when the order is marked paid. Failed/expired/cancelled checkouts release the hold; payment commits it once.
- **Response**: `{ mode: "stripe", url: string, orderId: string, reference: string }`
- **Errors** (thrown as Error with user-safe message): invalid input, empty cart, unknown product, invalid option, out of stock, delivery not available for the address / selected rate, invalid or ineligible promo code, payment not configured (`Online payment is not configured yet. Please contact us to place your order.`), payment provider failure (`Payment could not be started. Please try again.`).

### `getCheckoutQuote` (POST)

Prices the cart from the authoritative server catalogue for a delivery location, promo code and delivery option. Used by `/checkout` to show delivery choices, VAT and the payable total before payment.

- **Input**:
  ```json
  {
    "items": [{ "productId": "string", "options": {}, "quantity": 1 }],
    "location": { "country": "United Arab Emirates", "emirate": "Dubai (optional)", "city": "Dubai (optional)" },
    "promoCode": "string (optional)",
    "shippingRateId": "string (optional)"
  }
  ```
- **Response**: `{ quote: CheckoutPricingQuote | null, error: string | null, promoError: string | null }`
- `quote` contains `subtotal`, `discount`, `shippingOptions[]` (`rateId`, `name`, `description`, `amount`, `isFree`, `freeThresholdMinor`, `estimate`), selected `shipping`/`shippingName`, `taxRateBp`, `taxInclusive`, `taxableAmount`, `taxAmount` and `total`. `promoError` is set (and discount treated as 0) when the code is rejected; `error` is set when delivery is unavailable for the location or selected rate. Amounts are minor units (fils).

### `getCheckoutStatus` (POST)

Returns the payment status of an order by Stripe Checkout session ID and reconciles with Stripe if the webhook has not arrived yet.

- **Input**: `{ sessionId: string (8-200) }`
- **Response**: `{ reference: string, status: OrderStatus, currency: string, subtotal: number, discount: number, total: number, paid: boolean } | null`
- `total` includes shipping and (when exclusive) VAT; `paid` is true for `paid | fulfilled | partially_refunded | refunded | disputed`. `null` when no order matches the session.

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
- Emails: `markOrderPaid` queues the order confirmation inside the same transaction (deduped by `order-confirmed:<orderId>`). The webhook and checkout reconciliation make a best-effort `processEmailOutbox` pass after commit; failures never roll back payment processing.

### `POST /api/admin/media`

Uploads a catalogue image to local storage (`public/uploads/catalogue`, mirrored to `.output/public/uploads/catalogue` when present) and records it in `media_assets`.

- **Auth**: signed-in user with `catalogue.write`; raw route handlers check same-origin (`Origin` vs `Host`/`X-Forwarded-Host` or `Sec-Fetch-Site: same-origin`).
- **Request**: `multipart/form-data` with `file` (PNG, JPEG, WebP or GIF, verified by magic bytes, max 5 MB) and optional `altText` field.
- **Responses**:
  - `201 { asset: MediaAsset }`
  - `400` — validation/upload error message
  - `401` / `403` — sign-in or permission failure
  - `413` — request or file exceeds size limit

### `GET /uploads/catalogue/<filename>`

Serves uploaded catalogue media from `public/uploads/catalogue` (or `CATALOGUE_MEDIA_DIR`) with an immutable cache header. Only simple filename characters and PNG/JPEG/WebP/GIF extensions are accepted; missing or invalid paths return `404`.

### `POST /api/admin/catalogue/import`

Validates or applies a catalogue import from CSV, TSV or XLSX.

- **Auth**: signed-in user with `catalogue.write`; same-origin check as above.
- **Request**: `multipart/form-data`:
  - `file` — `.csv`, `.tsv`, `.txt` or `.xlsx` (max 8 MB, max 50,000 data rows; legacy `.xls` rejected)
  - `mode` — `validate` (dry-run, no writes) or `apply`
  - `createMissingCategories` — `"true"` to create unknown categories (optional)
- **Behaviour**: CSV/TSV support RFC-style quoting and `,` / `;` / tab delimiters; XLSX reads the first worksheet from stored/deflated ZIP entries and preserves original spreadsheet row numbers. Required headers `sku`, `name`, `category`, `price`; optional `stock`, `status`, `slug`, `description`, `image`, `options`, `specs`, `currency` (aliases accepted). Apply re-validates in one transaction; any row error rolls back all changes. Rows upsert by SKU; stock changes post through the inventory ledger (`catalogue_import`) with reserved-stock guards and idempotency keys.
- **Responses**:
  - `200 { result: CatalogueImportResult }` — validate or successful apply (`importId`, counts, `categoriesToCreate`, `errors`, `preview`)
  - `400` — file format/parse error
  - `401` / `403` — sign-in or permission failure
  - `413` — request exceeds size limit
  - `422 { error, result }` — apply rejected because validation errors exist; nothing was written
  - `500` — unexpected failure (logged server-side)

## 3. Order status values

`pending | paid | failed | expired | cancelled | fulfilled | refunded | partially_refunded | disputed`

## 4. Phase 2 server functions

All admin functions require a staff session and the listed RBAC permission; they throw user-safe errors otherwise.

### Auth (`src/lib/auth.ts`)

| Function               | Input                               | Result                                                                                                                  |
| ---------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `registerAccount`      | `{ name, email, password, phone? }` | `SessionUser` (sets `aldoha_session` cookie); queues a 24-hour email verification link |
| `loginAccount`         | `{ email, password }`               | `SessionUser`; generic error on bad credentials or suspended account                                                    |
| `logoutAccount`        | —                                   | deletes session row and cookie                                                                                          |
| `getCurrentUser`       | —                                   | `SessionUser \| null` (includes `emailVerified`, `emailVerifiedAt`)                                                     |

### Account (`src/lib/account.ts`)

| Function                          | Permission | Purpose                                                                   |
| --------------------------------- | ---------- | ------------------------------------------------------------------------- |
| `getAccount`                      | signed in  | Profile, orders (with `fulfillmentStatus`, `shipments`, customer-visible `events`), addresses, saved cards, returns, refunds |
| `saveProfile`                     | signed in  | Update name/phone                                                         |
| `updatePassword`                  | signed in  | Verify current password, enforce policy, rehash                           |
| `createAddress` / `removeAddress` | signed in  | Address book                                                              |
| `submitReturnRequest`             | signed in  | Create return for owned paid/fulfilled order with quantity validation     |
| `startPaymentMethodSetup`         | signed in  | Create Stripe SetupIntent Checkout session (requires Stripe)              |
| `removePaymentMethod`             | signed in  | Detach from Stripe and delete local record                                |
| `getCustomerDocument`             | signed in  | Load an owned tax invoice or credit note by UUID for printing             |

### Checkout (`src/lib/commerce.ts`)

- Checkout additionally exposes `getCheckoutQuote` (see above), `getPaymentAvailability` (GET) returning `{ shopifyReady, stripeReady }`, and `getCheckoutStatus`.
- `startCheckout` input accepts `promoCode?: string` (max 40), `shippingRateId?: string` and `customer.emirate?`. Response is always `{ mode: "stripe", url, orderId, reference }`.
- `getCheckoutStatus` response adds `discount`, `total`; `paid` is true for `paid | fulfilled | partially_refunded | refunded | disputed`.

### Tax documents and pages

- `/admin/invoices` lists invoices and credit notes (`getAdminInvoices`, `orders.read`).
- `/admin/documents/$documentId` renders a printable tax invoice or credit note (`getAdminDocument`, `orders.read`).
- `/documents/$documentId` renders the signed-in customer's own document (`getCustomerDocument`).
- Invoices are issued automatically inside `markOrderPaid`; credit notes are issued automatically when a refund succeeds (`createRefund` / `syncRefundFromProvider`). Both are idempotent and numbered `INV-YYYY-000001` / `CN-YYYY-000001`.

### Admin (`src/lib/admin.ts`)

| Function                                                             | Permission                                        | Purpose                                                                      |
| -------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------- |
| `getAdminDashboard`                                                  | `orders.read`                                     | KPIs, integration status, recent orders                                      |
| `getAdminOrders` / `setAdminOrderStatus`                             | `orders.read` / `orders.write`                    | List/filter orders; manual transitions (fulfil paid, reopen fulfilled, cancel pending; sends cancellation request to Stripe for pending sessions) |
| `getAdminInventory` / `setInventoryAdjustment`                       | `inventory.read` / `inventory.write`              | Search catalogue stock, view inventory ledger, record authoritative stock adjustments |
| `getAdminPayments` / `reconcileAdminPayment`                         | `payments.read` / `payments.write`                | Payment ledger; reconcile pending order with Stripe                          |
| `getAdminReturns` / `updateAdminReturn`                              | `orders.read` / `orders.write`                    | Return approvals, receipts, notes                                            |
| `createAdminRefund`                                                  | `payments.write`                                  | Full/partial refund (optional return link)                                   |
| `getAdminPromotions` / `saveAdminPromotion` / `removeAdminPromotion` | `offers.read` / `offers.write`                    | Promotion rules CRUD                                                         |
| `getAdminUsersList` / `setAdminUserRole` / `setAdminUserStatus`      | `users.read` / `users.write`                      | Roles and suspension (cannot change own role/status)                         |
| `getAdminReports`                                                    | `reports.read`                                    | Net revenue (excl. VAT), VAT collected, discounts, refunds, daily series, top products, status mix |
| `getAdminSettingsInfo` / `getAdminAudit` / `getAdminFraudFlags`      | `settings.read` / `settings.read` / `orders.read` | Env readiness, audit trail, fraud screening log                              |
| `getAdminShippingConfig` / `saveAdminTaxSettings`                    | `settings.read` / `settings.write`                | Shipping zones & rates; VAT and seller/TRN settings                          |
| `saveAdminShippingZone` / `deleteAdminShippingZone`                  | `settings.write`                                  | Create/update/delete delivery zones (countries, emirates, priority, active)  |
| `saveAdminShippingRate` / `deleteAdminShippingRate`                  | `settings.write`                                  | Create/update/delete rates (flat/per-item, free threshold, delivery days)    |
| `getAdminInvoices` / `getAdminDocument`                              | `orders.read`                                     | List tax invoices & credit notes; render one document                         |
| `getAdminProducts`                                                   | `catalogue.read`                                  | Paginated/searchable/filterable product list with categories and Shopify status |
| `saveAdminProduct` / `deleteAdminProduct`                            | `catalogue.write`                                 | Create/update product (initial stock via ledger; SKU immutable) / delete with order & reservation guards |
| `getAdminCategories`                                                 | `catalogue.read`                                  | Category list with product counts                                            |
| `saveAdminCategory` / `deleteAdminCategory`                          | `catalogue.write`                                 | Create/update category (slug immutable) / delete when empty                   |
| `getAdminMedia` / `saveAdminMedia` / `deleteAdminMedia`              | `catalogue.read` / `catalogue.write` / `catalogue.write` | Media library list; edit alt text; delete unused files                       |

## 5. Phase 4 endpoints — fulfillment, notifications and account auth (implemented 2026-12-22)

### Fulfillment statuses

- Shipment statuses: `pending | shipped | delivered | cancelled`.
- Order fulfillment summary (`buildFulfillmentSummary`): per-line `ordered`, `allocated`, `shipped`, `pending`, `remaining`; overall `unfulfilled | partially_fulfilled | fulfilled`. Cancelled shipments are ignored.
- Order status automation: when every ordered unit is shipped the order moves `paid → fulfilled` and sets `fulfilled_by_shipments = 1`; cancelling a shipment on such an auto-fulfilled order moves it back to `paid` with an "Order reopened" timeline event. Manually fulfilled orders are not auto-reopened. Cancelling a paid order also requires `payments.write`.

### Fulfillment admin (`src/lib/admin.ts`, `/admin/shipments`, `/admin/packing-slips/$orderId`)

| Function                                               | Permission                     | Purpose                                                                                                                               |
| ------------------------------------------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `getAdminFulfillmentWorkspace`                         | `fulfillment.read`             | Queue of paid orders not fully shipped (`order`, `fulfillment`, `shipments`) and recent shipments                                     |
| `createAdminShipment`                                  | `fulfillment.write`            | Create a partial/full shipment (`orderId`, `items[{lineIndex, quantity}]`, `carrier`, optional `service`, `trackingNumber`, `trackingUrl`, `notes`, `status: pending \| shipped`, default shipped) |
| `markAdminShipmentShipped`                             | `fulfillment.write`            | Dispatch a pending shipment; optionally updates carrier/service/tracking/notes                                                       |
| `markAdminShipmentDelivered`                           | `fulfillment.write`            | Mark a shipped shipment delivered (idempotent; queues delivery email once)                                                            |
| `cancelAdminShipment`                                  | `fulfillment.write`            | Cancel a pending/shipped shipment with a reason; delivered shipments cannot be cancelled                                              |
| `cancelAdminOrder`                                     | `fulfillment.write` (+ `payments.write` for paid orders) | Cancel an order: unpaid orders close directly; paid orders refund the remaining balance through Stripe, cancel open shipments, restock unreturned items idempotently and queue cancellation/refund emails |
| `getAdminOrderDetail`                                  | `fulfillment.read`             | Order, timeline events (metadata stripped), shipments, fulfillment summary, returns, refunds, documents                               |
| `getAdminPackingSlip`                                  | `fulfillment.read`             | Printable packing slip data: order, fulfillment summary, non-cancelled shipments, seller settings, `generatedAt`                      |

Shipment creation validates whole-number quantities, rejects duplicate lines, unknown lines, zero quantities, over-allocation beyond remaining quantity and non-http(s) tracking URLs. Timeline events recorded: `shipment_created`, `shipment_shipped`, `shipment_delivered`, `shipment_cancelled`, `order_fulfilled`, `status_paid` (reopened), `order_cancelled`, `refund_issued`, `refund_pending`, `dispute_updated`, return events and `status_*`.

### Email admin (`src/lib/admin.ts`, `/admin/emails`)

| Function                | Permission    | Purpose                                                                                      |
| ----------------------- | ------------- | -------------------------------------------------------------------------------------------- |
| `getAdminEmails`        | `emails.read` | Outbox rows (optional `status` filter), queue stats and Resend config status                 |
| `resendAdminEmail`      | `emails.write`| Reset one outbox row to queued (`attempts = 0`) and process due email immediately             |
| `retryAdminEmailQueue`  | `emails.write`| Re-queue all `failed` rows and process the queue                                              |
| `processAdminEmailQueue`| `emails.write`| Deliver currently due queued rows through Resend                                              |

Outbox behaviour: rows are written in the same transaction as the business event with unique `dedupe_key` (`order-confirmed:<orderId>`, `shipment-shipped:<shipmentId>`, `shipment-delivered:<shipmentId>`, `order-cancelled:<orderId>`, `refund-issued:<refundId>`, `return-update:<returnId>:<status>`, `password-reset:<tokenId>`, `email-verification:<tokenId>`). Delivery uses Resend (`POST https://api.resend.com/emails`) when `RESEND_API_KEY` and `EMAIL_FROM` are set; otherwise rows remain `queued`. Failures retry with backoff 1, 5, 30, 120, 360 minutes up to 5 attempts then become `failed`; stale `sending` rows older than 10 minutes are recovered. Customer-visible account timeline events exclude internal metadata.

### Account auth recovery (`src/lib/auth.ts`, routes `/forgot-password`, `/reset-password`, `/verify-email`)

| Function                  | Input                      | Result / behaviour                                                                                   |
| ------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------- |
| `requestPasswordReset`    | `{ email }`                | Always returns the same generic message; for active accounts queues a 60-minute single-use reset email (max 3 per 15 minutes per account) and invalidates earlier unused tokens |
| `resetPassword`           | `{ token, newPassword }`   | Validates password policy (min 8, letter + digit), rejects expired/used/unknown tokens, updates the password hash, marks tokens used and revokes all sessions |
| `verifyEmail`             | `{ token }`                | Marks the account verified; tokens are 24-hour single use and must match the account email           |
| `resendVerificationEmail` | — (signed in)              | Sends a fresh verification link unless already verified; max 3 per 15 minutes per account            |
| `getEmailAvailability`    | —                          | `{ configured: boolean }` so `/forgot-password` can warn when Resend env vars are missing            |

All recovery tokens are random 32-byte values stored only as SHA-256 hashes; actions write audit rows (`user.email_verified`, `user.password_reset_requested`, `user.password_reset`, `user.email_verification_requested`). Auth actions make a best-effort outbox pass after commit.

## 6. Later phases (planned)

| Area   | Function / Route                                              | Purpose                               |
| ------ | ------------------------------------------------------------- | ------------------------------------- |
| Focus6 | Bridge `GET /api/stock?since=`, `POST /api/stock/adjustments` | Bidirectional sync with outbox/retry  |
