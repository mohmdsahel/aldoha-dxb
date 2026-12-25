import { randomUUID } from "node:crypto";
import { closeDatabase, getDb, nowIso, openDb, transaction } from "./db.server";
import {
  commitOrderReservations,
  expireReservationsInTransaction,
  releaseReservationsForOrder,
  reserveOrderStock,
  RESERVATION_TTL_MINUTES,
} from "./inventory.server";
import { ensureInvoiceForOrderInTransaction } from "./invoices.server";
import { recordOrderEvent } from "./order-events.server";
import {
  enqueueOrderCancelledInTransaction,
  enqueueOrderConfirmationInTransaction,
} from "./notifications.server";
import { orderTotalAmount, type OrderTotalShape } from "./pricing";
import type { AppliedPromotion } from "./promotions";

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
  emirate?: string | undefined;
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
  paymentMode: "stripe";
  paymentRef: string | null;
  paymentIntentId: string | null;
  currency: string;
  subtotal: number; // minor unit (fils), before discount
  discount: number; // minor unit (fils)
  shippingRateId: string | null;
  shippingName: string | null;
  shippingAmount: number;
  taxRateBp: number;
  taxAmount: number;
  taxInclusive: boolean;
  taxableAmount: number;
  promoCode: string | null;
  promoName: string | null;
  appliedPromotions: AppliedPromotion[];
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
  shippingRateId?: string | null | undefined;
  shippingName?: string | null | undefined;
  shippingAmount?: number | undefined;
  taxRateBp?: number | undefined;
  taxAmount?: number | undefined;
  taxInclusive?: boolean | undefined;
  taxableAmount?: number | undefined;
  promoCode?: string | null | undefined;
  promoName?: string | null | undefined;
  appliedPromotions?: AppliedPromotion[] | undefined;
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

export const orderTotal = (order: OrderTotalShape) => orderTotalAmount(order);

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
    shipping_rate_id: string | null;
    shipping_name: string | null;
    shipping_amount: number | null;
    tax_rate_bp: number | null;
    tax_amount: number | null;
    tax_inclusive: number | null;
    taxable_amount: number | null;
    promo_code: string | null;
    promo_name: string | null;
    applied_promotions: string | null;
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
    paymentMode: "stripe",
    paymentRef: typed.payment_ref,
    paymentIntentId: typed.payment_intent,
    currency: typed.currency,
    subtotal: Number(typed.subtotal),
    discount: Number(typed.discount ?? 0),
    shippingRateId: typed.shipping_rate_id,
    shippingName: typed.shipping_name,
    shippingAmount: Number(typed.shipping_amount ?? 0),
    taxRateBp: Number(typed.tax_rate_bp ?? 0),
    taxAmount: Number(typed.tax_amount ?? 0),
    taxInclusive: Boolean(Number(typed.tax_inclusive ?? 0)),
    taxableAmount: Number(typed.taxable_amount ?? 0),
    promoCode: typed.promo_code,
    promoName: typed.promo_name,
    appliedPromotions: (() => {
      try {
        const parsed = JSON.parse(typed.applied_promotions || "[]") as unknown;
        return Array.isArray(parsed) ? (parsed as AppliedPromotion[]) : [];
      } catch {
        return [];
      }
    })(),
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
    shippingRateId: input.shippingRateId ?? null,
    shippingName: input.shippingName ?? null,
    shippingAmount: Math.max(0, Math.round(input.shippingAmount ?? 0)),
    taxRateBp: Math.max(0, Math.round(input.taxRateBp ?? 0)),
    taxAmount: Math.max(0, Math.round(input.taxAmount ?? 0)),
    taxInclusive: Boolean(input.taxInclusive),
    taxableAmount: Math.max(0, Math.round(input.taxableAmount ?? 0)),
    promoCode: input.promoCode ?? null,
    promoName: input.promoName ?? null,
    appliedPromotions: input.appliedPromotions ?? [],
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
      (id, reference, created_at, updated_at, status, payment_mode, payment_ref, payment_intent, currency, subtotal, discount, shipping_rate_id, shipping_name, shipping_amount, tax_rate_bp, tax_amount, tax_inclusive, taxable_amount, promo_code, promo_name, applied_promotions, user_id, ip, customer, lines)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    order.shippingRateId,
    order.shippingName,
    order.shippingAmount,
    order.taxRateBp,
    order.taxAmount,
    order.taxInclusive ? 1 : 0,
    order.taxableAmount,
    order.promoCode,
    order.promoName,
    JSON.stringify(order.appliedPromotions),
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
      shippingAmount: order.shippingAmount,
      taxAmount: order.taxAmount,
      taxInclusive: order.taxInclusive,
      currency: order.currency,
    },
  });

  recordOrderEvent(
    {
      orderId: order.id,
      type: "order_created",
      title: "Order placed",
      description: `We received order ${order.reference} and are awaiting payment confirmation.`,
      actor: order.userId ? `user:${order.userId}` : "system",
      createdAt: order.createdAt,
    },
    db,
  );

  return order;
};

export const createOrderWithReservation = (
  input: NewOrderInput,
  options?: { now?: Date | undefined; ttlMinutes?: number | undefined },
): Order => {
  const db = openDb();
  const now = options?.now ?? new Date();
  return transaction(db, () => {
    expireReservationsInTransaction(db, now);
    const order = createOrder(input);
    reserveOrderStock(db, {
      orderId: order.id,
      lines: order.lines,
      now,
      ttlMinutes: options?.ttlMinutes ?? RESERVATION_TTL_MINUTES,
    });
    return order;
  });
};

export const getOrder = (id: string): Order | null => {
  const row = openDb().prepare("SELECT * FROM orders WHERE id = ?").get(id) as Row | undefined;
  return row ? rowToOrder(row) : null;
};

export const getOrderByReference = (reference: string): Order | null => {
  const row = openDb().prepare("SELECT * FROM orders WHERE reference = ?").get(reference) as
    Row | undefined;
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

export const setOrderStatus = (
  id: string,
  status: OrderStatus,
  reason?: string,
  options?: {
    actor?: string | undefined;
    details?: Record<string, unknown> | undefined;
    now?: Date | undefined;
  },
): Order | null => {
  const db = openDb();
  return transaction(db, () => {
    const current = getOrder(id);
    if (!current) return null;
    const now = options?.now ?? new Date();
    const timestamp = now.toISOString();
    db.prepare(
      `UPDATE orders
       SET status = ?,
           fulfilled_by_shipments = CASE
             WHEN ? = 'fulfilled' AND status = 'fulfilled' THEN fulfilled_by_shipments
             ELSE 0
           END,
           updated_at = ?
       WHERE id = ?`,
    ).run(status, status, timestamp, id);
    if (status === "failed" || status === "expired" || status === "cancelled") {
      releaseReservationsForOrder(db, {
        orderId: id,
        status: status === "expired" ? "expired" : "released",
        now,
        actor: options?.actor ?? "system",
      });
    }
    recordAudit({
      actor: options?.actor ?? "system",
      action: `order.status.${status}`,
      entity: "order",
      entityId: id,
      details: {
        ...(reason ? { reason } : {}),
        ...(options?.details ?? {}),
      },
    });
    const eventCopy: Record<OrderStatus, { title: string; description: string }> = {
      pending: { title: "Order pending", description: "The order is awaiting payment." },
      paid: {
        title: "Order reopened",
        description: "The order was reopened for fulfillment.",
      },
      failed: {
        title: "Payment failed",
        description: "The payment attempt was unsuccessful.",
      },
      expired: {
        title: "Order expired",
        description: "The checkout session expired before payment was completed.",
      },
      cancelled: {
        title: "Order cancelled",
        description: reason?.trim() ? `Reason: ${reason.trim()}` : "The order was cancelled.",
      },
      fulfilled: {
        title: "Order fulfilled",
        description: "The order was marked as fulfilled.",
      },
      refunded: { title: "Order refunded", description: "The order was fully refunded." },
      partially_refunded: {
        title: "Partial refund issued",
        description: "A partial refund was issued for this order.",
      },
      disputed: {
        title: "Payment disputed",
        description: "A payment dispute was opened for this order.",
      },
    };
    const copy = eventCopy[status];
    recordOrderEvent(
      {
        orderId: id,
        type: `status_${status}`,
        title: copy.title,
        description: copy.description,
        metadata: {
          from: current.status,
          to: status,
          ...(reason ? { reason } : {}),
          ...(options?.details ?? {}),
        },
        actor: options?.actor ?? "system",
        createdAt: timestamp,
      },
      db,
    );
    const updated = getOrder(id);
    if (
      updated &&
      status === "cancelled" &&
      ["paid", "fulfilled", "partially_refunded"].includes(current.status)
    ) {
      enqueueOrderCancelledInTransaction(
        db,
        updated,
        {
          reason: reason?.trim() || "Order cancelled",
          restocked: false,
        },
        { now },
      );
    }
    return updated;
  });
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
    where.push(
      "(user_id = ? OR LOWER(json_extract(customer, '$.email')) = (SELECT email FROM users WHERE id = ?))",
    );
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
 * Transitions an order to paid exactly once and records the payment, stock
 * movement and promotion redemptions in one transaction.
 * Safe to call repeatedly from webhook retries and reconciliation. A late
 * payment for an expired/failed/cancelled order revives it as paid because the
 * customer has been charged.
 */
export const markOrderPaid = (input: {
  orderId: string;
  provider: "stripe";
  providerRef: string;
  paymentIntentId?: string | null;
  amount?: number;
  currency?: string;
}): Order | null => {
  const db = openDb();
  return transaction(db, () => {
    const order = getOrder(input.orderId);
    if (!order) return null;

    if (input.currency && input.currency.toUpperCase() !== order.currency.toUpperCase()) {
      throw new Error("Paid currency does not match the order currency");
    }
    const expected = orderTotal(order);
    const amount = input.amount ?? expected;
    if (amount < expected) {
      throw new Error("Paid amount is lower than the order total");
    }
    const currency = order.currency.toUpperCase();

    const existingPayment = db
      .prepare("SELECT id, order_id FROM payments WHERE provider_ref = ?")
      .get(input.providerRef) as { id: string; order_id: string } | undefined;
    if (existingPayment) {
      if (existingPayment.order_id !== order.id) {
        throw new Error("Payment reference is already recorded against another order");
      }
      ensureInvoiceForOrderInTransaction(db, order, {
        actor: "payment-webhook",
        paymentReference: input.providerRef,
      });
      return order;
    }

    const alreadySettled: OrderStatus[] = [
      "paid",
      "fulfilled",
      "partially_refunded",
      "refunded",
      "disputed",
    ];
    if (alreadySettled.includes(order.status)) {
      ensureInvoiceForOrderInTransaction(db, order, {
        actor: "system",
        paymentReference: input.providerRef,
      });
      return order;
    }
    if (!["pending", "failed", "expired", "cancelled"].includes(order.status)) {
      return order;
    }

    const timestamp = nowIso();
    db.prepare(
      `UPDATE orders
       SET status = 'paid',
           payment_ref = COALESCE(payment_ref, ?),
           payment_intent = COALESCE(?, payment_intent),
           updated_at = ?
       WHERE id = ?`,
    ).run(input.providerRef, input.paymentIntentId ?? null, timestamp, order.id);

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

    commitOrderReservations(db, order, {
      actor: "payment-webhook",
      now: new Date(timestamp),
    });

    const insertRedemption = db.prepare(
      `INSERT INTO promotion_redemptions (id, promotion_id, order_id, customer_email, discount, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    const promotionExists = db.prepare("SELECT 1 AS found FROM promotions WHERE id = ?");
    for (const applied of order.appliedPromotions) {
      if (!promotionExists.get(applied.promotionId)) {
        console.warn(
          `Promotion ${applied.promotionId} was deleted before order ${order.id} was paid; skipping redemption record`,
        );
        continue;
      }
      insertRedemption.run(
        randomUUID(),
        applied.promotionId,
        order.id,
        order.customer.email.toLowerCase(),
        applied.amount,
        timestamp,
      );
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
        shippingAmount: order.shippingAmount,
        taxAmount: order.taxAmount,
        taxInclusive: order.taxInclusive,
      },
    });

    ensureInvoiceForOrderInTransaction(db, order, {
      actor: "payment-webhook",
      paymentReference: input.providerRef,
    });

    recordOrderEvent(
      {
        orderId: order.id,
        type: "payment_received",
        title: "Payment confirmed",
        description: "Payment was received and the order is being prepared.",
        metadata: {
          provider: input.provider,
          providerRef: input.providerRef,
          amount,
          currency,
        },
        actor: "payment-webhook",
        createdAt: timestamp,
      },
      db,
    );

    const paidOrder = getOrder(order.id)!;
    enqueueOrderConfirmationInTransaction(db, paidOrder, { now: new Date(timestamp) });
    return paidOrder;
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
