import { AsyncLocalStorage } from "node:async_hooks";
import { Pool, type PoolClient } from "pg";
import { stockCategories } from "./catalog-meta";
import { shopProducts } from "./shop-data";
import { stockProductRows } from "./stock-catalogue";

export const nowIso = () => new Date().toISOString();

export type SqlResult = {
  rows: Array<Record<string, unknown>>;
  rowCount: number;
};

export type SqlExecutor = {
  query(sql: string, params?: unknown[]): Promise<SqlResult>;
};

export type DbStatement = {
  get<T = Record<string, unknown>>(...params: unknown[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(...params: unknown[]): Promise<T[]>;
  run(...params: unknown[]): Promise<{ changes: number }>;
};

export type Db = {
  prepare(sql: string): DbStatement;
};

const placeholders = new Map<string, string>();

/**
 * The application's SQL is written with `?` placeholders (inherited from the
 * SQLite build). Translate them to Postgres `$n` placeholders while skipping
 * single-quoted literals, double-quoted identifiers and comments.
 */
const toPgSql = (sql: string): string => {
  const cached = placeholders.get(sql);
  if (cached) return cached;
  let out = "";
  let index = 0;
  let param = 0;
  const length = sql.length;
  while (index < length) {
    const char = sql[index]!;
    if (char === "'" || char === '"') {
      const quote = char;
      out += char;
      index += 1;
      while (index < length) {
        const current = sql[index]!;
        out += current;
        index += 1;
        if (current === quote) {
          if (sql[index] === quote) {
            out += quote;
            index += 1;
          } else {
            break;
          }
        }
      }
      continue;
    }
    if (char === "-" && sql[index + 1] === "-") {
      const end = sql.indexOf("\n", index);
      const stop = end === -1 ? length : end;
      out += sql.slice(index, stop);
      index = stop;
      continue;
    }
    if (char === "?") {
      param += 1;
      out += `$${param}`;
      index += 1;
      continue;
    }
    out += char;
    index += 1;
  }
  if (placeholders.size < 4000) placeholders.set(sql, out);
  return out;
};

const SHIPPING_SEED_VERSION = "1";
const CATALOGUE_SEED_VERSION = "1";
const INIT_LOCK_ID = 782341;

const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS users (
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
    last_login_at TEXT,
    email_verified_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS users_role_idx ON users (role)`,
  `CREATE TABLE IF NOT EXISTS categories (
    slug TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    blurb TEXT NOT NULL DEFAULT '',
    image TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    sku TEXT NOT NULL UNIQUE,
    slug TEXT NOT NULL,
    name TEXT NOT NULL,
    category_slug TEXT NOT NULL REFERENCES categories(slug),
    description TEXT NOT NULL DEFAULT '',
    price_minor INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'AED',
    image TEXT NOT NULL DEFAULT '',
    options TEXT NOT NULL DEFAULT '[]',
    specs TEXT NOT NULL DEFAULT '[]',
    rating DOUBLE PRECISION NOT NULL DEFAULT 0,
    reviews INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS products_category_idx ON products (category_slug)`,
  `CREATE INDEX IF NOT EXISTS products_status_idx ON products (status)`,
  `CREATE INDEX IF NOT EXISTS products_name_idx ON products (name)`,
  `CREATE TABLE IF NOT EXISTS inventory_levels (
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    warehouse TEXT NOT NULL DEFAULT 'main',
    sku TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 0,
    reserved INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (product_id, warehouse)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS inventory_levels_sku_warehouse_idx ON inventory_levels (sku, warehouse)`,
  `CREATE INDEX IF NOT EXISTS inventory_levels_sku_idx ON inventory_levels (sku)`,
  `CREATE TABLE IF NOT EXISTS inventory_ledger (
    id TEXT PRIMARY KEY,
    seq BIGSERIAL,
    product_id TEXT NOT NULL,
    sku TEXT NOT NULL,
    warehouse TEXT NOT NULL DEFAULT 'main',
    delta INTEGER NOT NULL,
    reserved_delta INTEGER NOT NULL DEFAULT 0,
    balance_after INTEGER NOT NULL,
    available_after INTEGER NOT NULL DEFAULT 0,
    reason TEXT NOT NULL,
    reference_type TEXT,
    reference_id TEXT,
    order_id TEXT,
    actor TEXT,
    idempotency_key TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS inventory_ledger_idempotency_key_unique ON inventory_ledger (idempotency_key)`,
  `CREATE INDEX IF NOT EXISTS inventory_ledger_product_idx ON inventory_ledger (product_id)`,
  `CREATE INDEX IF NOT EXISTS inventory_ledger_sku_idx ON inventory_ledger (sku)`,
  `CREATE INDEX IF NOT EXISTS inventory_ledger_created_at_idx ON inventory_ledger (created_at)`,
  `CREATE INDEX IF NOT EXISTS inventory_ledger_order_idx ON inventory_ledger (order_id)`,
  `CREATE TABLE IF NOT EXISTS inventory_reservations (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    sku TEXT NOT NULL,
    warehouse TEXT NOT NULL DEFAULT 'main',
    quantity INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS inventory_reservations_order_product_idx ON inventory_reservations (order_id, product_id, warehouse)`,
  `CREATE INDEX IF NOT EXISTS inventory_reservations_order_idx ON inventory_reservations (order_id)`,
  `CREATE INDEX IF NOT EXISTS inventory_reservations_status_expires_idx ON inventory_reservations (status, expires_at)`,
  `CREATE INDEX IF NOT EXISTS inventory_reservations_product_idx ON inventory_reservations (product_id, warehouse)`,
  `CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    reference TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT '',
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
    lines TEXT NOT NULL,
    fulfilled_by_shipments INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS orders_payment_ref_idx ON orders (payment_ref)`,
  `CREATE INDEX IF NOT EXISTS orders_created_at_idx ON orders (created_at)`,
  `CREATE INDEX IF NOT EXISTS orders_status_idx ON orders (status)`,
  `CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES orders(id),
    provider TEXT NOT NULL,
    provider_ref TEXT NOT NULL UNIQUE,
    amount INTEGER NOT NULL,
    currency TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS payments_order_idx ON payments (order_id)`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    entity TEXT NOT NULL,
    entity_id TEXT,
    details TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS audit_logs_entity_idx ON audit_logs (entity, entity_id)`,
  `CREATE TABLE IF NOT EXISTS webhook_events (
    provider TEXT NOT NULL,
    event_id TEXT NOT NULL,
    type TEXT NOT NULL,
    processed_at TEXT NOT NULL,
    PRIMARY KEY (provider, event_id)
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    ip TEXT,
    user_agent TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id)`,
  `CREATE TABLE IF NOT EXISTS addresses (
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
  )`,
  `CREATE INDEX IF NOT EXISTS addresses_user_idx ON addresses (user_id)`,
  `CREATE TABLE IF NOT EXISTS promotions (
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
  )`,
  `CREATE TABLE IF NOT EXISTS promotion_redemptions (
    id TEXT PRIMARY KEY,
    promotion_id TEXT NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
    order_id TEXT,
    customer_email TEXT,
    discount INTEGER NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS promotion_redemptions_promo_idx ON promotion_redemptions (promotion_id)`,
  `CREATE INDEX IF NOT EXISTS promotion_redemptions_email_idx ON promotion_redemptions (customer_email)`,
  `CREATE TABLE IF NOT EXISTS returns (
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
  )`,
  `CREATE INDEX IF NOT EXISTS returns_order_idx ON returns (order_id)`,
  `CREATE TABLE IF NOT EXISTS refunds (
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
  )`,
  `CREATE INDEX IF NOT EXISTS refunds_order_idx ON refunds (order_id)`,
  `CREATE TABLE IF NOT EXISTS disputes (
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
  )`,
  `CREATE TABLE IF NOT EXISTS payment_methods (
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
  )`,
  `CREATE INDEX IF NOT EXISTS payment_methods_user_idx ON payment_methods (user_id)`,
  `CREATE TABLE IF NOT EXISTS fraud_flags (
    id TEXT PRIMARY KEY,
    order_id TEXT,
    email TEXT,
    ip TEXT,
    score INTEGER NOT NULL,
    decision TEXT NOT NULL,
    reasons TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS media_assets (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL UNIQUE,
    original_name TEXT NOT NULL,
    url TEXT NOT NULL UNIQUE,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    alt_text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    created_by TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS media_assets_created_at_idx ON media_assets (created_at)`,
  `CREATE TABLE IF NOT EXISTS shipping_zones (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    countries TEXT NOT NULL DEFAULT '[]',
    emirates TEXT NOT NULL DEFAULT '[]',
    priority INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS shipping_rates (
    id TEXT PRIMARY KEY,
    zone_id TEXT NOT NULL REFERENCES shipping_zones(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    amount_minor INTEGER NOT NULL DEFAULT 0,
    per_item INTEGER NOT NULL DEFAULT 0,
    free_threshold_minor INTEGER,
    min_days INTEGER,
    max_days INTEGER,
    active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS shipping_rates_zone_idx ON shipping_rates (zone_id)`,
  `CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY,
    number TEXT NOT NULL UNIQUE,
    order_id TEXT NOT NULL UNIQUE,
    order_reference TEXT NOT NULL,
    issued_at TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'AED',
    seller TEXT NOT NULL,
    buyer TEXT NOT NULL,
    lines TEXT NOT NULL,
    subtotal INTEGER NOT NULL DEFAULT 0,
    discount INTEGER NOT NULL DEFAULT 0,
    shipping_name TEXT,
    shipping_amount INTEGER NOT NULL DEFAULT 0,
    tax_rate_bp INTEGER NOT NULL DEFAULT 0,
    tax_inclusive INTEGER NOT NULL DEFAULT 0,
    taxable_amount INTEGER NOT NULL DEFAULT 0,
    tax_amount INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    payment_reference TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS invoices_issued_idx ON invoices (issued_at)`,
  `CREATE TABLE IF NOT EXISTS credit_notes (
    id TEXT PRIMARY KEY,
    number TEXT NOT NULL UNIQUE,
    invoice_id TEXT NOT NULL REFERENCES invoices(id),
    invoice_number TEXT NOT NULL,
    order_id TEXT NOT NULL,
    order_reference TEXT NOT NULL,
    refund_id TEXT NOT NULL UNIQUE,
    issued_at TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'AED',
    seller TEXT NOT NULL,
    buyer TEXT NOT NULL,
    lines TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    tax_rate_bp INTEGER NOT NULL DEFAULT 0,
    taxable_amount INTEGER NOT NULL DEFAULT 0,
    tax_amount INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS credit_notes_order_idx ON credit_notes (order_id)`,
  `CREATE INDEX IF NOT EXISTS credit_notes_invoice_idx ON credit_notes (invoice_id)`,
  `CREATE INDEX IF NOT EXISTS credit_notes_issued_idx ON credit_notes (issued_at)`,
  `CREATE TABLE IF NOT EXISTS document_sequences (
    kind TEXT NOT NULL,
    year INTEGER NOT NULL,
    last_sequence INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (kind, year)
  )`,
  `CREATE TABLE IF NOT EXISTS shipments (
    id TEXT PRIMARY KEY,
    reference TEXT NOT NULL UNIQUE,
    order_id TEXT NOT NULL REFERENCES orders(id),
    carrier TEXT NOT NULL DEFAULT '',
    service TEXT NOT NULL DEFAULT '',
    tracking_number TEXT,
    tracking_url TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    notes TEXT NOT NULL DEFAULT '',
    cancel_reason TEXT NOT NULL DEFAULT '',
    shipped_at TEXT,
    delivered_at TEXT,
    cancelled_at TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    seq BIGSERIAL
  )`,
  `CREATE INDEX IF NOT EXISTS shipments_order_idx ON shipments (order_id)`,
  `CREATE INDEX IF NOT EXISTS shipments_status_idx ON shipments (status)`,
  `CREATE INDEX IF NOT EXISTS shipments_created_at_idx ON shipments (created_at)`,
  `CREATE TABLE IF NOT EXISTS shipment_items (
    id TEXT PRIMARY KEY,
    shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
    order_id TEXT NOT NULL REFERENCES orders(id),
    line_index INTEGER NOT NULL,
    line_key TEXT NOT NULL,
    product_id TEXT NOT NULL,
    sku TEXT NOT NULL,
    name TEXT NOT NULL,
    options TEXT NOT NULL DEFAULT '{}',
    quantity INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    seq BIGSERIAL
  )`,
  `CREATE INDEX IF NOT EXISTS shipment_items_shipment_idx ON shipment_items (shipment_id)`,
  `CREATE INDEX IF NOT EXISTS shipment_items_order_idx ON shipment_items (order_id)`,
  `CREATE INDEX IF NOT EXISTS shipment_items_line_idx ON shipment_items (order_id, line_key)`,
  `CREATE TABLE IF NOT EXISTS order_events (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES orders(id),
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    metadata TEXT NOT NULL DEFAULT '{}',
    visible_to_customer INTEGER NOT NULL DEFAULT 1,
    actor TEXT,
    created_at TEXT NOT NULL,
    seq BIGSERIAL
  )`,
  `CREATE INDEX IF NOT EXISTS order_events_order_idx ON order_events (order_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS email_outbox (
    id TEXT PRIMARY KEY,
    template TEXT NOT NULL,
    to_email TEXT NOT NULL,
    to_name TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL,
    html TEXT NOT NULL,
    text TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    provider TEXT NOT NULL DEFAULT 'resend',
    provider_message_id TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 5,
    last_error TEXT,
    next_attempt_at TEXT NOT NULL,
    dedupe_key TEXT UNIQUE,
    order_id TEXT,
    user_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    sent_at TEXT,
    seq BIGSERIAL
  )`,
  `CREATE INDEX IF NOT EXISTS email_outbox_status_idx ON email_outbox (status, next_attempt_at)`,
  `CREATE INDEX IF NOT EXISTS email_outbox_order_idx ON email_outbox (order_id)`,
  `CREATE INDEX IF NOT EXISTS email_outbox_created_at_idx ON email_outbox (created_at)`,
  `CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    requested_ip TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS password_reset_tokens_user_idx ON password_reset_tokens (user_id)`,
  `CREATE TABLE IF NOT EXISTS email_verification_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS email_verification_tokens_user_idx ON email_verification_tokens (user_id)`,
];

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

const buildMultiRowInsert = (rows: unknown[][]): string => {
  const width = rows[0]!.length;
  const groups: string[] = [];
  let counter = 1;
  for (let row = 0; row < rows.length; row += 1) {
    const values: string[] = [];
    for (let column = 0; column < width; column += 1) values.push(`$${counter++}`);
    groups.push(`(${values.join(", ")})`);
  }
  return groups.join(", ");
};

const chunk = <T>(items: T[], size: number): T[][] => {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
};

const ensureCatalogueSeeded = async (tx: SqlExecutor): Promise<void> => {
  const marker = await tx.query("SELECT value FROM app_meta WHERE key = 'catalogue_seed_version'");
  if (marker.rows[0]?.["value"] === CATALOGUE_SEED_VERSION) return;

  const now = nowIso();
  const categoryByTitle = new Map<string, string>();
  for (let index = 0; index < stockCategories.length; index += 1) {
    const category = stockCategories[index]!;
    categoryByTitle.set(category.title, category.slug);
    await tx.query(
      `INSERT INTO categories (slug, title, blurb, image, sort_order, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (slug) DO UPDATE SET
         title = EXCLUDED.title,
         blurb = EXCLUDED.blurb,
         image = EXCLUDED.image,
         sort_order = EXCLUDED.sort_order,
         updated_at = EXCLUDED.updated_at`,
      [category.slug, category.title, category.blurb, category.image, index, now, now],
    );
  }

  const stockBySku = new Map(stockProductRows.map(([, sku, stock]) => [sku, stock]));
  const fallbackCategory = stockCategories[0]!.slug;
  const productRows = shopProducts.map((product) => {
    const categorySlug = categoryByTitle.get(product.category) ?? fallbackCategory;
    return [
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
      "active",
      now,
      now,
    ];
  });
  for (const batch of chunk(productRows, 400)) {
    await tx.query(
      `INSERT INTO products
        (id, sku, slug, name, category_slug, description, price_minor, currency, image, options, specs, rating, reviews, status, created_at, updated_at)
       VALUES ${buildMultiRowInsert(batch)}
       ON CONFLICT (sku) DO NOTHING`,
      batch.flat(),
    );
  }

  const levelRows = shopProducts.map((product) => {
    const stock = stockBySku.get(product.sku) ?? (product.inStock ? 1 : 0);
    return [product.id, "main", product.sku, stock, 0, now];
  });
  for (const batch of chunk(levelRows, 1000)) {
    await tx.query(
      `INSERT INTO inventory_levels (product_id, warehouse, sku, quantity, reserved, updated_at)
       VALUES ${buildMultiRowInsert(batch)}
       ON CONFLICT (product_id, warehouse) DO NOTHING`,
      batch.flat(),
    );
  }

  await tx.query(
    `INSERT INTO app_meta (key, value, updated_at)
     VALUES ('catalogue_seed_version', $1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
    [CATALOGUE_SEED_VERSION, now],
  );
};

const ensureShippingSeeded = async (tx: SqlExecutor): Promise<void> => {
  const marker = await tx.query("SELECT value FROM app_meta WHERE key = 'shipping_seed_version'");
  if (marker.rows[0]?.["value"] === SHIPPING_SEED_VERSION) return;

  const now = nowIso();
  const existing = await tx.query("SELECT COUNT(*) AS n FROM shipping_zones");
  if (Number(existing.rows[0]?.["n"] ?? 0) === 0) {
    for (const zone of DEFAULT_SHIPPING_ZONES) {
      await tx.query(
        `INSERT INTO shipping_zones (id, name, countries, emirates, priority, active, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 1, $6, $7)`,
        [
          zone.id,
          zone.name,
          JSON.stringify(zone.countries),
          JSON.stringify(zone.emirates),
          zone.priority,
          now,
          now,
        ],
      );
    }
    for (const rate of DEFAULT_SHIPPING_RATES) {
      await tx.query(
        `INSERT INTO shipping_rates
          (id, zone_id, name, description, amount_minor, per_item, free_threshold_minor, min_days, max_days, active, sort_order, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8, 1, $9, $10, $11)`,
        [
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
        ],
      );
    }
  }
  await tx.query(
    `INSERT INTO app_meta (key, value, updated_at)
     VALUES ('shipping_seed_version', $1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
    [SHIPPING_SEED_VERSION, now],
  );
};

type PoolGlobal = typeof globalThis & { __aldohaPool?: Pool | undefined };

let testExecutor: SqlExecutor | null = null;
let readyPromise: Promise<void> | null = null;
const txStorage = new AsyncLocalStorage<SqlExecutor>();

const isServerlessRuntime = (): boolean =>
  Boolean(
    process.env["NETLIFY"] ||
      process.env["AWS_LAMBDA_FUNCTION_NAME"] ||
      process.env["LAMBDA_TASK_ROOT"] ||
      process.env["VERCEL"],
  );

const createPool = (): Pool => {
  const connectionString = process.env["DATABASE_URL"]?.trim();
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not set. Add your Supabase Postgres connection string (use the transaction pooler URI on port 6543) to the environment.",
    );
  }
  let ssl: boolean | { rejectUnauthorized: boolean } | undefined;
  try {
    const url = new URL(connectionString);
    const sslMode = url.searchParams.get("sslmode");
    if (sslMode === "disable") ssl = false;
    else if (
      sslMode ||
      url.hostname.endsWith(".supabase.co") ||
      url.hostname.endsWith(".supabase.com") ||
      url.hostname.endsWith(".pooler.supabase.com")
    ) {
      ssl = { rejectUnauthorized: false };
    }
  } catch {
    // Let pg parse the connection string itself.
  }
  return new Pool({
    connectionString,
    ssl,
    max: isServerlessRuntime() ? 1 : 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 15_000,
    allowExitOnIdle: true,
  });
};

const getPool = (): Pool => {
  const globalPool = globalThis as PoolGlobal;
  if (!globalPool.__aldohaPool) globalPool.__aldohaPool = createPool();
  return globalPool.__aldohaPool;
};

const poolExecutor = (): SqlExecutor => {
  const pool = getPool();
  return {
    async query(sql, params) {
      const result = await pool.query(sql, params as unknown[] | undefined);
      return {
        rows: result.rows as Array<Record<string, unknown>>,
        rowCount: Number(result.rowCount ?? 0),
      };
    },
  };
};

const clientExecutor = (client: PoolClient): SqlExecutor => ({
  async query(sql, params) {
    const result = await client.query(sql, params as unknown[] | undefined);
    return {
      rows: result.rows as Array<Record<string, unknown>>,
      rowCount: Number(result.rowCount ?? 0),
    };
  },
});

const currentExecutor = (): SqlExecutor =>
  txStorage.getStore() ?? testExecutor ?? poolExecutor();

const runExecutorTransaction = async <T>(
  executor: SqlExecutor,
  fn: () => T | Promise<T>,
): Promise<T> => {
  await executor.query("BEGIN");
  try {
    const result = await txStorage.run(executor, fn);
    await executor.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await executor.query("ROLLBACK");
    } catch {
      // Keep the original error.
    }
    throw error;
  }
};

/** For tests: route database access to an embedded Postgres executor (PGlite). */
export const setDatabaseExecutor = (executor: SqlExecutor | null): void => {
  testExecutor = executor;
  readyPromise = null;
};

const initialize = async (): Promise<void> => {
  const executor = testExecutor ?? poolExecutor();
  await runExecutorTransaction(executor, async () => {
    await executor.query("SELECT pg_advisory_xact_lock($1)", [INIT_LOCK_ID]);
    for (const statement of SCHEMA_STATEMENTS) {
      await executor.query(statement);
    }
    await ensureCatalogueSeeded(executor);
    await ensureShippingSeeded(executor);
  });
};

/** Runs once per process: creates tables and seeds the catalogue/shipping defaults. */
export const initializeDatabase = (): Promise<void> => {
  if (!readyPromise) {
    readyPromise = initialize().catch((error) => {
      readyPromise = null;
      throw error;
    });
  }
  return readyPromise;
};

const makeDb = (): Db => ({
  prepare(sql) {
    const pgSql = toPgSql(sql);
    return {
      async get<T = Record<string, unknown>>(...params: unknown[]) {
        await initializeDatabase();
        const result = await currentExecutor().query(pgSql, params);
        return result.rows[0] as T | undefined;
      },
      async all<T = Record<string, unknown>>(...params: unknown[]) {
        await initializeDatabase();
        const result = await currentExecutor().query(pgSql, params);
        return result.rows as T[];
      },
      async run(...params: unknown[]) {
        await initializeDatabase();
        const result = await currentExecutor().query(pgSql, params);
        return { changes: result.rowCount };
      },
    };
  },
});

const sharedDb = makeDb();

export const getDb = (): Db => sharedDb;
export const openDb = getDb;

/**
 * Runs `fn` inside a database transaction. Queries made through `getDb()` (or
 * an earlier `getDb()` reference) inside `fn` automatically use the
 * transaction's connection. Nested calls join the outer transaction.
 * Accepts an optional leading database argument for backwards compatibility.
 */
export const transaction = async <T>(
  first: Db | (() => T | Promise<T>),
  second?: () => T | Promise<T>,
): Promise<T> => {
  const fn = typeof first === "function" ? first : second;
  if (!fn) throw new Error("transaction() requires a callback.");
  await initializeDatabase();
  if (txStorage.getStore()) return await fn();
  if (testExecutor) return runExecutorTransaction(testExecutor, fn);
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await txStorage.run(clientExecutor(client), fn);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Keep the original error.
    }
    throw error;
  } finally {
    client.release();
  }
};

/** For tests and graceful shutdown: closes connections and forgets schema readiness. */
export const closeDatabase = async (): Promise<void> => {
  const globalPool = globalThis as PoolGlobal;
  const pool = globalPool.__aldohaPool;
  globalPool.__aldohaPool = undefined;
  testExecutor = null;
  readyPromise = null;
  if (pool) await pool.end().catch(() => undefined);
};
