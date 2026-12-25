# Deployment & Operations — Al Doha DXB

Last updated: 2026-12-22

## 1. Requirements

- Node.js 24.x (uses built-in `node:sqlite`)
- npm 11+
- SQLite database file on a persistent disk (`data/`, chosen for the demo/single low-volume instance; run one app instance)
- A reverse proxy with TLS in front (Caddy or nginx) — required for `Secure` cookies and HSTS
- Stripe account (test mode first) with a webhook endpoint

## 2. Environment variables

| Variable                                    | Required        | Description                                                                                                                                   |
| ------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_ORIGIN`                                | Production: yes | Public HTTPS origin, e.g. `https://aldoha.ae`. Used for Stripe redirect URLs and links in transactional emails (password reset, verification, invoices). |
| `RESEND_API_KEY`                            | For email       | Resend API key (`re_...`). With `EMAIL_FROM`, enables delivery from the email outbox. Leave unset to keep emails queued in the database.       |
| `EMAIL_FROM`                                | For email       | Verified sender, e.g. `Al Doha General Trading <orders@aldohageneral.ae>`. Must belong to a domain verified in Resend.                          |
| `EMAIL_REPLY_TO`                            | No              | Optional Reply-To address for customer replies.                                                                                               |
| `SHOPIFY_STORE_DOMAIN`                      | For Shopify     | Store's `*.myshopify.com` domain. With the token below, enables Shopify catalogue + hosted checkout; see `docs/shopify.md`.                    |
| `SHOPIFY_STOREFRONT_API_TOKEN`              | For Shopify     | Public Storefront API access token (server-side only; never an Admin API token).                                                               |
| `SHOPIFY_API_VERSION`                       | No              | Storefront API version, default `2026-10`                                                                                                     |
| `SHOPIFY_CATALOG_TTL_MS`                    | No              | Catalogue cache lifetime, default `30000`                                                                                                     |
| `SHOPIFY_TIMEOUT_MS`                        | No              | Shopify request timeout, default `8000`, max `30000`                                                                                          |
| `STRIPE_SECRET_KEY`                         | Stripe fallback | `sk_live_...` / `sk_test_...` (only used when Shopify is not configured)                                                                      |
| `STRIPE_WEBHOOK_SECRET`                     | Stripe fallback | `whsec_...` from the Stripe webhook endpoint                                                                                                  |
| `ORDERS_DB_PATH`                            | No              | SQLite file path, default `data/orders.sqlite`                                                                                                |
| `CATALOGUE_MEDIA_DIR`                       | No              | Directory for uploaded catalogue media, default `public/uploads/catalogue` (production also mirrors to `.output/public/uploads/catalogue`)   |
| `ADMIN_EMAIL`                               | First deploy    | Bootstrap admin email; created on startup with the password below if not already present                                                      |
| `ADMIN_PASSWORD`                            | First deploy    | Bootstrap admin password (min 8 chars, letter + digit). Rotate from `/account` after first login and remove from `.env`.                      |
| `FOCUS6_API_URL`                            | For live stock  | Base URL of the Focus6 bridge                                                                                                                 |
| `FOCUS6_API_KEY`                            | For live stock  | Bridge API key                                                                                                                                |
| `FOCUS6_STOCK_PATH`                         | No              | Default `/api/stock`                                                                                                                          |
| `FOCUS6_AUTH_HEADER` / `FOCUS6_AUTH_SCHEME` | No              | Default `Authorization` / `Bearer`                                                                                                            |
| `FOCUS6_CACHE_TTL_MS`                       | No              | Default `60000`                                                                                                                               |
| `FOCUS6_TIMEOUT_MS`                         | No              | Default `5000`, max `30000`                                                                                                                   |

Copy `.env.example` to `.env` and fill in. Never commit `.env`.

## 3a. Vercel deployment caveat

**SQLite is the chosen database for this demo/single low-volume instance, which must run as a single long-lived Node process with persistent storage.** Vercel builds work via Nitro's `vercel` preset, which the Vite config selects automatically when the `VERCEL` environment variable is present (local builds still output `node-server` in `.output/`). Build output lands in `.vercel/output` (Functions + static assets), and `vercel.json` sets the framework preset to `tanstack-start`. `package.json` pins Node `24.x` because the app uses built-in `node:sqlite`.

**Vercel is not suitable for permanent production data with SQLite.** Serverless functions have an ephemeral, per-instance filesystem, so the app stores its database at `/tmp/aldoha.sqlite` (the project folder is read-only). Accounts, orders, sessions, returns and admin edits can disappear when the function goes cold or a request lands on another instance, and two instances do not share a database. Stripe webhooks and checkout redirects can also hit different instances.

- There is no demo mode or user-seeded data. On first boot the catalogue and inventory are seeded once from the supplied stock snapshot (8 categories, 14,420 products, 4,039 in stock); users, orders and payments are real and only exist when created, apart from the bootstrap admin. On Vercel the `/tmp` database is still discarded when the instance recycles.
- Checkout requires real Stripe keys (`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) and the webhook endpoint configured against the deployed domain.
- Use Vercel only for UI previews or static review. For the chosen SQLite setup (demo/single low-volume instance), use the Node/VPS or Docker deployment below as a single instance with a persistent `data/` volume and scheduled SQLite backups. Move to a managed database only if you later need multi-instance or serverless hosting.

## 3. Build and run (VPS / bare Node)

```bash
npm ci
npm run typecheck
npm test
npm run build
# Nitro node-server output is in .output/
node .output/server/index.mjs
```

Set `PORT` / `HOST` via environment (Nitro node-server defaults to port 3000).

### Database migrations and seeding

Database startup runs automatically on boot, including after each deploy:

- `openDb()` applies pending Drizzle SQL migrations from `drizzle/` once and records them in `_migrations`. Applied migrations: `0001_stock_reservations` (reservation table and `reserved_delta`/`available_after` ledger columns, backfilled `available_after` from `balance_after`), `0002_catalogue_media` (`media_assets` metadata table), `0003_shipping_tax_invoices` (`shipping_zones`, `shipping_rates`, `invoices`, `credit_notes`, `document_sequences` and order shipping/VAT snapshot columns), and `0004_fulfillment_notifications_auth` (`users.email_verified_at` backfilled for existing accounts, `orders.fulfilled_by_shipments`, `shipments`, `shipment_items`, `order_events`, `email_outbox`, `password_reset_tokens`, `email_verification_tokens`, plus an `order_events` backfill for existing orders).
- Back up the SQLite database before deploying a new migration (for example `data/backups/orders-pre-shipping-tax-<timestamp>.sqlite` or `data/backups/orders-pre-fulfillment-<timestamp>.sqlite`), then restart and confirm the migration row, intact row counts and `PRAGMA integrity_check;`.
- On a fresh database, the catalogue seed inserts 8 categories, 14,420 products and 14,420 `inventory_levels` rows (`main` warehouse). Seeding only runs when `app_meta.catalogue_seed_version` is missing, so restarts never overwrite manual edits. Shipping defaults are seeded once (3 zones, 4 rates) when `shipping_zones` is empty and guarded by `app_meta.shipping_seed_version`; edits in `/admin/shipping` are preserved on restart.
- Existing `inventory_logs` data is copied into `inventory_ledger` with `reference_type='legacy'` and the old table is dropped.
- To change dedicated schema, edit `src/db/schema.ts`, run `npm run db:generate`, commit the generated `drizzle/*.sql` and `drizzle/meta/` files, then deploy/restart.

Manual stock updates are done in `/admin/inventory` (search by SKU/name/category, record +/- adjustment with reason, see ledger, balances and reservations). Product and category metadata, media uploads and validated CSV/TSV/XLSX imports are managed in `/admin/catalogue` (Products, Categories, Media, Import tabs); stock changes from imports still post through the inventory ledger and cannot cut into reserved units. Focus6 access can be connected later through a bridge backed by these tables.

Shipping zones/rates, UAE VAT (rate, enabled, VAT-inclusive or exclusive pricing) and the seller details printed on tax documents (legal name, 15-digit TRN, address, email, phone) are configured in `/admin/shipping` (requires `settings.read` / `settings.write`). No extra environment variables are needed. A blank TRN triggers a warning in the admin and documents print `TRN: Not configured`, so add the real TRN before issuing VAT invoices. Issued tax invoices and credit notes are viewable/printable at `/admin/invoices` and from `/account` for customers; keep database backups for the UAE VAT retention period.

Uploaded images are stored on disk under `public/uploads/catalogue` (override with `CATALOGUE_MEDIA_DIR`) and served at `/uploads/catalogue/...`; when `.output/public` exists, writes are mirrored to `.output/public/uploads/catalogue`. Include the uploads directory in persistent storage and backups alongside the SQLite database. The `media_assets` table only stores metadata and usage is derived from `products.image` and `categories.image`.

Checkout stock reservations hold inventory for 40 minutes (Stripe Checkout session expiry is 35 minutes). Expired holds are released automatically on the next catalogue/inventory read or checkout attempt; no background worker is required. Manual adjustments reject negative stock and any reduction below the currently reserved quantity.

### systemd unit (example)

```ini
[Unit]
Description=Al Doha DXB
After=network.target

[Service]
WorkingDirectory=/opt/aldoha
EnvironmentFile=/opt/aldoha/.env
ExecStart=/usr/bin/node /opt/aldoha/.output/server/index.mjs
Restart=always
User=aldoha

[Install]
WantedBy=multi-user.target
```

### Docker (example)

```dockerfile
FROM node:24-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
```

Mount a persistent volume for `data/` and a backup directory. Focus6 bridge should be reachable from the container via your private network/VPN.

### Reverse proxy

Caddy is simplest — automatic TLS and HTTP→HTTPS redirect:

```
aldoha.ae {
  reverse_proxy 127.0.0.1:3000
}
```

## 4. Shopify setup (preferred commerce backend)

1. In Shopify Admin, create a Headless storefront or custom app with Storefront API access (`unauthenticated_read_product_listings`), install it, and copy the public Storefront API access token.
2. Set `SHOPIFY_STORE_DOMAIN` (the `*.myshopify.com` domain) and `SHOPIFY_STOREFRONT_API_TOKEN` in the server environment; `SHOPIFY_API_VERSION` defaults to `2026-10`.
3. Publish products to the sales channel behind that token, set variant SKUs and meaningful `productType` values, and keep option names stable.
4. Restart the service. `/products` should show the Shopify catalogue, checkout should redirect to Shopify's hosted checkout, and `/admin/settings` should show Shopify as connected.
5. Configure shipping, taxes, payment providers, discounts and notification emails in Shopify Admin. See `docs/shopify.md` for full details and current limitations (customer accounts, Focus6 bridge, cart clearing and webhooks are not migrated yet).

## 4b. Stripe setup (legacy fallback when Shopify is not configured)

1. Stripe Dashboard → Developers → Webhooks → Add endpoint:
   `https://<your-domain>/api/webhooks/stripe`
2. Subscribe to: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `refund.created`, `refund.updated`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`.
3. Copy the signing secret to `STRIPE_WEBHOOK_SECRET`.
4. Enable desired payment methods (cards, Apple Pay, Google Pay, etc.) in Stripe Dashboard → Payment methods. Saved payment methods require Stripe Customer portal/SetupIntent capability (enabled by default on live accounts).
5. Test with `stripe listen --forward-to localhost:3000/api/webhooks/stripe` and test cards.

## 4a. First admin account

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env` before the first start. On boot the app creates the admin user if it does not exist. Sign in at `/login` (staff are redirected to `/admin`), rotate the password from `/account` → Profile, then remove `ADMIN_PASSWORD` from `.env`. Further staff (support, warehouse, manager) are promoted from `/admin/users` by an admin.

## 4c. Transactional email (Resend) and domain authentication

All transactional email goes through a durable outbox (`email_outbox`): order confirmation, shipment shipped/delivered, order cancelled, refund issued, return status updates, password reset and email verification are written inside the same database transaction as the business change. After each action the app makes a best-effort pass to deliver due rows through Resend; no background worker is required. If `RESEND_API_KEY` or `EMAIL_FROM` is missing, or Resend fails, rows stay `queued` and are retried with backoff (1, 5, 30, 120, 360 minutes, 5 attempts) before being marked `failed`. Rows stuck in `sending` for over 10 minutes are recovered automatically.

1. Create a Resend account and add the sending domain (for example `aldohageneral.ae`) under **Domains → Add Domain**.
2. Publish the DNS records Resend shows for the domain. Resend sends from a subdomain, so the typical record set is:
   - **DKIM**: the `resend._domainkey` record (TXT or CNAME, exactly as shown by Resend) — signs every message so Gmail, Outlook and Yahoo accept it.
   - **SPF**: the `send` subdomain TXT/MX records Resend provides (`v=spf1 include:amazonses.com ~all`) — authorizes Resend to send on behalf of that subdomain. Keep only one SPF record per host; if you already use another sender for the same host, merge mechanisms rather than adding a second record.
   - **DMARC**: a TXT record on `_dmarc.<your-domain>` such as `v=DMARC1; p=none; rua=mailto:dmarc@aldohageneral.ae`. Start with `p=none` while monitoring reports, then tighten to `p=quarantine` or `p=reject` once SPF and DKIM pass consistently.
3. Wait until Resend shows the domain as **Verified** (DNS can take up to 48 hours; usually minutes).
4. Create an API key with sending permission and copy it to `RESEND_API_KEY`; set `EMAIL_FROM` to an address on the verified domain and optionally `EMAIL_REPLY_TO`. Set `APP_ORIGIN` to the public HTTPS origin so reset/verification links point at the live site. Restart the service.
5. Open `/admin/emails` (permission `emails.read` for viewing, `emails.write` for actions) to see queue stats, filter by status, inspect errors, resend an individual template or retry all failed rows. `/admin/settings` and the dashboard also show email readiness and queue counts.
6. Test with a real sign-up (`/register` → verification email), `/forgot-password`, a test checkout and a shipment email. Check Resend's **Emails → Logs** for delivery status.

Auth token behaviour: verification tokens are valid for 24 hours and password reset tokens for 60 minutes; both are stored as SHA-256 hashes, are single use, and requesting a new link invalidates earlier ones. Reset requests are limited to 3 per 15 minutes per account and return the same generic response for unknown emails; completing a reset revokes all sessions for the account.

## 5. Backups and restore

The database uses WAL mode; always back up with SQLite's online backup so writes are consistent:

```bash
sqlite3 data/orders.sqlite ".backup 'backups/orders-$(date +%F).sqlite'"
gzip backups/orders-$(date +%F).sqlite
age -r <public-key> -o backups/orders-$(date +%F).sqlite.gz.age backups/orders-$(date +%F).sqlite.gz
```

If the `sqlite3` CLI is not installed, use Node 24's built-in driver with `VACUUM INTO` (with the server running and WAL active):

```bash
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('data/orders.sqlite');db.exec('PRAGMA busy_timeout=5000');db.prepare('VACUUM INTO ?').run('backups/orders-'+new Date().toISOString().slice(0,10)+'.sqlite');db.close();"
```

Schedule nightly via cron/systemd timer, upload encrypted copies off-site (S3/B2/rsync), keep 30 daily + 12 monthly. Restore drill quarterly:

```bash
systemctl stop aldoha
age -d -i key.txt backups/orders-YYYY-MM-DD.sqlite.gz.age | gunzip > data/orders.sqlite
rm -f data/orders.sqlite-wal data/orders.sqlite-shm
systemctl start aldoha
sqlite3 data/orders.sqlite "PRAGMA integrity_check;"
```

Enable full-disk encryption on the server (LUKS/BitLocker) and on backup storage.

## 6. Monitoring and operations

- **Logs**: app writes structured errors to stderr (systemd journald or Docker logs). Focus6 failures log `Focus6 stock fetch failed; using built-in catalogue`; webhook failures return 500 so Stripe retries automatically.
- **Health check**: `GET /` returns 200 with security headers; use it for uptime monitoring.
- **Orders lookup**: `npm run orders` lists recent orders from the database (operator console). Staff fulfil orders without DB access from `/admin/shipments` (partial/full shipments, tracking, pending dispatch, mark delivered, cancel shipment, cancel order with refund and restock) and print packing slips from `/admin/packing-slips/$orderId` or the link on `/admin/orders`.
- **Email queue**: `/admin/emails` shows queued/sending/sent/failed counts and lets staff resend a message, retry failed rows or process the queue. Emails stay queued when Resend is unconfigured; configure `RESEND_API_KEY` + `EMAIL_FROM` and restart. A Resend 4xx error (for example sender domain not verified) is shown in the row's last error.
- **Webhook troubleshooting**: Stripe Dashboard → Webhooks → endpoint shows delivery attempts and responses; reprocess failed events from there (idempotent handling prevents double credit).
- **Common issues**:
  - `503` from webhook endpoint → `STRIPE_WEBHOOK_SECRET` not set.
  - `400` signature verification failed → wrong secret or clock drift > 5 minutes.
  - Checkout says checkout isn't configured → neither Shopify (`SHOPIFY_STORE_DOMAIN` + `SHOPIFY_STOREFRONT_API_TOKEN`) nor Stripe is configured; set one path and restart.
  - Products page shows "catalogue temporarily unavailable" → Shopify credentials/domain are wrong, the token lacks Storefront API access, or the API version is not supported; check server logs and `/admin/settings`. In SQLite mode, check `ORDERS_DB_PATH` exists/writable and startup migration logs.
  - Inventory adjustment fails with "cannot go below zero" → manual adjustments reject negative on-hand stock; correct the counted quantity with a positive adjustment first.
  - Emails stay queued or fail → check `RESEND_API_KEY`/`EMAIL_FROM` in the environment, confirm the sending domain is verified in Resend (SPF/DKIM/DMARC DNS), and inspect `/admin/emails` for the provider error.
  - Password reset or verification links open the wrong host → set `APP_ORIGIN` to the public HTTPS origin and restart.
  - Product prices differ from Focus6 → check `FOCUS6_*` variables and bridge logs; cache TTL default 60s.
- **Rotating secrets**: update `.env`, restart service; rotate Stripe webhook secret from dashboard and update simultaneously.
- **Updates**: `npm ci && npm run typecheck && npm test && npm run build`, restart service, verify `/` and a test checkout; database migrations run automatically on startup.

## 7. Security checklist for go-live

- [ ] `ADMIN_EMAIL`/`ADMIN_PASSWORD` removed after the first admin was created and password rotated
- [ ] Staff roles assigned from `/admin/users`; only required staff have `admin`
- [ ] Live Stripe keys configured and webhook secret set; test a real test-mode payment end to end
- [ ] Resend domain verified with SPF, DKIM and DMARC DNS records; `RESEND_API_KEY` and `EMAIL_FROM` set on the verified domain; test emails delivered from `/admin/emails`
- [ ] `APP_ORIGIN` set to HTTPS domain
- [ ] TLS + HSTS via reverse proxy; disk encryption enabled
- [ ] Backups scheduled, encrypted, off-site, restore tested
- [ ] `data/` directory not web-accessible and excluded from git
- [ ] Server OS and Node patched; firewall allows only 80/443 (and SSH restricted)
- [ ] Focus6 bridge not exposed publicly (private network/VPN only)
