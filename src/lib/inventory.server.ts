import { randomUUID } from "node:crypto";
import type { CategoryMeta, ProductOption, ProductSpec, ServerProduct } from "./catalog-meta";
import { getDb, nowIso, transaction, type Db } from "./db.server";

export const RESERVATION_TTL_MINUTES = 40;
export const STRIPE_SESSION_TTL_MINUTES = 35;

export class ReservationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReservationError";
  }
}

export type InventoryItemRow = {
  productId: string;
  sku: string;
  name: string;
  category: string;
  inStock: boolean;
  price: number;
  image: string;
  quantity: number;
  reserved: number;
  available: number;
};

export type InventoryMovementLogRow = {
  id: string;
  productId: string;
  sku: string;
  warehouse: string;
  delta: number;
  reservedDelta: number;
  balanceAfter: number;
  availableAfter: number;
  reason: string;
  referenceType: string | null;
  orderId: string | null;
  actor: string | null;
  createdAt: string;
};

type ReservationRow = {
  id: string;
  order_id: string;
  product_id: string;
  sku: string;
  warehouse: string;
  quantity: number;
  status: string;
  expires_at: string;
  created_at: string;
  updated_at: string;
};

const parseJsonArray = <T>(value: string): T[] => {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
};

const readLevel = async (db: Db, productId: string, warehouse: string) => {
  const row = await db
    .prepare(
      "SELECT quantity, reserved FROM inventory_levels WHERE product_id = ? AND warehouse = ?",
    )
    .get<{ quantity: number; reserved: number }>(productId, warehouse);
  return {
    quantity: Number(row?.quantity ?? 0),
    reserved: Number(row?.reserved ?? 0),
  };
};

export const loadStoreProducts = async (): Promise<ServerProduct[]> => {
  await releaseExpiredReservations();
  const rows = await getDb()
    .prepare(
      `SELECT p.id, p.sku, p.slug, p.name, p.category_slug, c.title AS category_title,
              p.description, p.price_minor, p.currency, p.image, p.options, p.specs,
              p.rating, p.reviews, l.quantity, l.reserved
       FROM products p
       LEFT JOIN categories c ON c.slug = p.category_slug
       LEFT JOIN inventory_levels l ON l.product_id = p.id AND l.warehouse = 'main'
       WHERE p.status = 'active'`,
    )
    .all<Record<string, unknown>>();

  return rows.map((row) => {
    const quantity = Number(row["quantity"] ?? 0);
    const reserved = Number(row["reserved"] ?? 0);
    return {
      id: String(row["id"]),
      slug: String(row["slug"]),
      sku: String(row["sku"]),
      name: String(row["name"]),
      category: String(row["category_title"] ?? row["category_slug"]),
      description: String(row["description"]),
      price: Number(row["price_minor"]) / 100,
      currency: String(row["currency"]),
      image: String(row["image"]),
      options: parseJsonArray<ProductOption>(String(row["options"] ?? "[]")),
      specs: parseJsonArray<ProductSpec>(String(row["specs"] ?? "[]")),
      rating: Number(row["rating"]),
      reviews: Number(row["reviews"]),
      inStock: quantity - reserved > 0,
    };
  });
};

export const loadStoreCategories = async (): Promise<CategoryMeta[]> => {
  const rows = await getDb()
    .prepare(
      `SELECT slug, title, blurb, image, sort_order
       FROM categories
       ORDER BY sort_order ASC, title ASC`,
    )
    .all<Record<string, unknown>>();
  return rows.map((row) => ({
    slug: String(row["slug"]),
    title: String(row["title"]),
    blurb: String(row["blurb"]),
    image: String(row["image"]),
    sortOrder: Number(row["sort_order"]),
  }));
};

export const listInventoryItems = async (input: {
  query?: string | undefined;
  limit?: number | undefined;
}): Promise<{
  products: InventoryItemRow[];
  logs: InventoryMovementLogRow[];
  total: number;
  matching: number;
}> => {
  await releaseExpiredReservations();
  const db = getDb();
  const needle = input.query?.trim().toLowerCase() ?? "";
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 200), 1), 500);
  const matchSql = needle
    ? `WHERE (strpos(lower(p.name), ?) > 0 OR strpos(lower(p.sku), ?) > 0 OR strpos(lower(COALESCE(c.title, '')), ?) > 0)`
    : "";
  const matchParams = needle ? [needle, needle, needle] : [];

  const rows = await db
    .prepare(
      `SELECT p.id AS product_id, p.sku, p.name, p.category_slug, c.title AS category_title,
              p.price_minor, p.image, l.quantity, l.reserved
       FROM products p
       LEFT JOIN categories c ON c.slug = p.category_slug
       LEFT JOIN inventory_levels l ON l.product_id = p.id AND l.warehouse = 'main'
       ${matchSql}
       ORDER BY p.name ASC
       LIMIT ?`,
    )
    .all<Record<string, unknown>>(...matchParams, limit);

  const totalRow = await db.prepare("SELECT COUNT(*) AS n FROM products").get<{ n: string }>();
  const matchingRow = needle
    ? await db
        .prepare(
          `SELECT COUNT(*) AS n FROM products p
           LEFT JOIN categories c ON c.slug = p.category_slug
           ${matchSql}`,
        )
        .get<{ n: string }>(...matchParams)
    : totalRow;

  const logs = await db
    .prepare(
      `SELECT id, product_id, sku, warehouse, delta, reserved_delta, balance_after,
              available_after, reason, reference_type, order_id, actor, created_at
       FROM inventory_ledger
       ORDER BY created_at DESC
       LIMIT 100`,
    )
    .all<Record<string, unknown>>();

  return {
    total: Number(totalRow?.n ?? 0),
    matching: Number(matchingRow?.n ?? 0),
    products: rows.map((row) => {
      const quantity = Number(row["quantity"] ?? 0);
      const reserved = Number(row["reserved"] ?? 0);
      return {
        productId: String(row["product_id"]),
        sku: String(row["sku"]),
        name: String(row["name"]),
        category: String(row["category_title"] ?? row["category_slug"]),
        inStock: quantity - reserved > 0,
        price: Number(row["price_minor"]) / 100,
        image: String(row["image"]),
        quantity,
        reserved,
        available: quantity - reserved,
      };
    }),
    logs: logs.map((log) => ({
      id: String(log["id"]),
      productId: String(log["product_id"]),
      sku: String(log["sku"]),
      warehouse: String(log["warehouse"]),
      delta: Number(log["delta"]),
      reservedDelta: Number(log["reserved_delta"]),
      balanceAfter: Number(log["balance_after"]),
      availableAfter: Number(log["available_after"]),
      reason: String(log["reason"]),
      referenceType: log["reference_type"] ? String(log["reference_type"]) : null,
      orderId: log["order_id"] ? String(log["order_id"]) : null,
      actor: log["actor"] ? String(log["actor"]) : null,
      createdAt: String(log["created_at"]),
    })),
  };
};

export type InventoryMovementInput = {
  productId: string;
  sku: string;
  delta: number;
  reason: string;
  warehouse?: string | undefined;
  orderId?: string | null | undefined;
  referenceType?: string | null | undefined;
  referenceId?: string | null | undefined;
  actor?: string | null | undefined;
  idempotencyKey?: string | null | undefined;
  allowNegative?: boolean | undefined;
};

export type InventoryMovementResult = {
  quantity: number;
  reserved: number;
  available: number;
};

type LedgerInsert = {
  productId: string;
  sku: string;
  warehouse: string;
  delta: number;
  reservedDelta: number;
  balanceAfter: number;
  availableAfter: number;
  reason: string;
  referenceType?: string | null | undefined;
  referenceId?: string | null | undefined;
  orderId?: string | null | undefined;
  actor?: string | null | undefined;
  idempotencyKey?: string | null | undefined;
  createdAt: string;
};

const insertLedgerRow = async (db: Db, input: LedgerInsert): Promise<void> => {
  await db
    .prepare(
      `INSERT INTO inventory_ledger
        (id, product_id, sku, warehouse, delta, reserved_delta, balance_after, available_after, reason, reference_type, reference_id, order_id, actor, idempotency_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      input.productId,
      input.sku,
      input.warehouse,
      input.delta,
      input.reservedDelta,
      input.balanceAfter,
      input.availableAfter,
      input.reason,
      input.referenceType ?? null,
      input.referenceId ?? null,
      input.orderId ?? null,
      input.actor ?? null,
      input.idempotencyKey ?? null,
      input.createdAt,
    );
};

export const applyInventoryMovement = async (
  db: Db,
  input: InventoryMovementInput,
): Promise<InventoryMovementResult | null> => {
  if (!Number.isInteger(input.delta) || input.delta === 0) {
    throw new Error("Adjustment must be a non-zero whole number.");
  }
  const warehouse = input.warehouse ?? "main";

  if (input.idempotencyKey) {
    const existing = await db
      .prepare("SELECT id FROM inventory_ledger WHERE idempotency_key = ?")
      .get<{ id: string }>(input.idempotencyKey);
    if (existing) {
      const level = await readLevel(db, input.productId, warehouse);
      return {
        quantity: level.quantity,
        reserved: level.reserved,
        available: level.quantity - level.reserved,
      };
    }
  }

  const product = await db
    .prepare("SELECT sku FROM products WHERE id = ?")
    .get<{ sku: string }>(input.productId);
  if (!product) {
    console.warn(
      `Inventory movement skipped for unknown product ${input.productId} (${input.sku})`,
    );
    return null;
  }

  const level = await db
    .prepare(
      "SELECT quantity, reserved FROM inventory_levels WHERE product_id = ? AND warehouse = ?",
    )
    .get<{ quantity: number; reserved: number }>(input.productId, warehouse);
  const currentQty = Number(level?.quantity ?? 0);
  const reserved = Number(level?.reserved ?? 0);
  const newQty = currentQty + input.delta;
  if (newQty < 0 && !input.allowNegative) {
    throw new Error("Stock cannot go below zero.");
  }
  if (newQty < reserved && !input.allowNegative) {
    throw new Error("Stock cannot go below the quantity reserved for pending checkouts.");
  }

  const now = nowIso();
  if (level) {
    await db
      .prepare(
        "UPDATE inventory_levels SET sku = ?, quantity = ?, updated_at = ? WHERE product_id = ? AND warehouse = ?",
      )
      .run(product.sku, newQty, now, input.productId, warehouse);
  } else {
    await db
      .prepare(
        "INSERT INTO inventory_levels (product_id, warehouse, sku, quantity, reserved, updated_at) VALUES (?, ?, ?, ?, 0, ?)",
      )
      .run(input.productId, warehouse, product.sku, newQty, now);
  }

  await insertLedgerRow(db, {
    productId: input.productId,
    sku: product.sku,
    warehouse,
    delta: input.delta,
    reservedDelta: 0,
    balanceAfter: newQty,
    availableAfter: newQty - reserved,
    reason: input.reason,
    referenceType: input.referenceType,
    referenceId: input.referenceId,
    orderId: input.orderId,
    actor: input.actor,
    idempotencyKey: input.idempotencyKey,
    createdAt: now,
  });

  return { quantity: newQty, reserved, available: newQty - reserved };
};

export type ReserveOrderStockInput = {
  orderId: string;
  lines: Array<{
    productId: string;
    sku: string;
    quantity: number;
    warehouse?: string | undefined;
  }>;
  now?: Date | undefined;
  ttlMinutes?: number | undefined;
};

/**
 * Holds stock for a pending checkout. Must be called inside a transaction with
 * the order insert so an insufficient-stock failure rolls both back.
 */
export const reserveOrderStock = async (
  db: Db,
  input: ReserveOrderStockInput,
): Promise<void> => {
  const now = input.now ?? new Date();
  const nowText = now.toISOString();
  const ttlMinutes = Math.max(1, Math.trunc(input.ttlMinutes ?? RESERVATION_TTL_MINUTES));
  const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000).toISOString();

  const aggregated = new Map<
    string,
    { productId: string; sku: string; warehouse: string; quantity: number }
  >();
  for (const line of input.lines) {
    if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
      throw new ReservationError("Reservation quantity must be a positive whole number.");
    }
    const warehouse = line.warehouse ?? "main";
    const key = `${line.productId}|${warehouse}`;
    const existing = aggregated.get(key);
    if (existing) existing.quantity += line.quantity;
    else {
      aggregated.set(key, {
        productId: line.productId,
        sku: line.sku,
        warehouse,
        quantity: line.quantity,
      });
    }
  }

  for (const line of aggregated.values()) {
    const product = await db
      .prepare("SELECT sku, name FROM products WHERE id = ?")
      .get<{ sku: string; name: string }>(line.productId);
    if (!product) throw new ReservationError("A product in your cart is no longer available.");

    const duplicate = await db
      .prepare(
        "SELECT id FROM inventory_reservations WHERE order_id = ? AND product_id = ? AND warehouse = ?",
      )
      .get<{ id: string }>(input.orderId, line.productId, line.warehouse);
    if (duplicate) throw new ReservationError("Stock is already reserved for this order.");

    const update = await db
      .prepare(
        `UPDATE inventory_levels
         SET reserved = reserved + ?, updated_at = ?
         WHERE product_id = ? AND warehouse = ? AND quantity - reserved >= ?`,
      )
      .run(line.quantity, nowText, line.productId, line.warehouse, line.quantity);
    if (update.changes !== 1) {
      const level = await readLevel(db, line.productId, line.warehouse);
      const available = Math.max(0, level.quantity - level.reserved);
      throw new ReservationError(
        available > 0
          ? `Only ${available} of ${product.name} available.`
          : `${product.name} is out of stock.`,
      );
    }

    await db
      .prepare(
        `INSERT INTO inventory_reservations
          (id, order_id, product_id, sku, warehouse, quantity, status, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        input.orderId,
        line.productId,
        product.sku,
        line.warehouse,
        line.quantity,
        expiresAt,
        nowText,
        nowText,
      );

    const level = await readLevel(db, line.productId, line.warehouse);
    await insertLedgerRow(db, {
      productId: line.productId,
      sku: product.sku,
      warehouse: line.warehouse,
      delta: 0,
      reservedDelta: line.quantity,
      balanceAfter: level.quantity,
      availableAfter: level.quantity - level.reserved,
      reason: "reservation",
      referenceType: "order",
      referenceId: input.orderId,
      orderId: input.orderId,
      actor: "checkout",
      idempotencyKey: `order:${input.orderId}:reservation:${line.productId}:${line.warehouse}`,
      createdAt: nowText,
    });
  }
};

export const releaseReservationsForOrder = async (
  db: Db,
  input: {
    orderId: string;
    status: "released" | "expired";
    reason?: string | undefined;
    now?: Date | undefined;
    actor?: string | undefined;
  },
): Promise<number> => {
  const now = (input.now ?? new Date()).toISOString();
  const rows = await db
    .prepare(
      "SELECT * FROM inventory_reservations WHERE order_id = ? AND status = 'active' ORDER BY created_at ASC",
    )
    .all<ReservationRow>(input.orderId);
  let released = 0;
  for (const row of rows) {
    const changed = await db
      .prepare(
        "UPDATE inventory_reservations SET status = ?, updated_at = ? WHERE id = ? AND status = 'active'",
      )
      .run(input.status, now, row.id);
    if (changed.changes !== 1) continue;

    await db
      .prepare(
        `UPDATE inventory_levels
         SET reserved = GREATEST(0, reserved - ?), updated_at = ?
         WHERE product_id = ? AND warehouse = ?`,
      )
      .run(row.quantity, now, row.product_id, row.warehouse);
    const level = await readLevel(db, row.product_id, row.warehouse);
    await insertLedgerRow(db, {
      productId: row.product_id,
      sku: row.sku,
      warehouse: row.warehouse,
      delta: 0,
      reservedDelta: -Number(row.quantity),
      balanceAfter: level.quantity,
      availableAfter: level.quantity - level.reserved,
      reason:
        input.reason ?? (input.status === "expired" ? "reservation_expired" : "reservation_released"),
      referenceType: "order",
      referenceId: input.orderId,
      orderId: input.orderId,
      actor: input.actor ?? "system",
      idempotencyKey: `order:${input.orderId}:reservation_release:${row.id}`,
      createdAt: now,
    });
    released += 1;
  }
  return released;
};

export const expireReservationsInTransaction = async (
  db: Db,
  nowDate: Date = new Date(),
): Promise<{ expiredReservations: number; expiredOrders: number }> => {
  const nowText = nowDate.toISOString();
  const dueOrders = await db
    .prepare(
      "SELECT DISTINCT order_id FROM inventory_reservations WHERE status = 'active' AND expires_at <= ?",
    )
    .all<{ order_id: string }>(nowText);
  let expiredReservations = 0;
  let expiredOrders = 0;

  for (const { order_id: orderId } of dueOrders) {
    const released = await releaseReservationsForOrder(db, {
      orderId,
      status: "expired",
      reason: "reservation_expired",
      now: nowDate,
      actor: "system",
    });
    if (released === 0) continue;
    expiredReservations += released;

    const changed = await db
      .prepare(
        "UPDATE orders SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'pending'",
      )
      .run(nowText, orderId);
    if (changed.changes === 1) {
      expiredOrders += 1;
      await db
        .prepare(
          `INSERT INTO audit_logs (id, actor, action, entity, entity_id, details, created_at)
           VALUES (?, 'system', 'order.status.expired', 'order', ?, ?, ?)`,
        )
        .run(
          randomUUID(),
          orderId,
          JSON.stringify({ reason: "reservation_expired" }),
          nowText,
        );
    }
  }

  return { expiredReservations, expiredOrders };
};

export const releaseExpiredReservations = async (
  nowDate: Date = new Date(),
): Promise<{ expiredReservations: number; expiredOrders: number }> => {
  const db = getDb();
  const due = await db
    .prepare(
      "SELECT 1 AS found FROM inventory_reservations WHERE status = 'active' AND expires_at <= ? LIMIT 1",
    )
    .get<{ found: number }>(nowDate.toISOString());
  if (!due) return { expiredReservations: 0, expiredOrders: 0 };
  return transaction(db, () => expireReservationsInTransaction(db, nowDate));
};

/**
 * Converts held stock into a sale when payment is confirmed. Orders paid after
 * their reservation was released (or pre-reservation orders) fall back to a
 * direct sale movement with idempotency keys so retries never double-decrement.
 */
export const commitOrderReservations = async (
  db: Db,
  order: {
    id: string;
    lines: Array<{ productId: string; sku: string; quantity: number }>;
  },
  options?: { actor?: string | undefined; now?: Date | undefined },
): Promise<void> => {
  const now = (options?.now ?? new Date()).toISOString();
  const actor = options?.actor ?? "payment-webhook";
  const rows = await db
    .prepare("SELECT * FROM inventory_reservations WHERE order_id = ? ORDER BY created_at ASC")
    .all<ReservationRow>(order.id);
  const committedKeys = new Set(
    rows
      .filter((row) => row.status === "committed")
      .map((row) => `${row.product_id}|${row.warehouse}`),
  );

  for (const row of rows) {
    if (row.status !== "active") continue;
    const changed = await db
      .prepare(
        "UPDATE inventory_reservations SET status = 'committed', updated_at = ? WHERE id = ? AND status = 'active'",
      )
      .run(now, row.id);
    if (changed.changes !== 1) continue;

    const level = await db
      .prepare(
        "SELECT quantity, reserved FROM inventory_levels WHERE product_id = ? AND warehouse = ?",
      )
      .get<{ quantity: number; reserved: number }>(row.product_id, row.warehouse);
    if (!level) throw new Error(`Inventory level missing for reserved SKU ${row.sku}.`);
    const booked = Number(row.quantity);
    const newQty = Number(level.quantity) - booked;
    const newReserved = Math.max(0, Number(level.reserved) - booked);
    await db
      .prepare(
        "UPDATE inventory_levels SET quantity = ?, reserved = ?, updated_at = ? WHERE product_id = ? AND warehouse = ?",
      )
      .run(newQty, newReserved, now, row.product_id, row.warehouse);

    await insertLedgerRow(db, {
      productId: row.product_id,
      sku: row.sku,
      warehouse: row.warehouse,
      delta: -booked,
      reservedDelta: -booked,
      balanceAfter: newQty,
      availableAfter: newQty - newReserved,
      reason: "sale",
      referenceType: "order",
      referenceId: order.id,
      orderId: order.id,
      actor,
      idempotencyKey: `order:${order.id}:sale:reservation:${row.product_id}:${row.warehouse}`,
      createdAt: now,
    });
    committedKeys.add(`${row.product_id}|${row.warehouse}`);
  }

  for (let index = 0; index < order.lines.length; index += 1) {
    const line = order.lines[index]!;
    if (committedKeys.has(`${line.productId}|main`)) continue;
    await applyInventoryMovement(db, {
      productId: line.productId,
      sku: line.sku,
      delta: -line.quantity,
      reason: "sale",
      orderId: order.id,
      referenceType: "order",
      referenceId: order.id,
      actor,
      idempotencyKey: `order:${order.id}:sale:${index}`,
      allowNegative: true,
    });
  }
};

export const adjustProductStock = async (input: {
  productId: string;
  delta: number;
  reason: string;
  actor: string;
}): Promise<InventoryMovementResult> => {
  const db = getDb();
  return transaction(db, async () => {
    const product = await db
      .prepare("SELECT id FROM products WHERE id = ?")
      .get<{ id: string }>(input.productId);
    if (!product) throw new Error("Product not found.");
    const result = await applyInventoryMovement(db, {
      productId: input.productId,
      sku: "",
      delta: input.delta,
      reason: input.reason.trim().slice(0, 200) || "manual_adjustment",
      referenceType: "manual",
      actor: input.actor,
    });
    if (!result) throw new Error("Product not found.");
    return result;
  });
};
