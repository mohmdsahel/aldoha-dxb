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

### Container deployment (Docker Compose) — recommended

The repository ships a production setup: `Dockerfile`, `docker-compose.yml` and
`Caddyfile`. The image is a two-stage build; the runtime image holds only Nitro's
`.output` bundle (no `node_modules`), Caddy terminates TLS automatically, and
`data/` and `backups/` are bind-mounted so the database and its backups live
outside the container. This must run somewhere with a **persistent disk** — see
the note below on why Vercel cannot host it.

1. Create the persisted directories (they are gitignored):

   ```bash
   mkdir -p data backups
   ```

2. Copy `.env.example` to `.env` and set at least `DOMAIN`, `ACME_EMAIL`,
   `APP_ORIGIN`, the `STRIPE_*` values and `AGE_RECIPIENT`.

3. Start and follow the logs:

   ```bash
   docker compose up -d --build
   docker compose logs -f app
   ```

4. Verify `https://<DOMAIN>/` returns 200 and that `http://` redirects to it.

The `app` container runs as root because `data/` is a host bind mount; to run it
non-root, `chown 1000:1000 data backups` and add `user: "1000:1000"` to the `app`
service. Update with `git pull && docker compose up -d --build`; migrations run
on start. The Focus6 bridge must be reachable from the container over your
private network/VPN (see docs/architecture.md).

### Why not Vercel

The application keeps accounts and orders in a local SQLite file
(`ORDERS_DB_PATH`, default `./data/orders.sqlite`) via `node:sqlite`. Vercel's
serverless filesystem is read-only and `/tmp` is not shared or persistent, so
DB-backed actions (register, sign-in, orders, admin) cannot be stored reliably
there. Hosting is therefore a VPS or container host with a persistent disk.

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

The database uses WAL mode; always back up with SQLite's online backup so writes are consistent.

`scripts/backup.sh` performs the whole step — online snapshot, `age` encryption,
retention prune — and refuses to run if `AGE_RECIPIENT` is unset. Schedule it
nightly (it reads `ORDERS_DB_PATH`, `BACKUP_DIR`, `RETENTION_DAYS`):

```cron
15 2 * * *  cd /srv/aldoha-dxb && ./scripts/backup.sh >> backups/backup.log 2>&1
```

The equivalent manual commands are:

```bash
sqlite3 data/orders.sqlite ".backup 'backups/orders-$(date +%F).sqlite'"
age -r <public-key> -o backups/orders-$(date +%F).sqlite.age backups/orders-$(date +%F).sqlite
```

Upload encrypted copies off-site (S3/B2/rsync), keep 30 daily + 12 monthly. Restore drill quarterly:

```bash
systemctl stop aldoha            # or: docker compose stop app
age -d -i key.txt backups/orders-YYYY-MM-DD.sqlite.age > data/orders.sqlite
rm -f data/orders.sqlite-wal data/orders.sqlite-shm
systemctl start aldoha           # or: docker compose start app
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
- [ ] `NODE_ENV=production` on the server (demo payments are refused there regardless of `PAYMENTS_DEMO`)
- [ ] `APP_ORIGIN` set to HTTPS domain
- [ ] TLS + HSTS via reverse proxy; disk encryption enabled
- [ ] Backups scheduled, encrypted, off-site, restore tested
- [ ] `data/` directory not web-accessible and excluded from git
- [ ] Server OS and Node patched; firewall allows only 80/443 (and SSH restricted)
- [ ] Focus6 bridge not exposed publicly (private network/VPN only)
