#!/usr/bin/env bash
#
# Encrypted nightly backup of the Al Doha DXB SQLite database.
#
# Run on the VPS host from the deployment directory, e.g. via cron:
#   15 2 * * *  cd /srv/aldoha-dxb && ./scripts/backup.sh >> backups/backup.log 2>&1
#
# Requires: sqlite3, age (https://age-encryption.org)
# Set AGE_RECIPIENT in .env to the public key backups are encrypted to.
set -euo pipefail

DB_PATH="${ORDERS_DB_PATH:-./data/orders.sqlite}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"

if [[ -z "${AGE_RECIPIENT:-}" ]]; then
  echo "AGE_RECIPIENT is not set; refusing to write an unencrypted backup." >&2
  exit 1
fi

if [[ ! -f "$DB_PATH" ]]; then
  echo "Database not found at $DB_PATH" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
out="$BACKUP_DIR/orders-$stamp.sqlite.age"
tmp="$(mktemp "${TMPDIR:-/tmp}/aldoha-backup.XXXXXX.sqlite")"
trap 'rm -f "$tmp"' EXIT

# Online, transaction-safe snapshot: safe to run while the app is serving.
sqlite3 "$DB_PATH" ".backup '$tmp'"

# Encrypt before the copy ever touches persistent storage.
age --encrypt --recipient "$AGE_RECIPIENT" --output "$out" "$tmp"

echo "Wrote $out"

# Prune backups older than the retention window.
find "$BACKUP_DIR" -name 'orders-*.sqlite.age' -type f -mtime "+$RETENTION_DAYS" -delete
