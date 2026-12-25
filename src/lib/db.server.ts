import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import phase1CatalogueInventorySql from "../../drizzle/0000_lazy_sentinels.sql?raw";
import stockReservationsSql from "../../drizzle/0001_stock_reservations.sql?raw";
import catalogueMediaSql from "../../drizzle/0002_catalogue_media.sql?raw";
import shippingTaxInvoicesSql from "../../drizzle/0003_shipping_tax_invoices.sql?raw";
import fulfillmentNotificationsAuthSql from "../../drizzle/0004_fulfillment_notifications_auth.sql?raw";
import { stockCategories } from "./catalog-meta";
import { shopProducts } from "./shop-data";
import { stockProductRows } from "./stock-catalogue";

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
    shipping_rate_id TEXT,
    shipping_name TEXT,
    shipping_amount INTEGER NOT NULL DEFAULT 0,
    tax_rate_bp INTEGER NOT NULL DEFAULT 0,
    tax_amount INTEGER NOT NULL DEFAULT 0,
    tax_inclusive INTEGER NOT NULL DEFAULT 0,
    taxable_amount INTEGER NOT NULL DEFAULT 0,
    promo_code TEXT,
    promo_name TEXT,
    applied_promotions TEXT NOT NULL DEFAULT '[]',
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
  shipping_rate_id: "TEXT",
  shipping_name: "TEXT",
  shipping_amount: "INTEGER NOT NULL DEFAULT 0",
  tax_rate_bp: "INTEGER NOT NULL DEFAULT 0",
  tax_amount: "INTEGER NOT NULL DEFAULT 0",
  tax_inclusive: "INTEGER NOT NULL DEFAULT 0",
  taxable_amount: "INTEGER NOT NULL DEFAULT 0",
  promo_code: "TEXT",
  promo_name: "TEXT",
  applied_promotions: "TEXT NOT NULL DEFAULT '[]'",
  user_id: "TEXT",
  ip: "TEXT",
};

type DbGlobal = typeof globalThis & { __aldohaDb?: DatabaseSync | undefined };

export const nowIso = () => new Date().toISOString();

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

const DATA_MIGRATIONS = [
  { id: "0000_lazy_sentinels", sql: phase1CatalogueInventorySql },
  { id: "0001_stock_reservations", sql: stockReservationsSql },
  { id: "0002_catalogue_media", sql: catalogueMediaSql },
  { id: "0003_shipping_tax_invoices", sql: shippingTaxInvoicesSql },
  { id: "0004_fulfillment_notifications_auth", sql: fulfillmentNotificationsAuthSql },
];
const CATALOGUE_SEED_VERSION = "1";
const SHIPPING_SEED_VERSION = "1";

const DEFAULT_SHIPPING_ZONES = [
  {
    id: "a0000000-0000-4000-8000-000000000001",
    name: "Dubai",
    countries: ["AE"],
    emirates: ["Dubai"],
    priority: 30,
  },
  {
    id: "a0000000-0000-4000-8000-000000000002",
    name: "Other UAE emirates",
    countries: ["AE"],
    emirates: [],
    priority: 20,
  },
  {
    id: "a0000000-0000-4000-8000-000000000003",
    name: "International",
    countries: ["*"],
    emirates: [],
    priority: 10,
  },
] as const;

const DEFAULT_SHIPPING_RATES = [
  {
    id: "b0000000-0000-4000-8000-000000000001",
    zoneId: "a0000000-0000-4000-8000-000000000001",
    name: "Standard delivery",
    description: "Same-city delivery across Dubai.",
    amountMinor: 2500,
    freeThresholdMinor: 25000,
    minDays: 1,
    maxDays: 2,
    sortOrder: 0,
  },
  {
    id: "b0000000-0000-4000-8000-000000000002",
    zoneId: "a0000000-0000-4000-8000-000000000001",
    name: "Express delivery",
    description: "Priority next-business-day delivery.",
    amountMinor: 4500,
    freeThresholdMinor: null,
    minDays: 1,
    maxDays: 1,
    sortOrder: 1,
  },
  {
    id: "b0000000-0000-4000-8000-000000000003",
    zoneId: "a0000000-0000-4000-8000-000000000002",
    name: "UAE delivery",
    description: "Delivery to all other emirates.",
    amountMinor: 3500,
    freeThresholdMinor: 35000,
    minDays: 2,
    maxDays: 4,
    sortOrder: 0,
  },
  {
    id: "b0000000-0000-4000-8000-000000000004",
    zoneId: "a0000000-0000-4000-8000-000000000003",
    name: "International delivery",
    description: "International delivery, duties unpaid.",
    amountMinor: 15000,
    freeThresholdMinor: 150000,
    minDays: 5,
    maxDays: 10,
    sortOrder: 0,
  },
] as const;

const migrate = (db: DatabaseSync) => {
  db.exec("DROP TABLE IF EXISTS loyalty_ledger;");
  const columns = new Set(
    (db.prepare("PRAGMA table_info(orders)").all() as Array<{ name: string }>).map((c) => c.name),
  );
  for (const [name, definition] of Object.entries(ORDER_COLUMNS)) {
    if (!columns.has(name)) db.exec(`ALTER TABLE orders ADD COLUMN ${name} ${definition}`);
  }
  if (columns.has("points_redeemed")) {
    db.exec("ALTER TABLE orders DROP COLUMN points_redeemed;");
  }
  db.exec(
    "UPDATE orders SET updated_at = created_at WHERE updated_at IS NULL OR updated_at = '';",
  );
};

const applyDataMigrations = (db: DatabaseSync) => {
  db.exec(
    "CREATE TABLE IF NOT EXISTS _migrations (id TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL);",
  );
  const applied = db.prepare("SELECT 1 AS found FROM _migrations WHERE id = ?");
  for (const migration of DATA_MIGRATIONS) {
    if (applied.get(migration.id)) continue;
    transaction(db, () => {
      db.exec(migration.sql);
      db.prepare("INSERT INTO _migrations (id, applied_at) VALUES (?, ?)").run(
        migration.id,
        nowIso(),
      );
    });
  }
};

const ensureCatalogueSeeded = (db: DatabaseSync) => {
  const marker = db
    .prepare("SELECT value FROM app_meta WHERE key = 'catalogue_seed_version'")
    .get() as { value: string } | undefined;
  if (marker?.value === CATALOGUE_SEED_VERSION) return;

  transaction(db, () => {
    const now = nowIso();
    const upsertCategory = db.prepare(
      `INSERT INTO categories (slug, title, blurb, image, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(slug) DO UPDATE SET
         title = excluded.title,
         blurb = excluded.blurb,
         image = excluded.image,
         sort_order = excluded.sort_order,
         updated_at = excluded.updated_at`,
    );
    const categoryByTitle = new Map<string, string>();
    stockCategories.forEach((category, index) => {
      categoryByTitle.set(category.title, category.slug);
      upsertCategory.run(
        category.slug,
        category.title,
        category.blurb,
        category.image,
        index,
        now,
        now,
      );
    });

    const insertProduct = db.prepare(
      `INSERT INTO products
        (id, sku, slug, name, category_slug, description, price_minor, currency, image, options, specs, rating, reviews, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
       ON CONFLICT(sku) DO NOTHING`,
    );
    const insertLevel = db.prepare(
      `INSERT INTO inventory_levels (product_id, warehouse, sku, quantity, reserved, updated_at)
       VALUES (?, 'main', ?, ?, 0, ?)
       ON CONFLICT(product_id, warehouse) DO NOTHING`,
    );
    const stockBySku = new Map(stockProductRows.map(([, sku, stock]) => [sku, stock]));
    const fallbackCategory = stockCategories[0]!.slug;

    for (const product of shopProducts) {
      const categorySlug = categoryByTitle.get(product.category) ?? fallbackCategory;
      insertProduct.run(
        product.id,
        product.sku,
        product.slug,
        product.name,
        categorySlug,
        product.description,
        Math.round(product.price * 100),
        product.currency,
        product.image,
        JSON.stringify(product.options),
        JSON.stringify(product.specs),
        product.rating,
        product.reviews,
        now,
        now,
      );
      const stock = stockBySku.get(product.sku) ?? (product.inStock ? 1 : 0);
      insertLevel.run(product.id, product.sku, stock, now);
    }

    db.prepare(
      `INSERT INTO app_meta (key, value, updated_at)
       VALUES ('catalogue_seed_version', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(CATALOGUE_SEED_VERSION, now);
  });
};

const ensureShippingSeeded = (db: DatabaseSync) => {
  const marker = db
    .prepare("SELECT value FROM app_meta WHERE key = 'shipping_seed_version'")
    .get() as { value: string } | undefined;
  if (marker?.value === SHIPPING_SEED_VERSION) return;

  transaction(db, () => {
    const now = nowIso();
    const existing = db
      .prepare("SELECT COUNT(*) AS n FROM shipping_zones")
      .get() as { n: number };
    if (Number(existing.n) === 0) {
      const insertZone = db.prepare(
        `INSERT INTO shipping_zones (id, name, countries, emirates, priority, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      );
      for (const zone of DEFAULT_SHIPPING_ZONES) {
        insertZone.run(
          zone.id,
          zone.name,
          JSON.stringify(zone.countries),
          JSON.stringify(zone.emirates),
          zone.priority,
          now,
          now,
        );
      }
      const insertRate = db.prepare(
        `INSERT INTO shipping_rates
          (id, zone_id, name, description, amount_minor, per_item, free_threshold_minor, min_days, max_days, active, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 1, ?, ?, ?)`,
      );
      for (const rate of DEFAULT_SHIPPING_RATES) {
        insertRate.run(
          rate.id,
          rate.zoneId,
          rate.name,
          rate.description,
          rate.amountMinor,
          rate.freeThresholdMinor,
          rate.minDays,
          rate.maxDays,
          rate.sortOrder,
          now,
          now,
        );
      }
    }
    db.prepare(
      `INSERT INTO app_meta (key, value, updated_at)
       VALUES ('shipping_seed_version', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(SHIPPING_SEED_VERSION, now);
  });
};

const migrateLegacyInventoryLogs = (db: DatabaseSync) => {
  const legacy = db
    .prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'inventory_logs'")
    .get() as { found: number } | undefined;
  if (!legacy) return;

  transaction(db, () => {
    const rows = db
      .prepare(
        "SELECT id, product_id, sku, delta, reason, order_id, created_at FROM inventory_logs ORDER BY created_at ASC, rowid ASC",
      )
      .all() as Array<{
      id: string;
      product_id: string;
      sku: string;
      delta: number;
      reason: string;
      order_id: string | null;
      created_at: string;
    }>;
    const insertLedger = db.prepare(
      `INSERT INTO inventory_ledger
        (id, product_id, sku, warehouse, delta, reserved_delta, balance_after, available_after, reason, reference_type, reference_id, order_id, actor, idempotency_key, created_at)
       VALUES (?, ?, ?, 'main', ?, 0, ?, ?, ?, 'legacy', NULL, ?, 'system', ?, ?)
       ON CONFLICT(id) DO NOTHING`,
    );
    const running = new Map<string, number>();
    for (const row of rows) {
      const balance = (running.get(row.product_id) ?? 0) + Number(row.delta);
      running.set(row.product_id, balance);
      insertLedger.run(
        row.id,
        row.product_id,
        row.sku,
        Number(row.delta),
        balance,
        balance,
        row.reason,
        row.order_id,
        `legacy:${row.id}`,
        row.created_at,
      );
    }
    db.exec("DROP TABLE inventory_logs;");
  });
};

export const openDb = (): DatabaseSync => {
  const globalDb = globalThis as DbGlobal;
  if (globalDb.__aldohaDb) return globalDb.__aldohaDb;

  const isVercel = Boolean(process.env["VERCEL"]);
  const file =
    process.env["ORDERS_DB_PATH"]?.trim() ||
    (isVercel ? "/tmp/aldoha.sqlite" : resolve(process.cwd(), "data", "orders.sqlite"));
  mkdirSync(dirname(file), { recursive: true });

  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  migrate(db);
  applyDataMigrations(db);
  ensureCatalogueSeeded(db);
  ensureShippingSeeded(db);
  migrateLegacyInventoryLogs(db);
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
