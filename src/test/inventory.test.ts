import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adjustProductStock,
  applyInventoryMovement,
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
import { openDb, transaction } from "@/lib/db.server";
import { cleanupTestDatabase, createTestDatabase, type TestDatabase } from "./db-helper";

let pg: TestDatabase | undefined;

const count = async (sql: string) => {
  const row = await openDb()
    .prepare(sql)
    .get<{ n: string }>();
  return Number(row?.n ?? 0);
};

beforeAll(async () => {
  pg = await createTestDatabase();
});

afterAll(async () => {
  await cleanupTestDatabase(pg);
});

describe("Postgres catalogue and inventory seeding", () => {
  it("seeds all priced products with categories and inventory levels", async () => {
    expect(await count("SELECT COUNT(*) AS n FROM products")).toBe(14420);
    expect(await count("SELECT COUNT(*) AS n FROM categories")).toBe(8);
    expect(await count("SELECT COUNT(*) AS n FROM inventory_levels")).toBe(14420);
    expect(await count("SELECT COUNT(*) AS n FROM inventory_levels WHERE quantity > 0")).toBe(4039);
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

  it("updates authoritative stock and records ledger balances", async () => {
    const db = openDb();
    const row = await db
      .prepare(
        "SELECT p.id, p.sku, l.quantity FROM products p JOIN inventory_levels l ON l.product_id = p.id WHERE p.sku = 'BLB0071'",
      )
      .get<{ id: string; sku: string; quantity: number }>();
    expect(Number(row!.quantity)).toBe(5);

    const { afterAdd, duplicate, duplicateRetry } = await transaction(db, async () => ({
      afterAdd: await applyInventoryMovement(db, {
        productId: row!.id,
        sku: row!.sku,
        delta: 3,
        reason: "manual_adjustment",
      }),
      duplicate: await applyInventoryMovement(db, {
        productId: row!.id,
        sku: row!.sku,
        delta: 1,
        reason: "manual_adjustment",
        idempotencyKey: "test-key-1",
      }),
      duplicateRetry: await applyInventoryMovement(db, {
        productId: row!.id,
        sku: row!.sku,
        delta: 1,
        reason: "manual_adjustment",
        idempotencyKey: "test-key-1",
      }),
    }));
    expect(afterAdd?.quantity).toBe(8);
    expect(duplicate?.quantity).toBe(9);
    expect(duplicateRetry?.quantity).toBe(9);

    const ledger = await db
      .prepare("SELECT balance_after FROM inventory_ledger WHERE product_id = ? ORDER BY seq ASC")
      .all<{ balance_after: number }>(row!.id);
    expect(Number(ledger.at(-1)?.balance_after)).toBe(9);

    await expect(
      adjustProductStock({
        productId: row!.id,
        delta: -100,
        reason: "bad adjustment",
        actor: "test",
      }),
    ).rejects.toThrow(/cannot go below zero/i);
    const unchanged = await db
      .prepare("SELECT quantity FROM inventory_levels WHERE product_id = ?")
      .get<{ quantity: number }>(row!.id);
    expect(Number(unchanged!.quantity)).toBe(9);

    const adjusted = await adjustProductStock({
      productId: row!.id,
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

const prepareReservationProduct = async (
  quantity: number,
  sku = "BLB0040",
): Promise<TestProduct> => {
  const db = openDb();
  const product = await db
    .prepare("SELECT id, sku, name FROM products WHERE sku = ?")
    .get<TestProduct>(sku);
  if (!product) throw new Error(`Missing product ${sku}`);
  await db.prepare("DELETE FROM inventory_reservations WHERE product_id = ?").run(product.id);
  await db.prepare("DELETE FROM inventory_ledger WHERE product_id = ?").run(product.id);
  await db
    .prepare(
      "UPDATE inventory_levels SET quantity = ?, reserved = 0, updated_at = ? WHERE product_id = ? AND warehouse = 'main'",
    )
    .run(quantity, new Date().toISOString(), product.id);
  return product;
};

const levelOf = async (productId: string) => {
  const row = await openDb()
    .prepare(
      "SELECT quantity, reserved FROM inventory_levels WHERE product_id = ? AND warehouse = 'main'",
    )
    .get<{ quantity: number; reserved: number }>(productId);
  return { quantity: Number(row!.quantity), reserved: Number(row!.reserved) };
};

const lineFor = (product: TestProduct, quantity: number): OrderLine => ({
  productId: product.id,
  sku: product.sku,
  name: product.name,
  options: {},
  unitAmount: 2500,
  quantity,
});

const createReservedOrder = async (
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

const ledgerForOrder = async (orderId: string) =>
  openDb()
    .prepare(
      "SELECT delta, reserved_delta, balance_after, available_after, reason FROM inventory_ledger WHERE order_id = ? ORDER BY seq ASC",
    )
    .all<{
      delta: number;
      reserved_delta: number;
      balance_after: number;
      available_after: number;
      reason: string;
    }>(orderId);

const reservationStatus = async (orderId: string) => {
  const row = await openDb()
    .prepare("SELECT status FROM inventory_reservations WHERE order_id = ?")
    .get<{ status: string }>(orderId);
  return row?.status;
};

describe("stock reservations and oversell protection", () => {
  it("reserves atomically and rolls back the whole order when stock is short", async () => {
    const product = await prepareReservationProduct(3);
    const now = new Date("2026-12-22T10:00:00.000Z");
    const first = await createReservedOrder(product, 2, { now });
    expect(await levelOf(product.id)).toEqual({ quantity: 3, reserved: 2 });

    const ordersBefore = await count("SELECT COUNT(*) AS n FROM orders");
    const reservationsBefore = await count("SELECT COUNT(*) AS n FROM inventory_reservations");
    await expect(createReservedOrder(product, 2, { now })).rejects.toThrow(/Only 1 of/);
    expect(await count("SELECT COUNT(*) AS n FROM orders")).toBe(ordersBefore);
    expect(await count("SELECT COUNT(*) AS n FROM inventory_reservations")).toBe(reservationsBefore);
    expect(await levelOf(product.id)).toEqual({ quantity: 3, reserved: 2 });

    const finalOrder = await createReservedOrder(product, 1, { now });
    expect(await levelOf(product.id)).toEqual({ quantity: 3, reserved: 3 });
    expect(await reservationStatus(first.id)).toBe("active");
    expect(await reservationStatus(finalOrder.id)).toBe("active");

    const available = await prepareReservationProduct(2, "TCV0059");
    const other = await prepareReservationProduct(0, "BLB0071");
    const beforeMixed = await count("SELECT COUNT(*) AS n FROM orders");
    await expect(
      createReservedOrder([lineFor(available, 1), lineFor(other, 1)], 0),
    ).rejects.toThrow(/out of stock/i);
    expect(await count("SELECT COUNT(*) AS n FROM orders")).toBe(beforeMixed);
    expect(await levelOf(available.id)).toEqual({ quantity: 2, reserved: 0 });
    expect(await levelOf(other.id)).toEqual({ quantity: 0, reserved: 0 });
    expect(await levelOf(product.id)).toEqual({ quantity: 3, reserved: 3 });
  });

  it("commits the reservation on payment exactly once and records balanced ledger rows", async () => {
    const product = await prepareReservationProduct(5);
    const order = await createReservedOrder(product, 3);
    expect(await levelOf(product.id)).toEqual({ quantity: 5, reserved: 3 });

    const paymentRef = `cs_reserved_${order.id}`;
    const paid = await markOrderPaid({
      orderId: order.id,
      provider: "stripe",
      providerRef: paymentRef,
      amount: order.subtotal,
      currency: order.currency,
    });
    expect(paid?.status).toBe("paid");
    expect(await levelOf(product.id)).toEqual({ quantity: 2, reserved: 0 });
    expect(await reservationStatus(order.id)).toBe("committed");

    const rows = await ledgerForOrder(order.id);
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

    const retried = await markOrderPaid({
      orderId: order.id,
      provider: "stripe",
      providerRef: paymentRef,
      amount: order.subtotal,
      currency: order.currency,
    });
    expect(retried?.status).toBe("paid");
    expect(await levelOf(product.id)).toEqual({ quantity: 2, reserved: 0 });
    expect(await ledgerForOrder(order.id)).toHaveLength(2);
  });

  it("expires stale reservations on the next stock read and restores availability", async () => {
    const product = await prepareReservationProduct(4);
    const past = new Date(Date.now() - 50 * 60_000);
    const order = await createReservedOrder(product, 2, { now: past, ttlMinutes: 40 });
    expect(await levelOf(product.id)).toEqual({ quantity: 4, reserved: 2 });

    await listInventoryItems({ query: product.sku, limit: 5 });
    expect(await levelOf(product.id)).toEqual({ quantity: 4, reserved: 0 });
    expect(await reservationStatus(order.id)).toBe("expired");
    expect((await getOrder(order.id))?.status).toBe("expired");

    const rows = await ledgerForOrder(order.id);
    expect(rows.map((row) => row.reason)).toEqual(["reservation", "reservation_expired"]);
    expect(rows[1]).toMatchObject({
      delta: 0,
      reserved_delta: -2,
      balance_after: 4,
      available_after: 4,
    });

    const replacement = await createReservedOrder(product, 4);
    expect(await levelOf(product.id)).toEqual({ quantity: 4, reserved: 4 });
    expect(await reservationStatus(replacement.id)).toBe("active");
  });

  it("releases held stock when checkout fails or an order is cancelled", async () => {
    const product = await prepareReservationProduct(6);
    const failed = await createReservedOrder(product, 2);
    expect(await levelOf(product.id)).toEqual({ quantity: 6, reserved: 2 });
    await setOrderStatus(failed.id, "failed", "checkout_session_failed");
    expect((await getOrder(failed.id))?.status).toBe("failed");
    expect(await reservationStatus(failed.id)).toBe("released");
    expect(await levelOf(product.id)).toEqual({ quantity: 6, reserved: 0 });

    const cancelled = await createReservedOrder(product, 3);
    await setOrderStatus(cancelled.id, "cancelled", "customer_request");
    expect(await levelOf(product.id)).toEqual({ quantity: 6, reserved: 0 });
    expect(await reservationStatus(cancelled.id)).toBe("released");
    expect((await ledgerForOrder(cancelled.id)).map((row) => row.reason)).toEqual([
      "reservation",
      "reservation_released",
    ]);

    const full = await createReservedOrder(product, 6);
    expect(await levelOf(product.id)).toEqual({ quantity: 6, reserved: 6 });
    expect(await reservationStatus(full.id)).toBe("active");
  });

  it("handles a late payment after expiry with an idempotent fallback sale", async () => {
    const product = await prepareReservationProduct(5);
    const past = new Date(Date.now() - 60 * 60_000);
    const order = await createReservedOrder(product, 2, { now: past, ttlMinutes: 40 });
    await setOrderStatus(order.id, "expired", "reservation_expired");
    expect(await levelOf(product.id)).toEqual({ quantity: 5, reserved: 0 });
    expect(await reservationStatus(order.id)).toBe("expired");

    const paymentRef = `cs_late_${order.id}`;
    const paid = await markOrderPaid({
      orderId: order.id,
      provider: "stripe",
      providerRef: paymentRef,
      amount: order.subtotal,
      currency: order.currency,
    });
    expect(paid?.status).toBe("paid");
    expect(await levelOf(product.id)).toEqual({ quantity: 3, reserved: 0 });
    const rows = await ledgerForOrder(order.id);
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

    await markOrderPaid({
      orderId: order.id,
      provider: "stripe",
      providerRef: paymentRef,
      amount: order.subtotal,
      currency: order.currency,
    });
    expect(await levelOf(product.id)).toEqual({ quantity: 3, reserved: 0 });
    expect(await ledgerForOrder(order.id)).toHaveLength(3);
  });

  it("prevents manual adjustments from cutting into reserved stock", async () => {
    const product = await prepareReservationProduct(5);
    const order = await createReservedOrder(product, 3);
    expect(await levelOf(product.id)).toEqual({ quantity: 5, reserved: 3 });

    await expect(
      adjustProductStock({
        productId: product.id,
        delta: -3,
        reason: "count correction",
        actor: "test",
      }),
    ).rejects.toThrow(/reserved/i);
    expect(await levelOf(product.id)).toEqual({ quantity: 5, reserved: 3 });

    const adjusted = await adjustProductStock({
      productId: product.id,
      delta: -2,
      reason: "count correction",
      actor: "test",
    });
    expect(adjusted).toEqual({ quantity: 3, reserved: 3, available: 0 });
    expect(await reservationStatus(order.id)).toBe("active");
  });
});
