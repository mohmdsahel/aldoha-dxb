import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    reference TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    status TEXT NOT NULL,
    payment_mode TEXT NOT NULL,
    payment_ref TEXT,
    payment_intent TEXT,
    currency TEXT NOT NULL,
    subtotal INTEGER NOT NULL,
    discount INTEGER NOT NULL DEFAULT 0,
    promo_code TEXT,
    promo_name TEXT,
    user_id TEXT,
    ip TEXT,
    customer TEXT NOT NULL,
    lines TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS orders_payment_ref_idx ON orders (payment_ref);
  CREATE INDEX IF NOT EXISTS orders_created_at_idx ON orders (created_at);
  CREATE INDEX IF NOT EXISTS orders_status_idx ON orders (status);

  CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES orders(id),
    provider TEXT NOT NULL,
    provider_ref TEXT NOT NULL UNIQUE,
    amount INTEGER NOT NULL,
    currency TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS payments_order_idx ON payments (order_id);

  CREATE TABLE IF NOT EXISTS inventory_logs (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    sku TEXT NOT NULL,
    delta INTEGER NOT NULL,
    reason TEXT NOT NULL,
    order_id TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS inventory_logs_product_idx ON inventory_logs (product_id);

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    entity TEXT NOT NULL,
    entity_id TEXT,
    details TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS audit_logs_entity_idx ON audit_logs (entity, entity_id);

  CREATE TABLE IF NOT EXISTS webhook_events (
    provider TEXT NOT NULL,
    event_id TEXT NOT NULL,
    type TEXT NOT NULL,
    processed_at TEXT NOT NULL,
    PRIMARY KEY (provider, event_id)
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'customer',
    status TEXT NOT NULL DEFAULT 'active',
    stripe_customer_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_login_at TEXT
  );
  CREATE INDEX IF NOT EXISTS users_role_idx ON users (role);

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    ip TEXT,
    user_agent TEXT
  );
  CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);

  CREATE TABLE IF NOT EXISTS addresses (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    label TEXT NOT NULL DEFAULT 'Home',
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL,
    city TEXT NOT NULL,
    country TEXT NOT NULL DEFAULT 'United Arab Emirates',
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS addresses_user_idx ON addresses (user_id);

  CREATE TABLE IF NOT EXISTS promotions (
    id TEXT PRIMARY KEY,
    code TEXT UNIQUE,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    value INTEGER NOT NULL DEFAULT 0,
    scope_products TEXT NOT NULL DEFAULT '[]',
    scope_categories TEXT NOT NULL DEFAULT '[]',
    rules TEXT NOT NULL DEFAULT '{}',
    min_subtotal INTEGER NOT NULL DEFAULT 0,
    max_discount INTEGER,
    starts_at TEXT,
    ends_at TEXT,
    usage_limit INTEGER,
    per_customer_limit INTEGER,
    stackable INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS promotion_redemptions (
    id TEXT PRIMARY KEY,
    promotion_id TEXT NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
    order_id TEXT,
    customer_email TEXT,
    discount INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS promotion_redemptions_promo_idx ON promotion_redemptions (promotion_id);
  CREATE INDEX IF NOT EXISTS promotion_redemptions_email_idx ON promotion_redemptions (customer_email);

  CREATE TABLE IF NOT EXISTS loyalty_ledger (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    order_id TEXT,
    delta INTEGER NOT NULL,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS loyalty_ledger_user_idx ON loyalty_ledger (user_id);

  CREATE TABLE IF NOT EXISTS returns (
    id TEXT PRIMARY KEY,
    reference TEXT NOT NULL UNIQUE,
    order_id TEXT NOT NULL REFERENCES orders(id),
    user_id TEXT,
    customer_email TEXT NOT NULL,
    items TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'requested',
    admin_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS returns_order_idx ON returns (order_id);

  CREATE TABLE IF NOT EXISTS refunds (
    id TEXT PRIMARY KEY,
    return_id TEXT REFERENCES returns(id),
    order_id TEXT NOT NULL REFERENCES orders(id),
    payment_id TEXT,
    amount INTEGER NOT NULL,
    currency TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    provider_ref TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS refunds_order_idx ON refunds (order_id);

  CREATE TABLE IF NOT EXISTS disputes (
    id TEXT PRIMARY KEY,
    order_id TEXT,
    payment_intent TEXT,
    provider_ref TEXT NOT NULL UNIQUE,
    amount INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'aed',
    status TEXT NOT NULL,
    reason TEXT,
    evidence_due_by TEXT,
    opened_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS payment_methods (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL DEFAULT 'stripe',
    provider_ref TEXT NOT NULL UNIQUE,
    brand TEXT,
    last4 TEXT,
    exp_month INTEGER,
    exp_year INTEGER,
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS payment_methods_user_idx ON payment_methods (user_id);

  CREATE TABLE IF NOT EXISTS fraud_flags (
    id TEXT PRIMARY KEY,
    order_id TEXT,
    email TEXT,
    ip TEXT,
    score INTEGER NOT NULL,
    decision TEXT NOT NULL,
    reasons TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`;

const ORDER_COLUMNS: Record<string, string> = {
  updated_at: "TEXT NOT NULL DEFAULT ''",
  payment_intent: "TEXT",
  discount: "INTEGER NOT NULL DEFAULT 0",
  promo_code: "TEXT",
  promo_name: "TEXT",
  user_id: "TEXT",
  ip: "TEXT",
};

type DbGlobal = typeof globalThis & { __aldohaDb?: DatabaseSync | undefined };

const migrate = (db: DatabaseSync) => {
  const columns = new Set(
    (db.prepare("PRAGMA table_info(orders)").all() as Array<{ name: string }>).map((c) => c.name),
  );
  for (const [name, definition] of Object.entries(ORDER_COLUMNS)) {
    if (!columns.has(name)) db.exec(`ALTER TABLE orders ADD COLUMN ${name} ${definition}`);
  }
  db.exec(
    "UPDATE orders SET updated_at = created_at WHERE updated_at IS NULL OR updated_at = '';",
  );
};

export const openDb = (): DatabaseSync => {
  const globalDb = globalThis as DbGlobal;
  if (globalDb.__aldohaDb) return globalDb.__aldohaDb;

  const file =
    process.env["ORDERS_DB_PATH"]?.trim() || resolve(process.cwd(), "data", "orders.sqlite");
  mkdirSync(dirname(file), { recursive: true });

  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  migrate(db);
  globalDb.__aldohaDb = db;
  return db;
};

export const getDb = openDb;

/** For tests: closes and forgets the cached connection. */
export const closeDatabase = () => {
  const globalDb = globalThis as DbGlobal;
  globalDb.__aldohaDb?.close();
  globalDb.__aldohaDb = undefined;
};

export const transaction = <T>(db: DatabaseSync, fn: () => T): T => {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
};

export const nowIso = () => new Date().toISOString();
