import { randomUUID } from "node:crypto";
import { closeDatabase, getDb, nowIso, openDb, transaction } from "./db.server";

export { closeDatabase };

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

export type OrderStatus =
  | "pending"
  | "paid"
  | "failed"
  | "expired"
  | "cancelled"
  | "fulfilled"
  | "refunded"
  | "partially_refunded"
  | "disputed";

export type Order = {
  id: string;
  reference: string;
  createdAt: string;
  updatedAt: string;
  status: OrderStatus;
  paymentMode: "stripe" | "demo";
  paymentRef: string | null;
  paymentIntentId: string | null;
  currency: string;
  subtotal: number; // minor unit (fils), before discount
  discount: number; // minor unit (fils)
  promoCode: string | null;
  promoName: string | null;
  userId: string | null;
  ip: string | null;
  customer: OrderCustomer;
  lines: OrderLine[];
};

export type NewOrderInput = {
  customer: OrderCustomer;
  lines: OrderLine[];
  subtotal: number;
  currency: string;
  paymentMode: Order["paymentMode"];
  discount?: number | undefined;
  promoCode?: string | null | undefined;
  promoName?: string | null | undefined;
  userId?: string | null | undefined;
  ip?: string | null | undefined;
};

export type OrderStatusView = {
  reference: string;
  status: OrderStatus;
  currency: string;
  subtotal: number;
};

type Row = Record<string, unknown>;

export const orderTotal = (order: Pick<Order, "subtotal" | "discount">) =>
  Math.max(0, order.subtotal - order.discount);

// Human-readable, sortable reference: AD-20261215-4F7K2A
const buildReference = () => {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase();
  return `AD-${stamp}-${suffix}`;
};

const rowToOrder = (row: Row): Order => {
  const typed = row as unknown as {
    id: string;
    reference: string;
    created_at: string;
    updated_at: string | null;
    status: string;
    payment_mode: string;
    payment_ref: string | null;
    payment_intent: string | null;
    currency: string;
    subtotal: number;
    discount: number | null;
    promo_code: string | null;
    promo_name: string | null;
    user_id: string | null;
    ip: string | null;
    customer: string;
    lines: string;
  };
  return {
    id: typed.id,
    reference: typed.reference,
    createdAt: typed.created_at,
    updatedAt: typed.updated_at || typed.created_at,
    status: typed.status as OrderStatus,
    paymentMode: typed.payment_mode as Order["paymentMode"],
    paymentRef: typed.payment_ref,
    paymentIntentId: typed.payment_intent,
    currency: typed.currency,
    subtotal: Number(typed.subtotal),
    discount: Number(typed.discount ?? 0),
    promoCode: typed.promo_code,
    promoName: typed.promo_name,
    userId: typed.user_id,
    ip: typed.ip,
    customer: JSON.parse(typed.customer) as OrderCustomer,
    lines: JSON.parse(typed.lines) as OrderLine[],
  };
};

export const recordAudit = (input: {
  actor: string;
  action: string;
  entity: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
}) => {
  const db = openDb();
  db.prepare(
    `INSERT INTO audit_logs (id, actor, action, entity, entity_id, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    randomUUID(),
    input.actor,
    input.action,
    input.entity,
    input.entityId ?? null,
    input.details ? JSON.stringify(input.details) : null,
    nowIso(),
  );
};

export const createOrder = (input: NewOrderInput): Order => {
  const db = openDb();
  const createdAt = nowIso();
  const order: Order = {
    customer: input.customer,
    lines: input.lines,
    subtotal: input.subtotal,
    currency: input.currency,
    paymentMode: input.paymentMode,
    discount: input.discount ?? 0,
    promoCode: input.promoCode ?? null,
    promoName: input.promoName ?? null,
    userId: input.userId ?? null,
    ip: input.ip ?? null,
    id: randomUUID(),
    reference: buildReference(),
    createdAt,
    updatedAt: createdAt,
    status: "pending",
    paymentRef: null,
    paymentIntentId: null,
  };

  db.prepare(
    `INSERT INTO orders
      (id, reference, created_at, updated_at, status, payment_mode, payment_ref, payment_intent, currency, subtotal, discount, promo_code, promo_name, user_id, ip, customer, lines)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    order.id,
    order.reference,
    order.createdAt,
    order.updatedAt,
    order.status,
    order.paymentMode,
    order.paymentRef,
    order.paymentIntentId,
    order.currency,
    order.subtotal,
    order.discount,
    order.promoCode,
    order.promoName,
    order.userId,
    order.ip,
    JSON.stringify(order.customer),
    JSON.stringify(order.lines),
  );

  recordAudit({
    actor: order.userId ? `user:${order.userId}` : "system",
    action: "order.created",
    entity: "order",
    entityId: order.id,
    details: {
      reference: order.reference,
      total: orderTotal(order),
      subtotal: order.subtotal,
      discount: order.discount,
      currency: order.currency,
    },
  });

  return order;
};

export const getOrder = (id: string): Order | null => {
  const row = openDb().prepare("SELECT * FROM orders WHERE id = ?").get(id) as Row | undefined;
  return row ? rowToOrder(row) : null;
};

export const getOrderByReference = (reference: string): Order | null => {
  const row = openDb()
    .prepare("SELECT * FROM orders WHERE reference = ?")
    .get(reference) as Row | undefined;
  return row ? rowToOrder(row) : null;
};

export const getOrderByPaymentRef = (paymentRef: string): Order | null => {
  const row = openDb()
    .prepare("SELECT * FROM orders WHERE payment_ref = ? ORDER BY created_at DESC LIMIT 1")
    .get(paymentRef) as Row | undefined;
  return row ? rowToOrder(row) : null;
};

export const setOrderPaymentRef = (id: string, paymentRef: string): void => {
  openDb()
    .prepare("UPDATE orders SET payment_ref = ?, updated_at = ? WHERE id = ?")
    .run(paymentRef, nowIso(), id);
};

export const setOrderStatus = (id: string, status: OrderStatus, reason?: string): Order | null => {
  const db = openDb();
  db.prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?").run(
    status,
    nowIso(),
    id,
  );
  recordAudit({
    actor: "system",
    action: `order.status.${status}`,
    entity: "order",
    entityId: id,
    details: reason ? { reason } : {},
  });
  return getOrder(id);
};

export const listOrders = (options?: {
  status?: OrderStatus | undefined;
  email?: string | undefined;
  userId?: string | undefined;
  limit?: number | undefined;
}): Order[] => {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (options?.status) {
    where.push("status = ?");
    params.push(options.status);
  }
  if (options?.email) {
    where.push("LOWER(json_extract(customer, '$.email')) = ?");
    params.push(options.email.toLowerCase());
  }
  if (options?.userId) {
    where.push("(user_id = ? OR LOWER(json_extract(customer, '$.email')) = (SELECT email FROM users WHERE id = ?))");
    params.push(options.userId, options.userId);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const limit = Math.min(Math.max(options?.limit ?? 200, 1), 1000);
  const rows = openDb()
    .prepare(`SELECT * FROM orders ${clause} ORDER BY created_at DESC LIMIT ?`)
    .all(...params, limit) as Row[];
  return rows.map(rowToOrder);
};

const parseRow = (row: Row) => rowToOrder(row);

export const countRecentOrdersByEmail = (email: string, sinceIso: string): number => {
  const row = openDb()
    .prepare(
      "SELECT COUNT(*) AS n FROM orders WHERE LOWER(json_extract(customer, '$.email')) = ? AND created_at >= ?",
    )
    .get(email.toLowerCase(), sinceIso) as { n: number };
  return Number(row.n);
};

export const countRecentOrdersByIp = (ip: string, sinceIso: string): number => {
  if (!ip) return 0;
  const row = openDb()
    .prepare("SELECT COUNT(*) AS n FROM orders WHERE ip = ? AND created_at >= ?")
    .get(ip, sinceIso) as { n: number };
  return Number(row.n);
};

/**
 * Transitions a pending order to paid exactly once and records the payment in
 * the ledger. Safe to call repeatedly from webhook retries and reconciliation.
 */
export const markOrderPaid = (input: {
  orderId: string;
  provider: "stripe" | "demo";
  providerRef: string;
  paymentIntentId?: string | null;
  amount?: number;
  currency?: string;
}): Order | null => {
  const db = openDb();
  return transaction(db, () => {
    const order = getOrder(input.orderId);
    if (!order) return null;

    const expected = orderTotal(order);
    const amount = input.amount ?? expected;
    const currency = (input.currency ?? order.currency).toUpperCase();
    if (amount < expected) {
      throw new Error("Paid amount is lower than the order total");
    }

    const existingPayment = db
      .prepare("SELECT id FROM payments WHERE provider_ref = ?")
      .get(input.providerRef) as { id: string } | undefined;

    if (order.status === "paid" || existingPayment) {
      return order;
    }
    if (order.status !== "pending") {
      return order;
    }

    const timestamp = nowIso();
    db.prepare(
      "UPDATE orders SET status = 'paid', payment_intent = COALESCE(?, payment_intent), updated_at = ? WHERE id = ?",
    ).run(input.paymentIntentId ?? null, timestamp, order.id);

    db.prepare(
      `INSERT INTO payments (id, order_id, provider, provider_ref, amount, currency, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      order.id,
      input.provider,
      input.providerRef,
      amount,
      currency,
      "succeeded",
      timestamp,
    );

    const insertInventory = db.prepare(
      `INSERT INTO inventory_logs (id, product_id, sku, delta, reason, order_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const line of order.lines) {
      insertInventory.run(
        randomUUID(),
        line.productId,
        line.sku,
        -line.quantity,
        "sale",
        order.id,
        timestamp,
      );
    }

    if (order.userId) {
      const points = Math.floor(expected / 100);
      if (points > 0) {
        db.prepare(
          `INSERT INTO loyalty_ledger (id, user_id, order_id, delta, reason, created_at)
           VALUES (?, ?, ?, ?, 'order_earned', ?)`,
        ).run(randomUUID(), order.userId, order.id, points, timestamp);
      }
    }

    recordAudit({
      actor: "payment-webhook",
      action: "order.paid",
      entity: "order",
      entityId: order.id,
      details: {
        provider: input.provider,
        providerRef: input.providerRef,
        amount,
        currency,
      },
    });

    return getOrder(order.id);
  });
};

export const hasProcessedWebhook = (provider: string, eventId: string): boolean => {
  const row = openDb()
    .prepare("SELECT 1 AS found FROM webhook_events WHERE provider = ? AND event_id = ?")
    .get(provider, eventId) as { found: number } | undefined;
  return Boolean(row);
};

export const recordWebhookEvent = (
  provider: string,
  eventId: string,
  type: string,
): { duplicate: boolean } => {
  const result = openDb()
    .prepare(
      "INSERT OR IGNORE INTO webhook_events (provider, event_id, type, processed_at) VALUES (?, ?, ?, ?)",
    )
    .run(provider, eventId, type, nowIso());
  return { duplicate: Number(result.changes) === 0 };
};

export const getPaymentsForOrder = (orderId: string) =>
  openDb()
    .prepare(
      "SELECT id, provider, provider_ref, amount, currency, status, created_at FROM payments WHERE order_id = ? ORDER BY created_at",
    )
    .all(orderId) as Array<Row>;

export type PaymentRow = {
  id: string;
  orderId: string;
  provider: string;
  providerRef: string;
  amount: number;
  currency: string;
  status: string;
  createdAt: string;
  orderReference: string | null;
  orderStatus: string | null;
};

export const getAllPayments = (limit = 200): PaymentRow[] => {
  const rows = getDb()
    .prepare(
      "SELECT p.*, o.reference AS order_reference, o.status AS order_status FROM payments p JOIN orders o ON o.id = p.order_id ORDER BY p.created_at DESC LIMIT ?",
    )
    .all(limit) as Array<Row>;
  return rows.map((row) => ({
    id: String(row["id"]),
    orderId: String(row["order_id"]),
    provider: String(row["provider"]),
    providerRef: String(row["provider_ref"]),
    amount: Number(row["amount"]),
    currency: String(row["currency"]),
    status: String(row["status"]),
    createdAt: String(row["created_at"]),
    orderReference: row["order_reference"] ? String(row["order_reference"]) : null,
    orderStatus: row["order_status"] ? String(row["order_status"]) : null,
  }));
};

export const recordFraudFlag = (input: {
  orderId?: string | null;
  email: string;
  ip: string;
  score: number;
  decision: string;
  reasons: string[];
}) => {
  getDb()
    .prepare(
      `INSERT INTO fraud_flags (id, order_id, email, ip, score, decision, reasons, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      input.orderId ?? null,
      input.email.toLowerCase(),
      input.ip,
      input.score,
      input.decision,
      JSON.stringify(input.reasons),
      nowIso(),
    );
};

export { parseRow };
