import { randomUUID } from "node:crypto";
import { getDb, nowIso, transaction } from "./db.server";
import { getOrder, recordAudit, type Order } from "./orders.server";

export type ReturnItem = {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitAmount: number;
};

export type ReturnStatus = "requested" | "approved" | "rejected" | "received" | "refunded";

export type ReturnRecord = {
  id: string;
  reference: string;
  orderId: string;
  orderReference: string | null;
  userId: string | null;
  customerEmail: string;
  items: ReturnItem[];
  reason: string;
  status: ReturnStatus;
  adminNote: string;
  createdAt: string;
  updatedAt: string;
};

export type RefundRecord = {
  id: string;
  returnId: string | null;
  orderId: string;
  orderReference: string | null;
  paymentId: string | null;
  amount: number;
  currency: string;
  reason: string;
  providerRef: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
};

export type DisputeRecord = {
  id: string;
  orderId: string | null;
  paymentIntent: string | null;
  providerRef: string;
  amount: number;
  currency: string;
  status: string;
  reason: string | null;
  evidenceDueBy: string | null;
  openedAt: string;
  updatedAt: string;
};

type Row = Record<string, unknown>;

const RETURN_STATUSES: ReturnStatus[] = [
  "requested",
  "approved",
  "rejected",
  "received",
  "refunded",
];

const safeJson = <T>(value: string, fallback: T): T => {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};

const mapReturn = (row: Row): ReturnRecord => ({
  id: String(row["id"]),
  reference: String(row["reference"]),
  orderId: String(row["order_id"]),
  orderReference: row["order_reference"] ? String(row["order_reference"]) : null,
  userId: row["user_id"] ? String(row["user_id"]) : null,
  customerEmail: String(row["customer_email"]),
  items: safeJson<ReturnItem[]>(String(row["items"]), []),
  reason: String(row["reason"]),
  status: row["status"] as ReturnStatus,
  adminNote: String(row["admin_note"] ?? ""),
  createdAt: String(row["created_at"]),
  updatedAt: String(row["updated_at"]),
});

const mapRefund = (row: Row): RefundRecord => ({
  id: String(row["id"]),
  returnId: row["return_id"] ? String(row["return_id"]) : null,
  orderId: String(row["order_id"]),
  orderReference: row["order_reference"] ? String(row["order_reference"]) : null,
  paymentId: row["payment_id"] ? String(row["payment_id"]) : null,
  amount: Number(row["amount"]),
  currency: String(row["currency"]),
  reason: String(row["reason"] ?? ""),
  providerRef: row["provider_ref"] ? String(row["provider_ref"]) : null,
  status: String(row["status"]),
  createdAt: String(row["created_at"]),
  updatedAt: String(row["updated_at"]),
});

const mapDispute = (row: Row): DisputeRecord => ({
  id: String(row["id"]),
  orderId: row["order_id"] ? String(row["order_id"]) : null,
  paymentIntent: row["payment_intent"] ? String(row["payment_intent"]) : null,
  providerRef: String(row["provider_ref"]),
  amount: Number(row["amount"]),
  currency: String(row["currency"]),
  status: String(row["status"]),
  reason: row["reason"] ? String(row["reason"]) : null,
  evidenceDueBy: row["evidence_due_by"] ? String(row["evidence_due_by"]) : null,
  openedAt: String(row["opened_at"]),
  updatedAt: String(row["updated_at"]),
});

const buildReturnReference = () => {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase();
  return `RT-${stamp}-${suffix}`;
};

export const createReturnRequest = (input: {
  orderId: string;
  userId?: string | null;
  customerEmail: string;
  items: Array<{ productId: string; quantity: number }>;
  reason: string;
}): ReturnRecord => {
  const db = getDb();
  const order = getOrder(input.orderId);
  if (!order) throw new Error("Order not found.");
  const ownsOrder =
    (input.userId && order.userId === input.userId) ||
    order.customer.email.toLowerCase() === input.customerEmail.toLowerCase();
  if (!ownsOrder) throw new Error("Order not found.");
  if (!["paid", "fulfilled", "partially_refunded"].includes(order.status)) {
    throw new Error("Only paid, delivered orders can be returned.");
  }

  const prior = db
    .prepare("SELECT items FROM returns WHERE order_id = ? AND status <> 'rejected'")
    .all(order.id) as Array<{ items: string }>;
  const alreadyRequested = new Map<string, number>();
  for (const row of prior) {
    for (const item of safeJson<ReturnItem[]>(row.items, [])) {
      alreadyRequested.set(
        item.productId,
        (alreadyRequested.get(item.productId) ?? 0) + item.quantity,
      );
    }
  }

  const items: ReturnItem[] = [];
  for (const requested of input.items) {
    if (requested.quantity < 1) continue;
    const line = order.lines.find((candidate) => candidate.productId === requested.productId);
    if (!line) throw new Error("One of the selected items is not part of this order.");
    const remaining = line.quantity - (alreadyRequested.get(line.productId) ?? 0);
    if (requested.quantity > remaining) {
      throw new Error(`You can return at most ${Math.max(0, remaining)} × ${line.name}.`);
    }
    items.push({
      productId: line.productId,
      sku: line.sku,
      name: line.name,
      quantity: requested.quantity,
      unitAmount: line.unitAmount,
    });
  }
  if (items.length === 0) throw new Error("Select at least one item to return.");

  const id = randomUUID();
  const now = nowIso();
  db.prepare(
    `INSERT INTO returns (id, reference, order_id, user_id, customer_email, items, reason, status, admin_note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'requested', '', ?, ?)`,
  ).run(
    id,
    buildReturnReference(),
    order.id,
    input.userId ?? null,
    order.customer.email.toLowerCase(),
    JSON.stringify(items),
    input.reason.trim().slice(0, 500),
    now,
    now,
  );
  recordAudit({
    actor: input.userId ? `user:${input.userId}` : `customer:${order.customer.email}`,
    action: "return.requested",
    entity: "return",
    entityId: id,
    details: { orderId: order.id, items },
  });
  return getReturn(id)!;
};

export const getReturn = (id: string): ReturnRecord | null => {
  const row = getDb()
    .prepare(
      `SELECT r.*, o.reference AS order_reference FROM returns r
       JOIN orders o ON o.id = r.order_id WHERE r.id = ?`,
    )
    .get(id) as Row | undefined;
  return row ? mapReturn(row) : null;
};

export const listReturns = (filter?: {
  userId?: string | undefined;
  email?: string | undefined;
  orderId?: string | undefined;
}): ReturnRecord[] => {
  const where: string[] = [];
  const params: string[] = [];
  if (filter?.userId) {
    where.push("r.user_id = ?");
    params.push(filter.userId);
  }
  if (filter?.email) {
    where.push("LOWER(r.customer_email) = ?");
    params.push(filter.email.toLowerCase());
  }
  if (filter?.orderId) {
    where.push("r.order_id = ?");
    params.push(filter.orderId);
  }
  if (filter?.userId && filter?.email) {
    // Either match is enough for user-facing listings.
    where[0] = "(r.user_id = ? OR LOWER(r.customer_email) = ?)";
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const rows = getDb()
    .prepare(
      `SELECT r.*, o.reference AS order_reference FROM returns r
       JOIN orders o ON o.id = r.order_id ${clause} ORDER BY r.created_at DESC LIMIT 500`,
    )
    .all(...params) as Row[];
  return rows.map(mapReturn);
};

export const listReturnsForUser = (userId: string, email: string): ReturnRecord[] => {
  const rows = getDb()
    .prepare(
      `SELECT r.*, o.reference AS order_reference FROM returns r
       JOIN orders o ON o.id = r.order_id
       WHERE r.user_id = ? OR LOWER(r.customer_email) = ?
       ORDER BY r.created_at DESC LIMIT 200`,
    )
    .all(userId, email.toLowerCase()) as Row[];
  return rows.map(mapReturn);
};

export const updateReturnStatus = (input: {
  id: string;
  status: ReturnStatus;
  adminNote?: string;
  actor: string;
}): ReturnRecord => {
  if (!RETURN_STATUSES.includes(input.status)) throw new Error("Invalid return status.");
  const existing = getReturn(input.id);
  if (!existing) throw new Error("Return not found.");
  getDb()
    .prepare("UPDATE returns SET status = ?, admin_note = ?, updated_at = ? WHERE id = ?")
    .run(input.status, input.adminNote ?? existing.adminNote, nowIso(), input.id);
  recordAudit({
    actor: input.actor,
    action: `return.status.${input.status}`,
    entity: "return",
    entityId: input.id,
    details: { orderId: existing.orderId },
  });
  return getReturn(input.id)!;
};

export const getRefundableAmount = (orderId: string): number => {
  const db = getDb();
  const paid = db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE order_id = ? AND status = 'succeeded'")
    .get(orderId) as { total: number };
  const refunded = db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE order_id = ? AND status IN ('succeeded', 'pending')")
    .get(orderId) as { total: number };
  return Math.max(0, Number(paid.total) - Number(refunded.total));
};

const recomputeRefundStatus = (order: Order, refunded: number): void => {
  const total = Math.max(0, order.subtotal - order.discount);
  const status = refunded >= total ? "refunded" : refunded > 0 ? "partially_refunded" : order.status;
  if (status !== order.status) {
    getDb()
      .prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?")
      .run(status, nowIso(), order.id);
  }
};

const STRIPE_REFUND_REASONS: Record<string, "duplicate" | "fraudulent" | "requested_by_customer"> = {
  duplicate: "duplicate",
  fraudulent: "fraudulent",
  requested_by_customer: "requested_by_customer",
};

export const createRefund = async (input: {
  orderId: string;
  returnId?: string | null;
  amount: number;
  reason?: string;
  actor: string;
}): Promise<RefundRecord> => {
  const db = getDb();
  const order = getOrder(input.orderId);
  if (!order) throw new Error("Order not found.");
  if (!["paid", "fulfilled", "partially_refunded", "refunded", "disputed"].includes(order.status)) {
    throw new Error("This order cannot be refunded in its current state.");
  }
  const amount = Math.round(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Refund amount must be positive.");
  const refundable = getRefundableAmount(order.id);
  if (amount > refundable) {
    throw new Error(`Refund exceeds the refundable balance (${(refundable / 100).toFixed(2)} AED).`);
  }

  const payment = db
    .prepare(
      "SELECT id, provider_ref, amount, currency FROM payments WHERE order_id = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1",
    )
    .get(order.id) as
    | { id: string; provider_ref: string; amount: number; currency: string }
    | undefined;

  const payments = await import("./payments.server");
  const reason = (input.reason ?? "").trim().slice(0, 300);
  let providerRef: string | null = null;
  let status = "succeeded";

  if (payments.isStripeConfigured() && order.paymentMode === "stripe" && order.paymentIntentId) {
    const refund = await payments.createStripeRefund({
      paymentIntentId: order.paymentIntentId,
      amount,
      ...(STRIPE_REFUND_REASONS[reason] ? { reason: STRIPE_REFUND_REASONS[reason]! } : {}),
      idempotencyKey: `refund_${order.id}_${randomUUID()}`,
    });
    providerRef = refund.id;
    status = refund.status === "failed" || refund.status === "canceled" ? "failed" : "succeeded";
  } else {
    providerRef = `demo_refund_${randomUUID().slice(0, 12)}`;
    status = "succeeded";
  }
  if (status === "failed") throw new Error("The payment provider rejected the refund.");

  const id = randomUUID();
  const now = nowIso();
  transaction(db, () => {
    db.prepare(
      `INSERT INTO refunds (id, return_id, order_id, payment_id, amount, currency, reason, provider_ref, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.returnId ?? null,
      order.id,
      payment?.id ?? null,
      amount,
      order.currency,
      reason,
      providerRef,
      status,
      now,
      now,
    );

    if (input.returnId) {
      const ret = db.prepare("SELECT items FROM returns WHERE id = ?").get(input.returnId) as
        | { items: string }
        | undefined;
      if (ret) {
        const insertInventory = db.prepare(
          `INSERT INTO inventory_logs (id, product_id, sku, delta, reason, order_id, created_at)
           VALUES (?, ?, ?, ?, 'return', ?, ?)`,
        );
        for (const item of safeJson<ReturnItem[]>(ret.items, [])) {
          insertInventory.run(
            randomUUID(),
            item.productId,
            item.sku,
            item.quantity,
            order.id,
            now,
          );
        }
        db.prepare("UPDATE returns SET status = 'refunded', updated_at = ? WHERE id = ?").run(
          now,
          input.returnId,
        );
      }
    }

    const totalRow = db
      .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE order_id = ? AND status IN ('succeeded', 'pending')")
      .get(order.id) as { total: number };
    recomputeRefundStatus(order, Number(totalRow.total));
  });

  recordAudit({
    actor: input.actor,
    action: "order.refunded",
    entity: "order",
    entityId: order.id,
    details: { refundId: id, amount, returnId: input.returnId ?? null, providerRef },
  });
  return getRefund(id)!;
};

export const getRefund = (id: string): RefundRecord | null => {
  const row = getDb()
    .prepare(
      `SELECT r.*, o.reference AS order_reference FROM refunds r
       JOIN orders o ON o.id = r.order_id WHERE r.id = ?`,
    )
    .get(id) as Row | undefined;
  return row ? mapRefund(row) : null;
};

export const listRefunds = (filter?: { orderId?: string | undefined }): RefundRecord[] => {
  const rows = filter?.orderId
    ? (getDb()
        .prepare(
          `SELECT r.*, o.reference AS order_reference FROM refunds r
           JOIN orders o ON o.id = r.order_id WHERE r.order_id = ? ORDER BY r.created_at DESC LIMIT 200`,
        )
        .all(filter.orderId) as Row[])
    : (getDb()
        .prepare(
          `SELECT r.*, o.reference AS order_reference FROM refunds r
           JOIN orders o ON o.id = r.order_id ORDER BY r.created_at DESC LIMIT 300`,
        )
        .all() as Row[]);
  return rows.map(mapRefund);
};

export const listDisputes = (): DisputeRecord[] => {
  const rows = getDb()
    .prepare("SELECT * FROM disputes ORDER BY opened_at DESC LIMIT 200")
    .all() as Row[];
  return rows.map(mapDispute);
};

export type StripeRefundObject = {
  id?: string;
  payment_intent?: string | null;
  amount?: number;
  currency?: string | null;
  status?: string | null;
  reason?: string | null;
};

export const syncRefundFromProvider = (refund: StripeRefundObject): void => {
  if (!refund.id) return;
  const db = getDb();
  const existing = db.prepare("SELECT id, order_id FROM refunds WHERE provider_ref = ?").get(refund.id) as
    | { id: string; order_id: string }
    | undefined;
  const status = refund.status === "failed" || refund.status === "canceled" ? "failed" : "succeeded";
  if (existing) {
    db.prepare("UPDATE refunds SET status = ?, updated_at = ? WHERE id = ?").run(
      status,
      nowIso(),
      existing.id,
    );
    const order = getOrder(existing.order_id);
    if (order) {
      const totalRow = db
        .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE order_id = ? AND status IN ('succeeded', 'pending')")
        .get(order.id) as { total: number };
      recomputeRefundStatus(order, Number(totalRow.total));
    }
    return;
  }
  const paymentIntent = typeof refund.payment_intent === "string" ? refund.payment_intent : null;
  if (!paymentIntent) return;
  const orderRow = db
    .prepare("SELECT id FROM orders WHERE payment_intent = ? ORDER BY created_at DESC LIMIT 1")
    .get(paymentIntent) as { id: string } | undefined;
  if (!orderRow) return;
  const order = getOrder(orderRow.id);
  if (!order) return;
  const now = nowIso();
  db.prepare(
    `INSERT INTO refunds (id, return_id, order_id, payment_id, amount, currency, reason, provider_ref, status, created_at, updated_at)
     VALUES (?, NULL, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    randomUUID(),
    order.id,
    Number(refund.amount ?? 0),
    (refund.currency ?? order.currency).toUpperCase(),
    refund.reason ?? "",
    refund.id,
    status,
    now,
    now,
  );
  db.prepare("UPDATE orders SET payment_intent = ? WHERE id = ?").run(paymentIntent, order.id);
  if (order) {
    const totalRow = db
      .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE order_id = ? AND status IN ('succeeded', 'pending')")
      .get(order.id) as { total: number };
    recomputeRefundStatus(order, Number(totalRow.total));
  }
};

export type StripeDisputeObject = {
  id?: string;
  payment_intent?: string | null;
  amount?: number;
  currency?: string | null;
  status?: string | null;
  reason?: string | null;
  evidence_details?: { due_by?: number | null } | null;
  created?: number | null;
};

export const syncDisputeFromProvider = (dispute: StripeDisputeObject): void => {
  if (!dispute.id) return;
  const db = getDb();
  const paymentIntent = typeof dispute.payment_intent === "string" ? dispute.payment_intent : null;
  const orderRow = paymentIntent
    ? (db
        .prepare("SELECT id FROM orders WHERE payment_intent = ? ORDER BY created_at DESC LIMIT 1")
        .get(paymentIntent) as { id: string } | undefined)
    : undefined;
  const orderId = orderRow?.id ?? null;
  const now = nowIso();
  const dueBy = dispute.evidence_details?.due_by
    ? new Date(dispute.evidence_details.due_by * 1000).toISOString()
    : null;
  const openedAt = dispute.created ? new Date(dispute.created * 1000).toISOString() : now;
  const status = dispute.status ?? "needs_response";

  db.prepare(
    `INSERT INTO disputes (id, order_id, payment_intent, provider_ref, amount, currency, status, reason, evidence_due_by, opened_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(provider_ref) DO UPDATE SET
       order_id = excluded.order_id,
       payment_intent = excluded.payment_intent,
       amount = excluded.amount,
       currency = excluded.currency,
       status = excluded.status,
       reason = excluded.reason,
       evidence_due_by = excluded.evidence_due_by,
       updated_at = excluded.updated_at`,
  ).run(
    randomUUID(),
    orderId,
    paymentIntent,
    dispute.id,
    Number(dispute.amount ?? 0),
    (dispute.currency ?? "aed").toUpperCase(),
    status,
    dispute.reason ?? null,
    dueBy,
    openedAt,
    now,
  );

  if (orderId) {
    const order = getOrder(orderId);
    if (order) {
      const open =
        status !== "won" && status !== "lost" && status !== "warning_closed" && status !== "charge_refunded";
      if (open && order.status !== "disputed") {
        db.prepare("UPDATE orders SET status = 'disputed', updated_at = ? WHERE id = ?").run(
          now,
          order.id,
        );
      } else if (!open && order.status === "disputed") {
        const totalRow = db
          .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE order_id = ? AND status IN ('succeeded', 'pending')")
          .get(order.id) as { total: number };
        const refunded = Number(totalRow.total);
        const total = Math.max(0, order.subtotal - order.discount);
        const restored = refunded >= total ? "refunded" : refunded > 0 ? "partially_refunded" : "paid";
        db.prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?").run(
          restored,
          now,
          order.id,
        );
      }
      recordAudit({
        actor: "payment-webhook",
        action: "dispute.updated",
        entity: "dispute",
        entityId: String(dispute.id),
        details: { orderId, status, amount: dispute.amount ?? 0 },
      });
    }
  }
};
