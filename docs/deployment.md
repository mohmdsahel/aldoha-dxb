# Deployment & Operations — Al Doha DXB

Last updated: 2026-12-16

## 1. Requirements

- Node.js 24.x (uses built-in `node:sqlite`)
- npm 11+
- A reverse proxy with TLS in front (Caddy or nginx) — required for `Secure` cookies and HSTS
- Stripe account (test mode first) with a webhook endpoint

## 2. Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `APP_ORIGIN` | Production: yes | Public HTTPS origin, e.g. `https://aldoha.ae`. Used for Stripe redirect URLs. |
| `STRIPE_SECRET_KEY` | For payments | `sk_live_...` / `sk_test_...` |
| `STRIPE_WEBHOOK_SECRET` | For payments | `whsec_...` from the Stripe webhook endpoint |
| `PAYMENTS_DEMO` | No | `true` enables demo payments **only when Stripe is not configured**. Never use in production. |
| `ORDERS_DB_PATH` | No | SQLite file path, default `data/orders.sqlite` |
| `ADMIN_EMAIL` | First deploy | Bootstrap admin email; created on startup with the password below if not already present |
| `ADMIN_PASSWORD` | First deploy | Bootstrap admin password (min 8 chars, letter + digit). Rotate from `/account` after first login and remove from `.env`. |
| `FOCUS6_API_URL` | For live stock | Base URL of the Focus6 bridge |
| `FOCUS6_API_KEY` | For live stock | Bridge API key |
| `FOCUS6_STOCK_PATH` | No | Default `/api/stock` |
| `FOCUS6_AUTH_HEADER` / `FOCUS6_AUTH_SCHEME` | No | Default `Authorization` / `Bearer` |
| `FOCUS6_CACHE_TTL_MS` | No | Default `60000` |
| `FOCUS6_TIMEOUT_MS` | No | Default `5000`, max `30000` |

Copy `.env.example` to `.env` and fill in. Never commit `.env`.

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

## 4. Stripe setup

1. Stripe Dashboard → Developers → Webhooks → Add endpoint:
   `https://<your-domain>/api/webhooks/stripe`
2. Subscribe to: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `refund.created`, `refund.updated`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`.
3. Copy the signing secret to `STRIPE_WEBHOOK_SECRET`.
4. Enable desired payment methods (cards, Apple Pay, Google Pay, etc.) in Stripe Dashboard → Payment methods. Saved payment methods require Stripe Customer portal/SetupIntent capability (enabled by default on live accounts).
5. Test with `stripe listen --forward-to localhost:3000/api/webhooks/stripe` and test cards.

## 4a. First admin account

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env` before the first start. On boot the app creates the admin user if it does not exist. Sign in at `/login` (staff are redirected to `/admin`), rotate the password from `/account` → Profile, then remove `ADMIN_PASSWORD` from `.env`. Further staff (support, warehouse, manager) are promoted from `/admin/users` by an admin.

## 5. Backups and restore

The database uses WAL mode; always back up with SQLite's online backup so writes are consistent:

```bash
sqlite3 data/orders.sqlite ".backup 'backups/orders-$(date +%F).sqlite'"
gzip backups/orders-$(date +%F).sqlite
age -r <public-key> -o backups/orders-$(date +%F).sqlite.gz.age backups/orders-$(date +%F).sqlite.gz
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
- **Orders lookup**: `npm run orders` lists recent orders from the database (operator console).
- **Webhook troubleshooting**: Stripe Dashboard → Webhooks → endpoint shows delivery attempts and responses; reprocess failed events from there (idempotent handling prevents double credit).
- **Common issues**:
  - `503` from webhook endpoint → `STRIPE_WEBHOOK_SECRET` not set.
  - `400` signature verification failed → wrong secret or clock drift > 5 minutes.
  - Checkout says payment not configured → neither Stripe keys nor `PAYMENTS_DEMO=true`.
  - Product prices differ from Focus6 → check `FOCUS6_*` variables and bridge logs; cache TTL default 60s.
- **Rotating secrets**: update `.env`, restart service; rotate Stripe webhook secret from dashboard and update simultaneously.
- **Updates**: `npm ci && npm run typecheck && npm test && npm run build`, restart service, verify `/` and a test checkout; database migrations run automatically on startup.

## 7. Security checklist for go-live

- [ ] `ADMIN_EMAIL`/`ADMIN_PASSWORD` removed after the first admin was created and password rotated
- [ ] Staff roles assigned from `/admin/users`; only required staff have `admin`
- [ ] `PAYMENTS_DEMO` unset/false; live Stripe keys configured; webhook secret set
- [ ] `APP_ORIGIN` set to HTTPS domain
- [ ] TLS + HSTS via reverse proxy; disk encryption enabled
- [ ] Backups scheduled, encrypted, off-site, restore tested
- [ ] `data/` directory not web-accessible and excluded from git
- [ ] Server OS and Node patched; firewall allows only 80/443 (and SSH restricted)
- [ ] Focus6 bridge not exposed publicly (private network/VPN only)
