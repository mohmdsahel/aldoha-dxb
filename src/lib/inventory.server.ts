import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import { categories, inventoryLedger, inventoryLevels, products } from "@/db/schema";
import type { CategoryMeta, ProductOption, ProductSpec, ServerProduct } from "./catalog-meta";
import { getDb, nowIso, transaction } from "./db.server";
import { getDrizzle } from "./drizzle.server";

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

const readLevel = (db: DatabaseSync, productId: string, warehouse: string) => {
  const row = db
    .prepare(
      "SELECT quantity, reserved FROM inventory_levels WHERE product_id = ? AND warehouse = ?",
    )
    .get(productId, warehouse) as { quantity: number; reserved: number } | undefined;
  return {
    quantity: Number(row?.quantity ?? 0),
    reserved: Number(row?.reserved ?? 0),
  };
};

export const loadStoreProducts = async (): Promise<ServerProduct[]> => {
  releaseExpiredReservations();
  const rows = await getDrizzle()
    .select({
      id: products.id,
      sku: products.sku,
      slug: products.slug,
      name: products.name,
      categorySlug: products.categorySlug,
      categoryTitle: categories.title,
      description: products.description,
      priceMinor: products.priceMinor,
      currency: products.currency,
      image: products.image,
      options: products.options,
      specs: products.specs,
      rating: products.rating,
      reviews: products.reviews,
      quantity: inventoryLevels.quantity,
      reserved: inventoryLevels.reserved,
    })
    .from(products)
    .leftJoin(categories, eq(products.categorySlug, categories.slug))
    .leftJoin(
      inventoryLevels,
      and(eq(inventoryLevels.productId, products.id), eq(inventoryLevels.warehouse, "main")),
    )
    .where(eq(products.status, "active"));

  return rows.map((row) => {
    const quantity = Number(row.quantity ?? 0);
    const reserved = Number(row.reserved ?? 0);
    return {
      id: row.id,
      slug: row.slug,
      sku: row.sku,
      name: row.name,
      category: row.categoryTitle ?? row.categorySlug,
      description: row.description,
      price: Number(row.priceMinor) / 100,
      currency: row.currency,
      image: row.image,
      options: parseJsonArray<ProductOption>(row.options),
      specs: parseJsonArray<ProductSpec>(row.specs),
      rating: Number(row.rating),
      reviews: Number(row.reviews),
      inStock: quantity - reserved > 0,
    };
  });
};

export const loadStoreCategories = async (): Promise<CategoryMeta[]> => {
  const rows = await getDrizzle()
    .select({
      slug: categories.slug,
      title: categories.title,
      blurb: categories.blurb,
      image: categories.image,
      sortOrder: categories.sortOrder,
    })
    .from(categories)
    .orderBy(asc(categories.sortOrder), asc(categories.title));
  return rows.map((row) => ({
    slug: row.slug,
    title: row.title,
    blurb: row.blurb,
    image: row.image,
    sortOrder: Number(row.sortOrder),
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
  releaseExpiredReservations();
  const db = getDrizzle();
  const needle = input.query?.trim().toLowerCase() ?? "";
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 200), 1), 500);
  const match = needle
    ? sql`(instr(lower(${products.name}), ${needle}) > 0 OR instr(lower(${products.sku}), ${needle}) > 0 OR instr(lower(coalesce(${categories.title}, '')), ${needle}) > 0)`
    : undefined;

  const baseRows = db
    .select({
      productId: products.id,
      sku: products.sku,
      name: products.name,
      categorySlug: products.categorySlug,
      categoryTitle: categories.title,
      priceMinor: products.priceMinor,
      image: products.image,
      quantity: inventoryLevels.quantity,
      reserved: inventoryLevels.reserved,
    })
    .from(products)
    .leftJoin(categories, eq(products.categorySlug, categories.slug))
    .leftJoin(
      inventoryLevels,
      and(eq(inventoryLevels.productId, products.id), eq(inventoryLevels.warehouse, "main")),
    );

  const rows = await (match ? baseRows.where(match) : baseRows)
    .orderBy(asc(products.name))
    .limit(limit);

  const totalRow = await db.select({ n: count() }).from(products);
  const matchingRow = match
    ? await db
        .select({ n: count() })
        .from(products)
        .leftJoin(categories, eq(products.categorySlug, categories.slug))
        .where(match)
    : totalRow;

  const logs = await db
    .select({
      id: inventoryLedger.id,
      productId: inventoryLedger.productId,
      sku: inventoryLedger.sku,
      warehouse: inventoryLedger.warehouse,
      delta: inventoryLedger.delta,
      reservedDelta: inventoryLedger.reservedDelta,
      balanceAfter: inventoryLedger.balanceAfter,
      availableAfter: inventoryLedger.availableAfter,
      reason: inventoryLedger.reason,
      referenceType: inventoryLedger.referenceType,
      orderId: inventoryLedger.orderId,
      actor: inventoryLedger.actor,
      createdAt: inventoryLedger.createdAt,
    })
    .from(inventoryLedger)
    .orderBy(desc(inventoryLedger.createdAt))
    .limit(100);

  return {
    total: Number(totalRow[0]?.n ?? 0),
    matching: Number(matchingRow[0]?.n ?? 0),
    products: rows.map((row) => {
      const quantity = Number(row.quantity ?? 0);
      const reserved = Number(row.reserved ?? 0);
      return {
        productId: row.productId,
        sku: row.sku,
        name: row.name,
        category: row.categoryTitle ?? row.categorySlug,
        inStock: quantity - reserved > 0,
        price: Number(row.priceMinor) / 100,
        image: row.image,
        quantity,
        reserved,
        available: quantity - reserved,
      };
    }),
    logs: logs.map((log) => ({
      id: log.id,
      productId: log.productId,
      sku: log.sku,
      warehouse: log.warehouse,
      delta: Number(log.delta),
      reservedDelta: Number(log.reservedDelta),
      balanceAfter: Number(log.balanceAfter),
      availableAfter: Number(log.availableAfter),
      reason: log.reason,
      referenceType: log.referenceType,
      orderId: log.orderId,
      actor: log.actor,
      createdAt: log.createdAt,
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

const insertLedgerRow = (db: DatabaseSync, input: LedgerInsert) => {
  db.prepare(
    `INSERT INTO inventory_ledger
      (id, product_id, sku, warehouse, delta, reserved_delta, balance_after, available_after, reason, reference_type, reference_id, order_id, actor, idempotency_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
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

export const applyInventoryMovement = (
  db: DatabaseSync,
  input: InventoryMovementInput,
): InventoryMovementResult | null => {
  if (!Number.isInteger(input.delta) || input.delta === 0) {
    throw new Error("Adjustment must be a non-zero whole number.");
  }
  const warehouse = input.warehouse ?? "main";

  if (input.idempotencyKey) {
    const existing = db
      .prepare("SELECT id FROM inventory_ledger WHERE idempotency_key = ?")
      .get(input.idempotencyKey) as { id: string } | undefined;
    if (existing) {
      const level = readLevel(db, input.productId, warehouse);
      return {
        quantity: level.quantity,
        reserved: level.reserved,
        available: level.quantity - level.reserved,
      };
    }
  }

  const product = db
    .prepare("SELECT sku FROM products WHERE id = ?")
    .get(input.productId) as { sku: string } | undefined;
  if (!product) {
    console.warn(
      `Inventory movement skipped for unknown product ${input.productId} (${input.sku})`,
    );
    return null;
  }

  const level = db
    .prepare(
      "SELECT quantity, reserved FROM inventory_levels WHERE product_id = ? AND warehouse = ?",
    )
    .get(input.productId, warehouse) as { quantity: number; reserved: number } | undefined;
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
    db.prepare(
      "UPDATE inventory_levels SET sku = ?, quantity = ?, updated_at = ? WHERE product_id = ? AND warehouse = ?",
    ).run(product.sku, newQty, now, input.productId, warehouse);
  } else {
    db.prepare(
      "INSERT INTO inventory_levels (product_id, warehouse, sku, quantity, reserved, updated_at) VALUES (?, ?, ?, ?, 0, ?)",
    ).run(input.productId, warehouse, product.sku, newQty, now);
  }

  insertLedgerRow(db, {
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
export const reserveOrderStock = (db: DatabaseSync, input: ReserveOrderStockInput) => {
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
    const product = db
      .prepare("SELECT sku, name FROM products WHERE id = ?")
      .get(line.productId) as { sku: string; name: string } | undefined;
    if (!product) throw new ReservationError("A product in your cart is no longer available.");

    const duplicate = db
      .prepare(
        "SELECT id FROM inventory_reservations WHERE order_id = ? AND product_id = ? AND warehouse = ?",
      )
      .get(input.orderId, line.productId, line.warehouse) as { id: string } | undefined;
    if (duplicate) throw new ReservationError("Stock is already reserved for this order.");

    const update = db
      .prepare(
        `UPDATE inventory_levels
         SET reserved = reserved + ?, updated_at = ?
         WHERE product_id = ? AND warehouse = ? AND quantity - reserved >= ?`,
      )
      .run(line.quantity, nowText, line.productId, line.warehouse, line.quantity);
    if (Number(update.changes) !== 1) {
      const level = readLevel(db, line.productId, line.warehouse);
      const available = Math.max(0, level.quantity - level.reserved);
      throw new ReservationError(
        available > 0
          ? `Only ${available} of ${product.name} available.`
          : `${product.name} is out of stock.`,
      );
    }

    db.prepare(
      `INSERT INTO inventory_reservations
        (id, order_id, product_id, sku, warehouse, quantity, status, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
    ).run(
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

    const level = readLevel(db, line.productId, line.warehouse);
    insertLedgerRow(db, {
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

export const releaseReservationsForOrder = (
  db: DatabaseSync,
  input: {
    orderId: string;
    status: "released" | "expired";
    reason?: string | undefined;
    now?: Date | undefined;
    actor?: string | undefined;
  },
): number => {
  const now = (input.now ?? new Date()).toISOString();
  const rows = db
    .prepare(
      "SELECT * FROM inventory_reservations WHERE order_id = ? AND status = 'active' ORDER BY created_at ASC",
    )
    .all(input.orderId) as ReservationRow[];
  let released = 0;
  for (const row of rows) {
    const changed = db
      .prepare(
        "UPDATE inventory_reservations SET status = ?, updated_at = ? WHERE id = ? AND status = 'active'",
      )
      .run(input.status, now, row.id);
    if (Number(changed.changes) !== 1) continue;

    db.prepare(
      `UPDATE inventory_levels
       SET reserved = MAX(0, reserved - ?), updated_at = ?
       WHERE product_id = ? AND warehouse = ?`,
    ).run(row.quantity, now, row.product_id, row.warehouse);
    const level = readLevel(db, row.product_id, row.warehouse);
    insertLedgerRow(db, {
      productId: row.product_id,
      sku: row.sku,
      warehouse: row.warehouse,
      delta: 0,
      reservedDelta: -row.quantity,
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

export const expireReservationsInTransaction = (
  db: DatabaseSync,
  nowDate: Date = new Date(),
): { expiredReservations: number; expiredOrders: number } => {
  const nowText = nowDate.toISOString();
  const dueOrders = db
    .prepare(
      "SELECT DISTINCT order_id FROM inventory_reservations WHERE status = 'active' AND expires_at <= ?",
    )
    .all(nowText) as Array<{ order_id: string }>;
  let expiredReservations = 0;
  let expiredOrders = 0;

  for (const { order_id: orderId } of dueOrders) {
    const released = releaseReservationsForOrder(db, {
      orderId,
      status: "expired",
      reason: "reservation_expired",
      now: nowDate,
      actor: "system",
    });
    if (released === 0) continue;
    expiredReservations += released;

    const changed = db
      .prepare(
        "UPDATE orders SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'pending'",
      )
      .run(nowText, orderId);
    if (Number(changed.changes) === 1) {
      expiredOrders += 1;
      db.prepare(
        `INSERT INTO audit_logs (id, actor, action, entity, entity_id, details, created_at)
         VALUES (?, 'system', 'order.status.expired', 'order', ?, ?, ?)`,
      ).run(
        randomUUID(),
        orderId,
        JSON.stringify({ reason: "reservation_expired" }),
        nowText,
      );
    }
  }

  return { expiredReservations, expiredOrders };
};

export const releaseExpiredReservations = (
  nowDate: Date = new Date(),
): { expiredReservations: number; expiredOrders: number } => {
  const db = getDb();
  const due = db
    .prepare(
      "SELECT 1 AS found FROM inventory_reservations WHERE status = 'active' AND expires_at <= ? LIMIT 1",
    )
    .get(nowDate.toISOString()) as { found: number } | undefined;
  if (!due) return { expiredReservations: 0, expiredOrders: 0 };
  return transaction(db, () => expireReservationsInTransaction(db, nowDate));
};

/**
 * Converts held stock into a sale when payment is confirmed. Orders paid after
 * their reservation was released (or pre-reservation orders) fall back to a
 * direct sale movement with idempotency keys so retries never double-decrement.
 */
export const commitOrderReservations = (
  db: DatabaseSync,
  order: {
    id: string;
    lines: Array<{ productId: string; sku: string; quantity: number }>;
  },
  options?: { actor?: string | undefined; now?: Date | undefined },
): void => {
  const now = (options?.now ?? new Date()).toISOString();
  const actor = options?.actor ?? "payment-webhook";
  const rows = db
    .prepare("SELECT * FROM inventory_reservations WHERE order_id = ? ORDER BY created_at ASC")
    .all(order.id) as ReservationRow[];
  const committedKeys = new Set(
    rows
      .filter((row) => row.status === "committed")
      .map((row) => `${row.product_id}|${row.warehouse}`),
  );

  for (const row of rows) {
    if (row.status !== "active") continue;
    const changed = db
      .prepare(
        "UPDATE inventory_reservations SET status = 'committed', updated_at = ? WHERE id = ? AND status = 'active'",
      )
      .run(now, row.id);
    if (Number(changed.changes) !== 1) continue;

    const level = db
      .prepare(
        "SELECT quantity, reserved FROM inventory_levels WHERE product_id = ? AND warehouse = ?",
      )
      .get(row.product_id, row.warehouse) as { quantity: number; reserved: number } | undefined;
    if (!level) throw new Error(`Inventory level missing for reserved SKU ${row.sku}.`);
    const newQty = Number(level.quantity) - row.quantity;
    const newReserved = Math.max(0, Number(level.reserved) - row.quantity);
    db.prepare(
      "UPDATE inventory_levels SET quantity = ?, reserved = ?, updated_at = ? WHERE product_id = ? AND warehouse = ?",
    ).run(newQty, newReserved, now, row.product_id, row.warehouse);

    insertLedgerRow(db, {
      productId: row.product_id,
      sku: row.sku,
      warehouse: row.warehouse,
      delta: -row.quantity,
      reservedDelta: -row.quantity,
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

  order.lines.forEach((line, index) => {
    if (committedKeys.has(`${line.productId}|main`)) return;
    applyInventoryMovement(db, {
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
  });
};

export const adjustProductStock = (input: {
  productId: string;
  delta: number;
  reason: string;
  actor: string;
}): InventoryMovementResult => {
  const db = getDb();
  return transaction(db, () => {
    const product = db
      .prepare("SELECT id FROM products WHERE id = ?")
      .get(input.productId) as { id: string } | undefined;
    if (!product) throw new Error("Product not found.");
    const result = applyInventoryMovement(db, {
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
