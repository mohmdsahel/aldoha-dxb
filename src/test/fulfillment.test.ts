import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDatabase, openDb } from "@/lib/db.server";
import { buildFulfillmentSummary, normalizeOptions, orderLineKey } from "@/lib/fulfillment";
import {
  cancelOrderWithRestock,
  cancelShipment,
  createShipment,
  getOrderShipmentState,
  listShipments,
  markShipmentDelivered,
  markShipmentShipped,
} from "@/lib/fulfillment.server";
import { listOrderEvents } from "@/lib/order-events.server";
import {
  createOrder,
  getOrder,
  markOrderPaid,
  setOrderStatus,
  type OrderLine,
} from "@/lib/orders.server";
import { saveTaxSettings } from "@/lib/pricing.server";

let dir = "";
let product: { id: string; sku: string; name: string };

const count = (sql: string, ...params: Array<string | number>) =>
  Number(
    (
      openDb()
        .prepare(sql)
        .get(...params) as { n: number }
    ).n,
  );

const stockForProduct = () =>
  Number(
    (
      openDb()
        .prepare(
          "SELECT quantity FROM inventory_levels WHERE product_id = ? AND warehouse = 'main'",
        )
        .get(product.id) as { quantity: number } | undefined
    )?.quantity ?? 0,
  );

const outboxRows = (orderId: string) =>
  openDb()
    .prepare(
      "SELECT template, dedupe_key, status, to_email FROM email_outbox WHERE order_id = ? ORDER BY rowid",
    )
    .all(orderId) as Array<{
    template: string;
    dedupe_key: string;
    status: string;
    to_email: string;
  }>;

const createPaidOrder = (options: { quantity?: number; email?: string } = {}) => {
  const quantity = options.quantity ?? 1;
  const subtotal = 5000 * quantity;
  const total = subtotal + 2500;
  const line: OrderLine = {
    productId: product.id,
    sku: product.sku,
    name: product.name,
    options: { Color: "Black" },
    unitAmount: 5000,
    quantity,
  };
  const order = createOrder({
    customer: {
      name: "Fulfillment Buyer",
      email: options.email ?? `buyer-${Math.random().toString(36).slice(2)}@example.com`,
      phone: "+971501234567",
      address: "123 Test Street, Deira",
      city: "Dubai",
      country: "United Arab Emirates",
      emirate: "Dubai",
      notes: "Call on arrival",
    },
    lines: [line],
    subtotal,
    discount: 0,
    shippingRateId: "rate-standard",
    shippingName: "Standard delivery",
    shippingAmount: 2500,
    taxRateBp: 0,
    taxAmount: 0,
    taxInclusive: false,
    taxableAmount: subtotal,
    currency: "AED",
    paymentMode: "stripe",
  });
  const providerRef = `cs_test_${order.id}`;
  const paid = markOrderPaid({
    orderId: order.id,
    provider: "stripe",
    providerRef,
    paymentIntentId: `pi_test_${order.id}`,
    amount: total,
    currency: "aed",
  });
  return { order: paid ?? order, total, line };
};

const jsonResponse = (body: unknown, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  }) as unknown as Response;

const stubStripeRefund = () => {
  process.env["STRIPE_SECRET_KEY"] = "sk_test_phase4";
  const calls: Array<{ url: string; body: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = String(init?.body ?? "");
      calls.push({ url, body });
      if (url === "https://api.stripe.com/v1/refunds") {
        const params = new URLSearchParams(body);
        return jsonResponse({
          id: `re_test_${calls.length}`,
          status: "succeeded",
          amount: Number(params.get("amount") ?? 0),
          currency: "aed",
          payment_intent: params.get("payment_intent"),
        });
      }
      return jsonResponse({ error: { message: "unexpected request" } }, 404);
    }),
  );
  return calls;
};

beforeAll(() => {
  closeDatabase();
  dir = mkdtempSync(join(tmpdir(), "aldoha-fulfillment-"));
  process.env["ORDERS_DB_PATH"] = join(dir, "fulfillment.sqlite");
  const db = openDb();
  const row = db.prepare("SELECT id, sku, name FROM products LIMIT 1").get() as
    { id: string; sku: string; name: string } | undefined;
  if (!row) throw new Error("Expected seeded products");
  product = row;
  saveTaxSettings(
    {
      vatEnabled: true,
      vatRateBp: 500,
      pricesIncludeVat: true,
      sellerName: "Al Doha General Trading LLC",
      sellerTrn: "100000000000003",
      sellerAddress: "Office 123, 1st Floor, Al Corniche, Deira, Dubai, UAE",
      sellerEmail: "billing@aldohageneral.ae",
      sellerPhone: "+971 50 123 4567",
    },
    "test",
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env["STRIPE_SECRET_KEY"];
});

afterAll(() => {
  closeDatabase();
  delete process.env["ORDERS_DB_PATH"];
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("fulfillment summary helpers", () => {
  it("normalizes option order and line keys", () => {
    expect(normalizeOptions({ Size: "L", Color: "Black", Empty: "  " })).toEqual({
      Color: "Black",
      Size: "L",
    });
    expect(orderLineKey({ productId: "p1", options: { Size: "L", Color: "Black" } })).toBe(
      orderLineKey({ productId: "p1", options: { Color: "Black", Size: "L" } }),
    );
  });

  it("ignores cancelled shipments and reports partial allocations", () => {
    const lines = [{ productId: "p1", name: "Mat", quantity: 3, options: { Size: "L" } }];
    const key = orderLineKey(lines[0]!);
    const summary = buildFulfillmentSummary(lines, [
      { status: "shipped", items: [{ lineIndex: 0, lineKey: key, quantity: 1 }] },
      { status: "pending", items: [{ lineIndex: 0, lineKey: key, quantity: 1 }] },
      { status: "cancelled", items: [{ lineIndex: 0, lineKey: key, quantity: 1 }] },
    ]);
    expect(summary.status).toBe("partially_fulfilled");
    expect(summary.totalOrdered).toBe(3);
    expect(summary.totalShipped).toBe(1);
    expect(summary.totalPending).toBe(1);
    expect(summary.totalRemaining).toBe(1);
    expect(summary.allShipped).toBe(false);
  });
});

describe("shipment lifecycle", () => {
  it("partially fulfills, auto-fulfills when complete and sends deduped emails", () => {
    const { order } = createPaidOrder({ quantity: 3 });

    const first = createShipment({
      orderId: order.id,
      items: [{ lineIndex: 0, quantity: 1 }],
      carrier: "DHL",
      service: "Express",
      trackingNumber: "TRK-1",
      trackingUrl: "https://track.example/TRK-1",
      actor: "user:warehouse",
    });
    expect(first.status).toBe("shipped");
    expect(first.reference).toMatch(/^SHP-\d{8}-[A-Z0-9]{6}$/);
    expect(first.items).toHaveLength(1);
    expect(first.items[0]?.quantity).toBe(1);
    expect(first.shippedAt).not.toBeNull();

    const afterFirst = getOrder(order.id)!;
    expect(afterFirst.status).toBe("paid");
    const stateAfterFirst = getOrderShipmentState(afterFirst);
    expect(stateAfterFirst.summary.status).toBe("partially_fulfilled");
    expect(stateAfterFirst.summary.totalShipped).toBe(1);
    expect(stateAfterFirst.summary.totalRemaining).toBe(2);
    expect(stateAfterFirst.shipments).toHaveLength(1);

    let emails = outboxRows(order.id);
    expect(emails.filter((row) => row.template === "order-confirmation")).toHaveLength(1);
    expect(emails.filter((row) => row.template === "shipment-shipped")).toHaveLength(1);
    expect(emails.map((row) => row.dedupe_key)).toContain(`shipment-shipped:${first.id}`);

    const delivered = markShipmentDelivered(first.id, { actor: "user:warehouse" });
    expect(delivered.status).toBe("delivered");
    expect(delivered.deliveredAt).not.toBeNull();
    const deliveredAgain = markShipmentDelivered(first.id, { actor: "user:warehouse" });
    expect(deliveredAgain.status).toBe("delivered");
    expect(
      listOrderEvents(order.id).filter((event) => event.type === "shipment_delivered"),
    ).toHaveLength(1);
    emails = outboxRows(order.id);
    expect(emails.filter((row) => row.template === "shipment-delivered")).toHaveLength(1);

    const second = createShipment({
      orderId: order.id,
      items: [{ lineIndex: 0, quantity: 2 }],
      carrier: "DHL",
      actor: "user:warehouse",
    });
    expect(second.status).toBe("shipped");

    const fulfilled = getOrder(order.id)!;
    expect(fulfilled.status).toBe("fulfilled");
    const flag = openDb()
      .prepare("SELECT fulfilled_by_shipments FROM orders WHERE id = ?")
      .get(order.id) as { fulfilled_by_shipments: number };
    expect(Number(flag.fulfilled_by_shipments)).toBe(1);
    expect(getOrderShipmentState(fulfilled).summary.status).toBe("fulfilled");
    expect(getOrderShipmentState(fulfilled).summary.totalRemaining).toBe(0);
    expect(listOrderEvents(order.id).some((event) => event.type === "order_fulfilled")).toBe(true);
    expect(outboxRows(order.id).filter((row) => row.template === "shipment-shipped")).toHaveLength(
      2,
    );
  });

  it("supports pending shipments that are dispatched later", () => {
    const { order } = createPaidOrder({ quantity: 2 });

    const pending = createShipment({
      orderId: order.id,
      items: [{ lineIndex: 0, quantity: 1 }],
      carrier: "Aramex",
      status: "pending",
      actor: "user:warehouse",
    });
    expect(pending.status).toBe("pending");
    expect(pending.shippedAt).toBeNull();
    expect(outboxRows(order.id).some((row) => row.template === "shipment-shipped")).toBe(false);
    expect(() => markShipmentDelivered(pending.id, { actor: "user:warehouse" })).toThrow(
      /Mark the shipment as shipped/,
    );

    const shipped = markShipmentShipped(pending.id, {
      trackingNumber: "ARX-9",
      trackingUrl: "https://track.aramex.example/ARX-9",
      actor: "user:warehouse",
    });
    expect(shipped.status).toBe("shipped");
    expect(shipped.trackingNumber).toBe("ARX-9");
    expect(shipped.shippedAt).not.toBeNull();
    expect(getOrder(order.id)!.status).toBe("paid");
    expect(outboxRows(order.id).some((row) => row.template === "shipment-shipped")).toBe(true);
    expect(() => markShipmentShipped(pending.id, { actor: "user:warehouse" })).toThrow(
      /Only pending shipments/,
    );
  });

  it("rejects invalid or excessive shipment requests", () => {
    const { order } = createPaidOrder({ quantity: 2 });
    const common = {
      orderId: order.id,
      carrier: "DHL",
      actor: "user:warehouse",
    };
    expect(() => createShipment({ ...common, items: [{ lineIndex: 0, quantity: 3 }] })).toThrow(
      /Only 2 .* remaining to ship/,
    );
    expect(() => createShipment({ ...common, items: [{ lineIndex: 0, quantity: 0 }] })).toThrow(
      /at least 1/,
    );
    expect(() =>
      createShipment({
        ...common,
        items: [
          { lineIndex: 0, quantity: 1 },
          { lineIndex: 0, quantity: 1 },
        ],
      }),
    ).toThrow(/Duplicate shipment line/);
    expect(() => createShipment({ ...common, items: [{ lineIndex: 5, quantity: 1 }] })).toThrow(
      /not part of this order/,
    );
    expect(() =>
      createShipment({
        ...common,
        items: [{ lineIndex: 0, quantity: 1 }],
        trackingUrl: "javascript:alert(1)",
      }),
    ).toThrow(/valid http\(s\) link/);
    expect(() => createShipment({ ...common, items: [] })).toThrow(/Select at least one item/);

    const unpaid = createOrder({
      customer: {
        name: "Unpaid Buyer",
        email: "unpaid@example.com",
        phone: "+971500000000",
        address: "1 Street",
        city: "Dubai",
        country: "United Arab Emirates",
        emirate: "Dubai",
        notes: "",
      },
      lines: [
        {
          productId: product.id,
          sku: product.sku,
          name: product.name,
          options: {},
          unitAmount: 5000,
          quantity: 1,
        },
      ],
      subtotal: 5000,
      shippingAmount: 0,
      currency: "AED",
      paymentMode: "stripe",
    });
    expect(() =>
      createShipment({
        orderId: unpaid.id,
        items: [{ lineIndex: 0, quantity: 1 }],
        carrier: "DHL",
        actor: "user:warehouse",
      }),
    ).toThrow(/Only paid orders can be fulfilled/);
  });

  it("reopens auto-fulfilled orders when a shipment is cancelled", () => {
    const { order } = createPaidOrder({ quantity: 1 });
    const shipment = createShipment({
      orderId: order.id,
      items: [{ lineIndex: 0, quantity: 1 }],
      carrier: "DHL",
      actor: "user:warehouse",
    });
    expect(getOrder(order.id)!.status).toBe("fulfilled");

    const cancelled = cancelShipment(shipment.id, {
      reason: "Parcel lost in transit",
      actor: "user:manager",
    });
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.cancelReason).toBe("Parcel lost in transit");

    const reopened = getOrder(order.id)!;
    expect(reopened.status).toBe("paid");
    const flag = openDb()
      .prepare("SELECT fulfilled_by_shipments FROM orders WHERE id = ?")
      .get(order.id) as { fulfilled_by_shipments: number };
    expect(Number(flag.fulfilled_by_shipments)).toBe(0);
    const events = listOrderEvents(order.id);
    expect(events.some((event) => event.type === "shipment_cancelled")).toBe(true);
    expect(
      events.some((event) => event.type === "status_paid" && event.title === "Order reopened"),
    ).toBe(true);

    const again = cancelShipment(shipment.id, { reason: "Duplicate", actor: "user:manager" });
    expect(again.status).toBe("cancelled");
    expect(again.cancelReason).toBe("Parcel lost in transit");
    expect(listShipments({ orderId: order.id })).toHaveLength(1);
  });

  it("keeps manually fulfilled orders fulfilled and protects delivered shipments", () => {
    const { order } = createPaidOrder({ quantity: 1 });
    setOrderStatus(order.id, "fulfilled", "Manual fulfilment", { actor: "user:admin" });
    const shipment = createShipment({
      orderId: order.id,
      items: [{ lineIndex: 0, quantity: 1 }],
      carrier: "DHL",
      actor: "user:warehouse",
    });
    cancelShipment(shipment.id, { reason: "Wrong courier", actor: "user:admin" });
    expect(getOrder(order.id)!.status).toBe("fulfilled");

    const second = createPaidOrder({ quantity: 1 });
    const deliveredShipment = createShipment({
      orderId: second.order.id,
      items: [{ lineIndex: 0, quantity: 1 }],
      carrier: "DHL",
      actor: "user:warehouse",
    });
    markShipmentDelivered(deliveredShipment.id, { actor: "user:warehouse" });
    expect(() =>
      cancelShipment(deliveredShipment.id, { reason: "Too late", actor: "user:admin" }),
    ).toThrow(/Delivered shipments cannot be cancelled/);
  });
});

describe("order cancellation and restock", () => {
  it("cancels unpaid orders without issuing a refund", async () => {
    const order = createOrder({
      customer: {
        name: "Pending Buyer",
        email: "pending@example.com",
        phone: "+971500000000",
        address: "1 Street",
        city: "Dubai",
        country: "United Arab Emirates",
        emirate: "Dubai",
        notes: "",
      },
      lines: [
        {
          productId: product.id,
          sku: product.sku,
          name: product.name,
          options: {},
          unitAmount: 5000,
          quantity: 1,
        },
      ],
      subtotal: 5000,
      shippingAmount: 0,
      currency: "AED",
      paymentMode: "stripe",
    });
    const result = await cancelOrderWithRestock({
      orderId: order.id,
      reason: "Customer changed their mind",
      actor: "user:admin",
    });
    expect(result.order.status).toBe("cancelled");
    expect(result.refund).toBeNull();
    expect(result.restockedQuantity).toBe(0);
    expect(result.cancelledShipments).toBe(0);
    const events = listOrderEvents(order.id);
    expect(
      events.some(
        (event) => event.type === "status_cancelled" && event.title === "Order cancelled",
      ),
    ).toBe(true);
    await expect(
      cancelOrderWithRestock({ orderId: order.id, reason: "Again", actor: "user:admin" }),
    ).rejects.toThrow(/already cancelled/);
  });

  it("requires Stripe before refunding a paid order", async () => {
    const { order } = createPaidOrder({ quantity: 1 });
    await expect(
      cancelOrderWithRestock({ orderId: order.id, reason: "No provider", actor: "user:admin" }),
    ).rejects.toThrow(/Stripe to be configured/);
    expect(getOrder(order.id)!.status).toBe("paid");
  });

  it("refunds, cancels shipments, restocks and notifies on paid order cancellation", async () => {
    const calls = stubStripeRefund();
    const { order, total } = createPaidOrder({ quantity: 2 });
    const stockBefore = stockForProduct();
    const pending = createShipment({
      orderId: order.id,
      items: [{ lineIndex: 0, quantity: 1 }],
      carrier: "DHL",
      status: "pending",
      actor: "user:warehouse",
    });
    const shipped = createShipment({
      orderId: order.id,
      items: [{ lineIndex: 0, quantity: 1 }],
      carrier: "DHL",
      actor: "user:warehouse",
    });
    expect(pending.status).toBe("pending");
    expect(shipped.status).toBe("shipped");

    const result = await cancelOrderWithRestock({
      orderId: order.id,
      reason: "Customer requested cancellation",
      actor: "user:admin",
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.stripe.com/v1/refunds");
    const params = new URLSearchParams(calls[0]?.body ?? "");
    expect(params.get("payment_intent")).toBe(`pi_test_${order.id}`);
    expect(params.get("amount")).toBe(String(total));

    expect(result.order.status).toBe("cancelled");
    expect(result.cancelledShipments).toBe(2);
    expect(result.restockedQuantity).toBe(2);
    expect(result.refund).not.toBeNull();
    expect(result.refund?.status).toBe("succeeded");
    expect(result.refund?.amount).toBe(total);
    expect(stockForProduct()).toBe(stockBefore + 2);

    const shipments = listShipments({ orderId: order.id });
    expect(shipments.every((shipment) => shipment.status === "cancelled")).toBe(true);
    expect(shipments.every((shipment) => shipment.cancelReason.startsWith("Order cancelled"))).toBe(
      true,
    );

    const events = listOrderEvents(order.id);
    expect(events.some((event) => event.type === "refund_issued")).toBe(true);
    expect(events.some((event) => event.type === "order_cancelled")).toBe(true);
    expect(events.filter((event) => event.type === "shipment_cancelled")).toHaveLength(2);

    const templates = outboxRows(order.id).map((row) => row.template);
    expect(templates).toContain("refund-issued");
    expect(templates).toContain("order-cancelled");
    expect(count("SELECT COUNT(*) AS n FROM credit_notes WHERE order_id = ?", order.id)).toBe(1);

    await expect(
      cancelOrderWithRestock({ orderId: order.id, reason: "Again", actor: "user:admin" }),
    ).rejects.toThrow(/already cancelled/);
    expect(stockForProduct()).toBe(stockBefore + 2);
  });

  it("skips restocking when requested", async () => {
    stubStripeRefund();
    const { order } = createPaidOrder({ quantity: 1 });
    const stockBefore = stockForProduct();
    const result = await cancelOrderWithRestock({
      orderId: order.id,
      reason: "Damaged in warehouse",
      restock: false,
      actor: "user:admin",
    });
    expect(result.order.status).toBe("cancelled");
    expect(result.restockedQuantity).toBe(0);
    expect(stockForProduct()).toBe(stockBefore);
  });
});
