/**
 * Order storage.
 *
 * Orders are written to whichever database the host provides, chosen at
 * runtime — nothing else in the app needs to know which:
 *
 *   • Node / VPS / Docker ......... a SQLite file (data/orders.sqlite by default,
 *                                   override with the ORDERS_DB_PATH env var).
 *   • Cloudflare Workers .......... the D1 binding named "DB", when one exists.
 *
 * A SQLite *file* needs a persistent disk, which Cloudflare Workers do not have.
 * To store orders there, create a free D1 database, bind it as "DB" and the code
 * below picks it up automatically — see "Enabling D1" at the bottom of this file.
 */

export type OrderLine = {
  productId: string;
  sku: string;
  name: string;
  options: Record<string, string>;
  unitAmount: number; // minor unit (fils)
  quantity: number;
};

export type OrderCustomer = {
  name: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  country: string;
  notes: string;
};

export type OrderStatus = "pending" | "paid" | "failed";

export type Order = {
  id: string;
  reference: string;
  createdAt: string;
  status: OrderStatus;
  paymentMode: "stripe" | "demo";
  paymentRef: string | null;
  currency: string;
  subtotal: number; // minor unit (fils)
  customer: OrderCustomer;
  lines: OrderLine[];
};

export type NewOrder = Omit<Order, "id" | "reference" | "createdAt" | "status"> & {
  status?: OrderStatus;
};

type Row = Record<string, unknown>;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    reference TEXT NOT NULL,
    created_at TEXT NOT NULL,
    status TEXT NOT NULL,
    payment_mode TEXT NOT NULL,
    payment_ref TEXT,
    currency TEXT NOT NULL,
    subtotal INTEGER NOT NULL,
    customer TEXT NOT NULL,
    lines TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS orders_payment_ref_idx ON orders (payment_ref);
  CREATE INDEX IF NOT EXISTS orders_created_at_idx ON orders (created_at);
`;

/** The two methods this module needs; each backend implements them. */
type Driver = {
  run: (sql: string, params: unknown[]) => Promise<void>;
  get: (sql: string, params: unknown[]) => Promise<Row | undefined>;
};

// ─── Cloudflare D1 ───────────────────────────────────────────────────────────

type D1Statement = {
  bind: (...values: unknown[]) => D1Statement;
  run: () => Promise<unknown>;
  first: () => Promise<Row | null>;
};

type D1Database = {
  prepare: (sql: string) => D1Statement;
  exec: (sql: string) => Promise<unknown>;
};

const d1Driver = async (db: D1Database): Promise<Driver> => {
  await db.exec(SCHEMA);
  return {
    run: async (sql, params) => {
      await db
        .prepare(sql)
        .bind(...params)
        .run();
    },
    get: async (sql, params) =>
      (await db
        .prepare(sql)
        .bind(...params)
        .first()) ?? undefined,
  };
};

// ─── SQLite file (Node) ──────────────────────────────────────────────────────

const sqliteDriver = async (): Promise<Driver> => {
  const { DatabaseSync } = await import("node:sqlite");
  const file =
    process.env?.["ORDERS_DB_PATH"] ??
    (await import("node:path")).resolve(process.cwd(), "data", "orders.sqlite");
  const { mkdirSync } = await import("node:fs");
  mkdirSync((await import("node:path")).dirname(file), { recursive: true });

  const db = new DatabaseSync(file);
  db.exec(SCHEMA);

  return {
    run: async (sql, params) => {
      db.prepare(sql).run(...(params as never[]));
    },
    get: async (sql, params) => db.prepare(sql).get(...(params as never[])) as Row | undefined,
  };
};

// ─── Backend selection ───────────────────────────────────────────────────────

/**
 * Cloudflare exposes bindings through the `cloudflare:workers` module. The
 * import is dynamic so the Node build does not try to resolve it, and it fails
 * harmlessly off Cloudflare.
 */
const cloudflareEnv = async (): Promise<Record<string, unknown> | null> => {
  try {
    const specifier = "cloudflare:workers";
    const mod = (await import(/* @vite-ignore */ specifier)) as {
      env?: Record<string, unknown>;
    };
    return mod.env ?? null;
  } catch {
    return null;
  }
};

const connect = async (): Promise<Driver> => {
  const env = await cloudflareEnv();
  const binding = env?.["DB"];
  if (binding) return d1Driver(binding as D1Database);
  return sqliteDriver();
};

let connection: Promise<Driver> | undefined;
const getDriver = () => (connection ??= connect());

// ─── Operations ──────────────────────────────────────────────────────────────

// Human-readable, sortable reference: AD-20261215-4F7K
const buildReference = () => {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 4).toUpperCase();
  return `AD-${stamp}-${suffix}`;
};

const rowToOrder = (row: Row): Order => {
  const typed = row as unknown as {
    id: string;
    reference: string;
    created_at: string;
    status: string;
    payment_mode: string;
    payment_ref: string | null;
    currency: string;
    subtotal: number;
    customer: string;
    lines: string;
  };
  return {
    id: typed.id,
    reference: typed.reference,
    createdAt: typed.created_at,
    status: typed.status as OrderStatus,
    paymentMode: typed.payment_mode as Order["paymentMode"],
    paymentRef: typed.payment_ref,
    currency: typed.currency,
    subtotal: Number(typed.subtotal),
    customer: JSON.parse(typed.customer) as OrderCustomer,
    lines: JSON.parse(typed.lines) as OrderLine[],
  };
};

export const createOrder = async (input: NewOrder): Promise<Order> => {
  const order: Order = {
    ...input,
    id: crypto.randomUUID(),
    reference: buildReference(),
    createdAt: new Date().toISOString(),
    status: input.status ?? "pending",
  };

  const driver = await getDriver();
  await driver.run(
    `INSERT INTO orders
      (id, reference, created_at, status, payment_mode, payment_ref, currency, subtotal, customer, lines)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      order.id,
      order.reference,
      order.createdAt,
      order.status,
      order.paymentMode,
      order.paymentRef,
      order.currency,
      order.subtotal,
      JSON.stringify(order.customer),
      JSON.stringify(order.lines),
    ],
  );

  return order;
};

export const getOrder = async (id: string): Promise<Order | null> => {
  const driver = await getDriver();
  const row = await driver.get("SELECT * FROM orders WHERE id = ?", [id]);
  return row ? rowToOrder(row) : null;
};

export const getOrderByPaymentRef = async (paymentRef: string): Promise<Order | null> => {
  const driver = await getDriver();
  const row = await driver.get(
    "SELECT * FROM orders WHERE payment_ref = ? ORDER BY created_at DESC LIMIT 1",
    [paymentRef],
  );
  return row ? rowToOrder(row) : null;
};

export const setOrderStatus = async (id: string, status: OrderStatus): Promise<Order | null> => {
  const driver = await getDriver();
  await driver.run("UPDATE orders SET status = ? WHERE id = ?", [status, id]);
  return getOrder(id);
};

/**
 * Enabling D1 (only needed if you host on Cloudflare):
 *
 *   1. npx wrangler d1 create aldoha-orders
 *   2. Add the returned database_id to the Nitro Cloudflare config in
 *      vite.config.ts, e.g.
 *
 *        nitro: {
 *          cloudflare: {
 *            wrangler: {
 *              d1_databases: [
 *                { binding: "DB", database_name: "aldoha-orders", database_id: "..." },
 *              ],
 *            },
 *          },
 *        }
 *
 *   3. Redeploy. The binding named "DB" is detected automatically above.
 */
