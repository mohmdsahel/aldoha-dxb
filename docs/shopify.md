# Shopify Headless Backend — Integration Notes

Last updated: 2026-12-19

## What this integration does

Shopify is the commerce backend; this TanStack Start app remains the storefront.

```
Browser ──► TanStack storefront ──► Shopify Storefront API (GraphQL)
              (catalogue, cart,        products / variants / prices / stock
               checkout start)         cartCreate -> hosted checkout URL
                                              │
                                              ▼
                                   Shopify hosted checkout
                                   (delivery, payment, order, email)
```

- **Catalogue**: `loadCatalogue()` (`src/lib/catalog.server.ts`) reads published
  products from the Shopify Storefront API when `SHOPIFY_STORE_DOMAIN` and
  `SHOPIFY_STOREFRONT_API_TOKEN` are set. Products, variants, options, prices,
  currency, images and availability come from Shopify; results are cached for
  `SHOPIFY_CATALOG_TTL_MS` (default 30s).
- **Surfaces using the live catalogue**: `/products`, `/`, `/favourites`, the
  header search palette, the homepage hero featured panel, and admin inventory.
- **Checkout**: `/checkout` calls `startShopifyCheckout` (`src/lib/commerce.ts`).
  The server resolves each cart line to a live Shopify variant by product handle
  plus selected options, rejects unknown/out-of-stock variants, merges duplicate
  lines, and calls `cartCreate`. The browser is redirected to Shopify's
  `checkoutUrl`, where delivery address, shipping, discounts and payment are
  handled by Shopify.
- **Pricing authority**: the browser never supplies prices. Shopify resolves
  prices, stock, discounts, taxes and shipping from variant IDs at checkout.
- **Images**: Shopify CDN images (`https://cdn.shopify.com`) are allowed in the
  app's Content-Security-Policy `img-src`.
- **Admin visibility**: `/admin` shows Shopify backend status; `/admin/settings`
  shows the connected store domain and API version (never the token).

## Environment variables

```dotenv
SHOPIFY_STORE_DOMAIN=your-store.myshopify.com
SHOPIFY_STOREFRONT_API_TOKEN=your-public-storefront-access-token
SHOPIFY_API_VERSION=2026-10
SHOPIFY_CATALOG_TTL_MS=30000
SHOPIFY_TIMEOUT_MS=8000
```

Set these in `.env` (local/VPS) or the host's environment variables. Never
commit `.env`. Use the **public Storefront API access token**, not an Admin API
token. Both variables must be present to enable Shopify mode; if either is
missing the app keeps the previous Focus6/built-in + Stripe path.

### Creating the Storefront token

1. In Shopify Admin: **Settings → Apps and sales channels → Develop apps →
   Create an app** (or add the **Headless** sales channel and create a
   storefront).
2. Under **API credentials**, enable the Storefront API and grant at least
   `unauthenticated_read_product_listings` (plus `unauthenticated_read_products`
   / inventory availability scopes if offered by your Shopify setup).
3. Install the app, copy the **Storefront API access token**, and paste it into
   `SHOPIFY_STOREFRONT_API_TOKEN`.
4. Copy the store's `*.myshopify.com` domain into `SHOPIFY_STORE_DOMAIN`.

## Shopify data requirements

- Products must be **published to the sales channel** used by the Storefront
  token (Online Store or Headless), otherwise they are not returned.
- `productType` is used as the storefront category label; set it to meaningful
  category names.
- Options (e.g. `Light colour`, `Pack`) become storefront selectors. Keep option
  names stable so saved carts and favourites keep matching.
- Variant SKUs are displayed and stored in order lines; set them on all variants.
- Product descriptions are converted to plain text on the server before display.

## Local catalogue admin in Shopify mode

The `/admin/catalogue` workspace (product/category CRUD, local media library and
validated CSV/TSV/XLSX import) reads and writes the local Postgres catalogue. It
does not push changes to Shopify, and `/products` continues to read the Shopify
Storefront API when Shopify is configured. The UI shows a notice in Shopify
mode; use Shopify Admin for live product management, or disable Shopify to run
the catalogue on Postgres (where storefront categories are loaded from the
`categories` table, including admin-edited title, blurb, image and sort order).

## Not implemented yet (next phases)

- **Focus6 bridge** (deferred until database/schema access is provided):
  Focus6 → on-prem middleware → Shopify Admin API for stock/prices, and Shopify
  order webhooks → Focus6 with idempotency, stale-update fencing, and separate
  refund vs restock handling. See `docs/architecture.md` for the contract.
- **Shopify customer accounts and order history**: `/account` login, orders,
  returns and saved cards still use the local Postgres auth/commerce tables. In
  Shopify mode, new orders live in Shopify Admin, not in local `/admin/orders`.
- **Local promotions**: the custom promotion engine is bypassed in Shopify
  mode; discounts are configured in Shopify and applied on Shopify checkout.
- **Cart clearing after Shopify checkout**: the local browser cart is left
  intact when redirecting to Shopify so an abandoned checkout does not lose the
  basket. Returning from Shopify does not yet auto-clear the cart; a webhook /
  return route can be added later.
- **Shopify webhooks**: no webhook receiver is registered yet; Shopify owns
  payment/refund processing and notifications.
- **Local shipping, VAT and tax documents**: the `/admin/shipping` zones/rates
  and VAT settings, checkout quote, automatic local invoices/credit notes and
  `/admin/invoices` apply only to the local Postgres/Stripe path. In Shopify mode
  delivery, taxes and totals are calculated by Shopify on its hosted checkout,
  and Shopify Admin owns tax documents; local invoices are not issued for
  Shopify orders.

## Failure behaviour

- If Shopify is configured and the Storefront API fails, the catalogue request
  fails with a clear temporary-unavailable message instead of silently showing
  built-in products that cannot be checked out through Shopify.
- A successful catalogue fetch is cached; if a later refresh fails while a
  cache exists, the last cached catalogue is served and the error is logged.
- Checkout variant errors (missing product/option, out of stock) are returned as
  user-facing messages; raw GraphQL/HTTP errors are logged server-side only.
