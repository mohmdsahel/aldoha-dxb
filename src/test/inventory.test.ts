import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  applyInventoryMovement,
  adjustProductStock,
  listInventoryItems,
  loadStoreProducts,
} from "@/lib/inventory.server";
import {
  createOrderWithReservation,
  getOrder,
  markOrderPaid,
  setOrderStatus,
  type OrderLine,
} from "@/lib/orders.server";
import { closeDatabase, openDb } from "@/lib/db.server";

let dir = "";

const count = (sql: string) => Number((openDb().prepare(sql).get() as { n: number }).n);

beforeAll(() => {
  closeDatabase();
  dir = mkdtempSync(join(tmpdir(), "aldoha-inventory-"));
  const file = join(dir, "legacy.sqlite");
  process.env["ORDERS_DB_PATH"] = file;

  const legacy = new DatabaseSync(file);
  legacy.exec(`CREATE TABLE inventory_logs (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    sku TEXT NOT NULL,
    delta INTEGER NOT NULL,
    reason TEXT NOT NULL,
    order_id TEXT,
    created_at TEXT NOT NULL
  );`);
  legacy
    .prepare(
      "INSERT INTO inventory_logs (id, product_id, sku, delta, reason, order_id, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)",
    )
    .run("legacy-log-1", "legacy-product", "LEGACY001", 4, "Stock received", "2026-12-17T00:00:00.000Z");
  legacy.close();
});

afterAll(() => {
  closeDatabase();
  delete process.env["ORDERS_DB_PATH"];
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("Phase 1 SQLite + Drizzle catalogue and inventory", () => {
  it("migrates legacy inventory logs and seeds all priced products", () => {
    openDb();
    expect(count("SELECT COUNT(*) AS n FROM products")).toBe(14420);
    expect(count("SELECT COUNT(*) AS n FROM categories")).toBe(8);
    expect(count("SELECT COUNT(*) AS n FROM inventory_levels")).toBe(14420);
    expect(count("SELECT COUNT(*) AS n FROM inventory_levels WHERE quantity > 0")).toBe(4039);

    const legacy = openDb()
      .prepare("SELECT * FROM inventory_ledger WHERE id = 'legacy-log-1'")
      .get() as Record<string, unknown>;
    expect(legacy["sku"]).toBe("LEGACY001");
    expect(Number(legacy["delta"])).toBe(4);
    expect(Number(legacy["balance_after"])).toBe(4);
    expect(legacy["reference_type"]).toBe("legacy");

    const oldTable = openDb()
      .prepare("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'inventory_logs'")
      .get();
    expect(oldTable).toBeUndefined();
  });

  it("loads the database catalogue with stock from inventory levels", async () => {
    const products = await loadStoreProducts();
    expect(products).toHaveLength(14420);
    const bulb = products.find((product) => product.sku === "BLB0040");
    expect(bulb?.inStock).toBe(true);
    expect(bulb?.price).toBe(25);
    const soldOut = products.find((product) => product.sku === "TCV0059");
    expect(soldOut?.inStock).toBe(false);
  });

  it("updates authoritative stock and records ledger balances", () => {
    const db = openDb();
    const row = db
      .prepare(
        "SELECT p.id, p.sku, l.quantity FROM products p JOIN inventory_levels l ON l.product_id = p.id WHERE p.sku = 'BLB0071'",
      )
      .get() as { id: string; sku: string; quantity: number };
    expect(row.quantity).toBe(5);

    db.exec("BEGIN IMMEDIATE");
    const afterAdd = applyInventoryMovement(db, {
      productId: row.id,
      sku: row.sku,
      delta: 3,
      reason: "manual_adjustment",
    });
    const duplicate = applyInventoryMovement(db, {
      productId: row.id,
      sku: row.sku,
      delta: 1,
      reason: "manual_adjustment",
      idempotencyKey: "test-key-1",
    });
    const duplicateRetry = applyInventoryMovement(db, {
      productId: row.id,
      sku: row.sku,
      delta: 1,
      reason: "manual_adjustment",
      idempotencyKey: "test-key-1",
    });
    db.exec("COMMIT");
    expect(afterAdd?.quantity).toBe(8);
    expect(duplicate?.quantity).toBe(9);
    expect(duplicateRetry?.quantity).toBe(9);

    const ledger = db
      .prepare("SELECT balance_after FROM inventory_ledger WHERE product_id = ? ORDER BY created_at ASC")
      .all(row.id) as Array<{ balance_after: number }>;
    expect(ledger.at(-1)?.balance_after).toBe(9);

    expect(() =>
      adjustProductStock({
        productId: row.id,
        delta: -100,
        reason: "bad adjustment",
        actor: "test",
      }),
    ).toThrow(/cannot go below zero/i);
    expect(
      Number(
        (
          db
            .prepare("SELECT quantity FROM inventory_levels WHERE product_id = ?")
            .get(row.id) as { quantity: number }
        ).quantity,
      ),
    ).toBe(9);

    const adjusted = adjustProductStock({
      productId: row.id,
      delta: -4,
      reason: "stock count correction",
      actor: "test",
    });
    expect(adjusted.quantity).toBe(5);
  });

  it("lists inventory with totals and recent ledger entries", async () => {
    const result = await listInventoryItems({ query: "BLB0071", limit: 10 });
    expect(result.matching).toBe(1);
    expect(result.products[0]?.sku).toBe("BLB0071");
    expect(result.products[0]?.quantity).toBe(5);
    expect(result.logs.length).toBeGreaterThan(0);
  });
});

type TestProduct = { id: string; sku: string; name: string };
let reservationEmailCounter = 0;

const prepareReservationProduct = (quantity: number, sku = "BLB0040"): TestProduct => {
  const db = openDb();
  const product = db
    .prepare("SELECT id, sku, name FROM products WHERE sku = ?")
    .get(sku) as TestProduct | undefined;
  if (!product) throw new Error(`Missing product ${sku}`);
  db.prepare("DELETE FROM inventory_reservations WHERE product_id = ?").run(product.id);
  db.prepare("DELETE FROM inventory_ledger WHERE product_id = ?").run(product.id);
  db.prepare(
    "UPDATE inventory_levels SET quantity = ?, reserved = 0, updated_at = ? WHERE product_id = ? AND warehouse = 'main'",
  ).run(quantity, new Date().toISOString(), product.id);
  return product;
};

const levelOf = (productId: string) =>
  openDb()
    .prepare(
      "SELECT quantity, reserved FROM inventory_levels WHERE product_id = ? AND warehouse = 'main'",
    )
    .get(productId) as { quantity: number; reserved: number };

const lineFor = (product: TestProduct, quantity: number): OrderLine => ({
  productId: product.id,
  sku: product.sku,
  name: product.name,
  options: {},
  unitAmount: 2500,
  quantity,
});

const createReservedOrder = (
  productOrLines: TestProduct | OrderLine[],
  quantity = 1,
  options?: { now?: Date; ttlMinutes?: number },
) => {
  const lines = Array.isArray(productOrLines)
    ? productOrLines
    : [lineFor(productOrLines, quantity)];
  reservationEmailCounter += 1;
  const subtotal = lines.reduce((sum, line) => sum + line.unitAmount * line.quantity, 0);
  return createOrderWithReservation(
    {
      customer: {
        name: "Reservation Test",
        email: `reservation-${Date.now()}-${reservationEmailCounter}@example.com`,
        phone: "+971500000000",
        address: "Test Warehouse 1",
        city: "Dubai",
        country: "United Arab Emirates",
        notes: "",
      },
      lines,
      subtotal,
      currency: "AED",
      paymentMode: "stripe",
    },
    options,
  );
};

const ledgerForOrder = (orderId: string) =>
  openDb()
    .prepare(
      "SELECT delta, reserved_delta, balance_after, available_after, reason FROM inventory_ledger WHERE order_id = ? ORDER BY rowid ASC",
    )
    .all(orderId) as Array<{
    delta: number;
    reserved_delta: number;
    balance_after: number;
    available_after: number;
    reason: string;
  }>;

const reservationStatus = (orderId: string) =>
  (
    openDb()
      .prepare("SELECT status FROM inventory_reservations WHERE order_id = ?")
      .get(orderId) as { status: string } | undefined
  )?.status;

describe("stock reservations and oversell protection", () => {
  it("reserves atomically and rolls back the whole order when stock is short", () => {
    const product = prepareReservationProduct(3);
    const now = new Date("2026-12-22T10:00:00.000Z");
    const first = createReservedOrder(product, 2, { now });
    expect(levelOf(product.id)).toEqual({ quantity: 3, reserved: 2 });

    const ordersBefore = count("SELECT COUNT(*) AS n FROM orders");
    const reservationsBefore = count("SELECT COUNT(*) AS n FROM inventory_reservations");
    expect(() => createReservedOrder(product, 2, { now })).toThrow(/Only 1 of/);
    expect(count("SELECT COUNT(*) AS n FROM orders")).toBe(ordersBefore);
    expect(count("SELECT COUNT(*) AS n FROM inventory_reservations")).toBe(reservationsBefore);
    expect(levelOf(product.id)).toEqual({ quantity: 3, reserved: 2 });

    const finalOrder = createReservedOrder(product, 1, { now });
    expect(levelOf(product.id)).toEqual({ quantity: 3, reserved: 3 });
    expect(reservationStatus(first.id)).toBe("active");
    expect(reservationStatus(finalOrder.id)).toBe("active");

    const available = prepareReservationProduct(2, "TCV0059");
    const other = prepareReservationProduct(0, "BLB0071");
    const beforeMixed = count("SELECT COUNT(*) AS n FROM orders");
    expect(() => createReservedOrder([lineFor(available, 1), lineFor(other, 1)], 0)).toThrow(
      /out of stock/i,
    );
    expect(count("SELECT COUNT(*) AS n FROM orders")).toBe(beforeMixed);
    expect(levelOf(available.id)).toEqual({ quantity: 2, reserved: 0 });
    expect(levelOf(other.id)).toEqual({ quantity: 0, reserved: 0 });
    expect(levelOf(product.id)).toEqual({ quantity: 3, reserved: 3 });
  });

  it("commits the reservation on payment exactly once and records balanced ledger rows", () => {
    const product = prepareReservationProduct(5);
    const order = createReservedOrder(product, 3);
    expect(levelOf(product.id)).toEqual({ quantity: 5, reserved: 3 });

    const paymentRef = `cs_reserved_${order.id}`;
    const paid = markOrderPaid({
      orderId: order.id,
      provider: "stripe",
      providerRef: paymentRef,
      amount: order.subtotal,
      currency: order.currency,
    });
    expect(paid?.status).toBe("paid");
    expect(levelOf(product.id)).toEqual({ quantity: 2, reserved: 0 });
    expect(reservationStatus(order.id)).toBe("committed");

    const rows = ledgerForOrder(order.id);
    expect(rows.map((row) => row.reason)).toEqual(["reservation", "sale"]);
    expect(rows[0]).toMatchObject({
      delta: 0,
      reserved_delta: 3,
      balance_after: 5,
      available_after: 2,
    });
    expect(rows[1]).toMatchObject({
      delta: -3,
      reserved_delta: -3,
      balance_after: 2,
      available_after: 2,
    });

    const retried = markOrderPaid({
      orderId: order.id,
      provider: "stripe",
      providerRef: paymentRef,
      amount: order.subtotal,
      currency: order.currency,
    });
    expect(retried?.status).toBe("paid");
    expect(levelOf(product.id)).toEqual({ quantity: 2, reserved: 0 });
    expect(ledgerForOrder(order.id)).toHaveLength(2);
  });

  it("expires stale reservations on the next stock read and restores availability", async () => {
    const product = prepareReservationProduct(4);
    const past = new Date(Date.now() - 50 * 60_000);
    const order = createReservedOrder(product, 2, { now: past, ttlMinutes: 40 });
    expect(levelOf(product.id)).toEqual({ quantity: 4, reserved: 2 });

    await listInventoryItems({ query: product.sku, limit: 5 });
    expect(levelOf(product.id)).toEqual({ quantity: 4, reserved: 0 });
    expect(reservationStatus(order.id)).toBe("expired");
    expect(getOrder(order.id)?.status).toBe("expired");

    const rows = ledgerForOrder(order.id);
    expect(rows.map((row) => row.reason)).toEqual(["reservation", "reservation_expired"]);
    expect(rows[1]).toMatchObject({
      delta: 0,
      reserved_delta: -2,
      balance_after: 4,
      available_after: 4,
    });

    const replacement = createReservedOrder(product, 4);
    expect(levelOf(product.id)).toEqual({ quantity: 4, reserved: 4 });
    expect(reservationStatus(replacement.id)).toBe("active");
  });

  it("releases held stock when checkout fails or an order is cancelled", () => {
    const product = prepareReservationProduct(6);
    const failed = createReservedOrder(product, 2);
    expect(levelOf(product.id)).toEqual({ quantity: 6, reserved: 2 });
    setOrderStatus(failed.id, "failed", "checkout_session_failed");
    expect(getOrder(failed.id)?.status).toBe("failed");
    expect(reservationStatus(failed.id)).toBe("released");
    expect(levelOf(product.id)).toEqual({ quantity: 6, reserved: 0 });

    const cancelled = createReservedOrder(product, 3);
    setOrderStatus(cancelled.id, "cancelled", "customer_request");
    expect(levelOf(product.id)).toEqual({ quantity: 6, reserved: 0 });
    expect(reservationStatus(cancelled.id)).toBe("released");
    expect(ledgerForOrder(cancelled.id).map((row) => row.reason)).toEqual([
      "reservation",
      "reservation_released",
    ]);

    const full = createReservedOrder(product, 6);
    expect(levelOf(product.id)).toEqual({ quantity: 6, reserved: 6 });
    expect(reservationStatus(full.id)).toBe("active");
  });

  it("handles a late payment after expiry with an idempotent fallback sale", () => {
    const product = prepareReservationProduct(5);
    const past = new Date(Date.now() - 60 * 60_000);
    const order = createReservedOrder(product, 2, { now: past, ttlMinutes: 40 });
    setOrderStatus(order.id, "expired", "reservation_expired");
    expect(levelOf(product.id)).toEqual({ quantity: 5, reserved: 0 });
    expect(reservationStatus(order.id)).toBe("expired");

    const paymentRef = `cs_late_${order.id}`;
    const paid = markOrderPaid({
      orderId: order.id,
      provider: "stripe",
      providerRef: paymentRef,
      amount: order.subtotal,
      currency: order.currency,
    });
    expect(paid?.status).toBe("paid");
    expect(levelOf(product.id)).toEqual({ quantity: 3, reserved: 0 });
    const rows = ledgerForOrder(order.id);
    expect(rows.map((row) => row.reason)).toEqual([
      "reservation",
      "reservation_expired",
      "sale",
    ]);
    expect(rows[2]).toMatchObject({
      delta: -2,
      reserved_delta: 0,
      balance_after: 3,
      available_after: 3,
    });

    markOrderPaid({
      orderId: order.id,
      provider: "stripe",
      providerRef: paymentRef,
      amount: order.subtotal,
      currency: order.currency,
    });
    expect(levelOf(product.id)).toEqual({ quantity: 3, reserved: 0 });
    expect(ledgerForOrder(order.id)).toHaveLength(3);
  });

  it("prevents manual adjustments from cutting into reserved stock", () => {
    const product = prepareReservationProduct(5);
    const order = createReservedOrder(product, 3);
    expect(levelOf(product.id)).toEqual({ quantity: 5, reserved: 3 });

    expect(() =>
      adjustProductStock({
        productId: product.id,
        delta: -3,
        reason: "count correction",
        actor: "test",
      }),
    ).toThrow(/reserved/i);
    expect(levelOf(product.id)).toEqual({ quantity: 5, reserved: 3 });

    const adjusted = adjustProductStock({
      productId: product.id,
      delta: -2,
      reason: "count correction",
      actor: "test",
    });
    expect(adjusted).toEqual({ quantity: 3, reserved: 3, available: 0 });
    expect(reservationStatus(order.id)).toBe("active");
  });
});
