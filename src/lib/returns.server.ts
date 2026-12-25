import { randomUUID } from "node:crypto";
import { getDb, nowIso, transaction, type Db } from "./db.server";
import { applyInventoryMovement } from "./inventory.server";
import { issueCreditNoteForRefundInTransaction } from "./invoices.server";
import { orderTotalAmount } from "./pricing";
import { getOrder, recordAudit, type Order, type OrderStatus } from "./orders.server";
import { recordOrderEvent } from "./order-events.server";
import {
  enqueueRefundIssuedInTransaction,
  enqueueReturnUpdateInTransaction,
} from "./notifications.server";

export type ReturnItem = {
  productId: string;
  sku: string;
  name: string;
  options?: Record<string, string>;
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

const returnLineKey = (item: { productId: string; options?: Record<string, string> }) =>
  `${item.productId}:${JSON.stringify(item.options ?? {})}`;

const normalizeOptions = (options?: Record<string, string> | null) =>
  Object.fromEntries(
    Object.entries(options ?? {})
      .map(([key, value]) => [key.trim(), String(value).trim()] as const)
      .sort((left, right) => left[0].localeCompare(right[0])),
  );

export const createReturnRequest = async (input: {
  orderId: string;
  userId?: string | null;
  customerEmail: string;
  items: Array<{
    productId: string;
    options?: Record<string, string> | undefined;
    quantity: number;
  }>;
  reason: string;
}): Promise<ReturnRecord> => {
  const db = getDb();
  const order = await getOrder(input.orderId);
  if (!order) throw new Error("Order not found.");
  const ownsOrder =
    (input.userId && order.userId === input.userId) ||
    order.customer.email.toLowerCase() === input.customerEmail.toLowerCase();
  if (!ownsOrder) throw new Error("Order not found.");
  if (!["paid", "fulfilled", "partially_refunded"].includes(order.status)) {
    throw new Error("Only paid, delivered orders can be returned.");
  }
  const reason = input.reason.trim().slice(0, 500);
  if (reason.length < 3) throw new Error("Please provide a reason for the return.");

  const id = randomUUID();
  const now = nowIso();
  const reference = buildReturnReference();

  await transaction(db, async () => {
    const prior = await db
      .prepare("SELECT items FROM returns WHERE order_id = ? AND status <> 'rejected'")
      .all<{ items: string }>(order.id);
    const alreadyRequested = new Map<string, number>();
    for (const row of prior) {
      for (const item of safeJson<ReturnItem[]>(row.items, [])) {
        const key = returnLineKey(item);
        alreadyRequested.set(key, (alreadyRequested.get(key) ?? 0) + item.quantity);
      }
    }

    const items: ReturnItem[] = [];
    const seen = new Set<string>();
    for (const requested of input.items) {
      if (requested.quantity < 1) continue;
      if (!Number.isInteger(requested.quantity)) {
        throw new Error("Return quantity must be a whole number.");
      }
      const requestedOptions = normalizeOptions(requested.options);
      const candidates = order.lines.filter(
        (candidate) => candidate.productId === requested.productId,
      );
      const line = candidates.find(
        (candidate) =>
          JSON.stringify(normalizeOptions(candidate.options)) === JSON.stringify(requestedOptions),
      );
      if (!line) throw new Error("One of the selected items is not part of this order.");
      const key = returnLineKey(line);
      if (seen.has(key))
        throw new Error("Duplicate return line. Combine quantities into one line.");
      seen.add(key);
      const remaining = line.quantity - (alreadyRequested.get(key) ?? 0);
      if (requested.quantity > remaining) {
        throw new Error(`You can return at most ${Math.max(0, remaining)} × ${line.name}.`);
      }
      items.push({
        productId: line.productId,
        sku: line.sku,
        name: line.name,
        options: normalizeOptions(line.options),
        quantity: requested.quantity,
        unitAmount: line.unitAmount,
      });
    }
    if (items.length === 0) throw new Error("Select at least one item to return.");

    await db
      .prepare(
        `INSERT INTO returns (id, reference, order_id, user_id, customer_email, items, reason, status, admin_note, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'requested', '', ?, ?)`,
      )
      .run(
        id,
        reference,
        order.id,
        input.userId ?? null,
        order.customer.email.toLowerCase(),
        JSON.stringify(items),
        reason,
        now,
        now,
      );
    const actor = input.userId ? `user:${input.userId}` : `customer:${order.customer.email}`;
    await recordAudit({
      actor,
      action: "return.requested",
      entity: "return",
      entityId: id,
      details: { orderId: order.id, items },
    });
    await recordOrderEvent(
      {
        orderId: order.id,
        type: "return_requested",
        title: "Return requested",
        description: `Return ${reference} was requested.`,
        metadata: { returnId: id, reference },
        actor,
        createdAt: now,
      },
      db,
    );
    await enqueueReturnUpdateInTransaction(
      db,
      order,
      {
        id,
        reference,
        status: "requested",
        items: items.map((item) => ({ name: item.name, quantity: item.quantity })),
      },
      { now: new Date(now) },
    );
  });

  return (await getReturn(id))!;
};

export const getReturn = async (id: string): Promise<ReturnRecord | null> => {
  const row = await getDb()
    .prepare(
      `SELECT r.*, o.reference AS order_reference FROM returns r
       JOIN orders o ON o.id = r.order_id WHERE r.id = ?`,
    )
    .get<Row>(id);
  return row ? mapReturn(row) : null;
};

export const listReturns = async (filter?: {
  userId?: string | undefined;
  email?: string | undefined;
  orderId?: string | undefined;
}): Promise<ReturnRecord[]> => {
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
  const rows = await getDb()
    .prepare(
      `SELECT r.*, o.reference AS order_reference FROM returns r
       JOIN orders o ON o.id = r.order_id ${clause} ORDER BY r.created_at DESC LIMIT 500`,
    )
    .all<Row>(...params);
  return rows.map(mapReturn);
};

export const listReturnsForUser = async (
  userId: string,
  email: string,
): Promise<ReturnRecord[]> => {
  const rows = await getDb()
    .prepare(
      `SELECT r.*, o.reference AS order_reference FROM returns r
       JOIN orders o ON o.id = r.order_id
       WHERE r.user_id = ? OR LOWER(r.customer_email) = ?
       ORDER BY r.created_at DESC LIMIT 200`,
    )
    .all<Row>(userId, email.toLowerCase());
  return rows.map(mapReturn);
};

export const updateReturnStatus = async (input: {
  id: string;
  status: ReturnStatus;
  adminNote?: string;
  actor: string;
}): Promise<ReturnRecord> => {
  if (!RETURN_STATUSES.includes(input.status)) throw new Error("Invalid return status.");
  const existing = await getReturn(input.id);
  if (!existing) throw new Error("Return not found.");
  if (existing.status === input.status) return existing;
  if (input.status === "refunded") {
    throw new Error("Issue a refund to mark this return as refunded.");
  }
  const allowed: Record<ReturnStatus, ReturnStatus[]> = {
    requested: ["approved", "rejected"],
    approved: ["received", "rejected"],
    received: [],
    rejected: [],
    refunded: [],
  };
  if (!allowed[existing.status].includes(input.status)) {
    throw new Error(`Cannot change a return from ${existing.status} to ${input.status}.`);
  }
  const db = getDb();
  const updatedAt = nowIso();
  await db
    .prepare("UPDATE returns SET status = ?, admin_note = ?, updated_at = ? WHERE id = ?")
    .run(input.status, input.adminNote ?? existing.adminNote, updatedAt, input.id);
  await recordAudit({
    actor: input.actor,
    action: `return.status.${input.status}`,
    entity: "return",
    entityId: input.id,
    details: { orderId: existing.orderId },
  });
  const updated = (await getReturn(input.id))!;
  const order = await getOrder(existing.orderId);
  if (order) {
    await recordOrderEvent(
      {
        orderId: order.id,
        type: `return_${input.status}`,
        title: `Return ${updated.reference} ${input.status}`,
        description: updated.adminNote.trim()
          ? `Note: ${updated.adminNote.trim()}`
          : `Return status updated to ${input.status}.`,
        metadata: { returnId: updated.id, reference: updated.reference, status: input.status },
        actor: input.actor,
        createdAt: updatedAt,
      },
      db,
    );
    await enqueueReturnUpdateInTransaction(
      db,
      order,
      {
        id: updated.id,
        reference: updated.reference,
        status: updated.status,
        adminNote: updated.adminNote.trim() || undefined,
        items: updated.items.map((item) => ({ name: item.name, quantity: item.quantity })),
      },
      { now: new Date(updatedAt) },
    );
  }
  return updated;
};

export const getRefundableAmount = async (orderId: string): Promise<number> => {
  const db = getDb();
  const paid = await db
    .prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE order_id = ? AND status = 'succeeded'",
    )
    .get<{ total: string }>(orderId);
  const refunded = await db
    .prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE order_id = ? AND status IN ('succeeded', 'pending')",
    )
    .get<{ total: string }>(orderId);
  return Math.max(0, Number(paid?.total ?? 0) - Number(refunded?.total ?? 0));
};

const recomputeRefundStatus = async (order: Order, refunded: number): Promise<void> => {
  const total = orderTotalAmount(order);
  if (order.status === "disputed") return;
  let status: OrderStatus;
  if (refunded >= total && total > 0) {
    status = "refunded";
  } else if (refunded > 0) {
    status = "partially_refunded";
  } else {
    status =
      order.status === "refunded" || order.status === "partially_refunded" ? "paid" : order.status;
  }
  if (status !== order.status) {
    await getDb()
      .prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?")
      .run(status, nowIso(), order.id);
  }
};

const refundStatusFromProvider = (
  status: string | null | undefined,
): "pending" | "succeeded" | "failed" => {
  if (status === "succeeded") return "succeeded";
  if (status === "failed" || status === "canceled" || status === "cancelled") return "failed";
  return "pending";
};

const sumSucceededRefunds = async (orderId: string): Promise<number> => {
  const row = await getDb()
    .prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE order_id = ? AND status = 'succeeded'",
    )
    .get<{ total: string }>(orderId);
  return Number(row?.total ?? 0);
};

const STRIPE_REFUND_REASONS: Record<string, "duplicate" | "fraudulent" | "requested_by_customer"> =
  {
    duplicate: "duplicate",
    fraudulent: "fraudulent",
    requested_by_customer: "requested_by_customer",
  };

const restockReturnedItems = async (
  db: Db,
  returnId: string,
  orderId: string,
  now: string,
): Promise<void> => {
  const ret = await db
    .prepare("SELECT status, items FROM returns WHERE id = ?")
    .get<{ status: string; items: string }>(returnId);
  if (!ret || ret.status === "refunded") return;
  const items = safeJson<ReturnItem[]>(ret.items, []);
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]!;
    await applyInventoryMovement(db, {
      productId: item.productId,
      sku: item.sku,
      delta: item.quantity,
      reason: "return",
      orderId,
      referenceType: "return",
      referenceId: returnId,
      actor: "system",
      idempotencyKey: `return:${returnId}:restock:${index}`,
    });
  }
  await db
    .prepare("UPDATE returns SET status = 'refunded', updated_at = ? WHERE id = ?")
    .run(now, returnId);
};

export const createRefund = async (input: {
  orderId: string;
  returnId?: string | null;
  amount: number;
  reason?: string;
  actor: string;
}): Promise<RefundRecord> => {
  const db = getDb();
  const order = await getOrder(input.orderId);
  if (!order) throw new Error("Order not found.");
  if (!["paid", "fulfilled", "partially_refunded", "refunded", "disputed"].includes(order.status)) {
    throw new Error("This order cannot be refunded in its current state.");
  }
  const amount = Math.round(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Refund amount must be positive.");
  const refundable = await getRefundableAmount(order.id);
  if (amount > refundable) {
    throw new Error(
      `Refund exceeds the refundable balance (${(refundable / 100).toFixed(2)} AED).`,
    );
  }

  let returnRecord: ReturnRecord | null = null;
  if (input.returnId) {
    returnRecord = await getReturn(input.returnId);
    if (!returnRecord) throw new Error("Return not found.");
    if (returnRecord.orderId !== order.id) {
      throw new Error("This return does not belong to the selected order.");
    }
    if (!["approved", "received"].includes(returnRecord.status)) {
      throw new Error("Only approved or received returns can be refunded.");
    }
    const returnValue = returnRecord.items.reduce(
      (sum, item) => sum + item.unitAmount * item.quantity,
      0,
    );
    if (amount !== returnValue) {
      throw new Error(
        `Refund for returned items must equal their total value (${(returnValue / 100).toFixed(2)} AED). Use a standalone refund for partial amounts.`,
      );
    }
  }

  const payment = await db
    .prepare(
      "SELECT id, provider_ref, amount, currency FROM payments WHERE order_id = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1",
    )
    .get<{ id: string; provider_ref: string; amount: number; currency: string }>(order.id);
  if (!payment) throw new Error("No settled payment found for this order.");

  const payments = await import("./payments.server");
  if (!payments.isStripeConfigured()) {
    throw new Error("Refunds require Stripe to be configured.");
  }
  let paymentIntentId = order.paymentIntentId;
  if (!paymentIntentId && order.paymentRef) {
    const session = await payments.retrieveStripeSession(order.paymentRef);
    paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : null;
    if (paymentIntentId) {
      await db
        .prepare("UPDATE orders SET payment_intent = ?, updated_at = ? WHERE id = ?")
        .run(paymentIntentId, nowIso(), order.id);
    }
  }
  if (!paymentIntentId) {
    throw new Error("This order has no Stripe payment reference to refund.");
  }

  const reason = (input.reason ?? "").trim().slice(0, 300);
  const refund = await payments.createStripeRefund({
    paymentIntentId,
    amount,
    ...(STRIPE_REFUND_REASONS[reason] ? { reason: STRIPE_REFUND_REASONS[reason]! } : {}),
    idempotencyKey: `refund_${order.id}_${randomUUID()}`,
  });
  const status = refundStatusFromProvider(refund.status);
  if (status === "failed") throw new Error("The payment provider rejected the refund.");

  const id = randomUUID();
  const now = nowIso();
  await transaction(db, async () => {
    await db
      .prepare(
        `INSERT INTO refunds (id, return_id, order_id, payment_id, amount, currency, reason, provider_ref, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.returnId ?? null,
        order.id,
        payment.id,
        amount,
        order.currency,
        reason,
        refund.id,
        status,
        now,
        now,
      );

    if (status === "succeeded" && returnRecord) {
      await restockReturnedItems(db, returnRecord.id, order.id, now);
    }

    if (status === "succeeded") {
      await recomputeRefundStatus(order, await sumSucceededRefunds(order.id));
      await issueCreditNoteForRefundInTransaction(db, {
        refundId: id,
        order,
        actor: input.actor,
        now: new Date(now),
      });
    }
    await recordOrderEvent(
      {
        orderId: order.id,
        type: status === "succeeded" ? "refund_issued" : "refund_pending",
        title: status === "succeeded" ? "Refund issued" : "Refund processing",
        description:
          status === "succeeded"
            ? "A refund was issued to the original payment method."
            : "A refund has been initiated and is being processed.",
        metadata: {
          refundId: id,
          amount,
          currency: order.currency,
          returnId: input.returnId ?? null,
          status,
        },
        actor: input.actor,
        createdAt: now,
      },
      db,
    );
    if (status === "succeeded") {
      await enqueueRefundIssuedInTransaction(
        db,
        order,
        { id, amount, currency: order.currency, reason },
        { now: new Date(now) },
      );
    }
  });

  await recordAudit({
    actor: input.actor,
    action: status === "succeeded" ? "order.refunded" : "order.refund_pending",
    entity: "order",
    entityId: order.id,
    details: {
      refundId: id,
      amount,
      returnId: input.returnId ?? null,
      providerRef: refund.id,
      status,
    },
  });
  return (await getRefund(id))!;
};

export const getRefund = async (id: string): Promise<RefundRecord | null> => {
  const row = await getDb()
    .prepare(
      `SELECT r.*, o.reference AS order_reference FROM refunds r
       JOIN orders o ON o.id = r.order_id WHERE r.id = ?`,
    )
    .get<Row>(id);
  return row ? mapRefund(row) : null;
};

export const listRefunds = async (filter?: {
  orderId?: string | undefined;
}): Promise<RefundRecord[]> => {
  const rows = filter?.orderId
    ? await getDb()
        .prepare(
          `SELECT r.*, o.reference AS order_reference FROM refunds r
           JOIN orders o ON o.id = r.order_id WHERE r.order_id = ? ORDER BY r.created_at DESC LIMIT 200`,
        )
        .all<Row>(filter.orderId)
    : await getDb()
        .prepare(
          `SELECT r.*, o.reference AS order_reference FROM refunds r
           JOIN orders o ON o.id = r.order_id ORDER BY r.created_at DESC LIMIT 300`,
        )
        .all<Row>();
  return rows.map(mapRefund);
};

export const listDisputes = async (): Promise<DisputeRecord[]> => {
  const rows = await getDb()
    .prepare("SELECT * FROM disputes ORDER BY opened_at DESC LIMIT 200")
    .all<Row>();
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

export const syncRefundFromProvider = async (refund: StripeRefundObject): Promise<void> => {
  if (!refund.id) return;
  const providerRef = refund.id;
  const db = getDb();
  const existing = await db
    .prepare(
      "SELECT id, order_id, return_id, status, amount, currency, reason FROM refunds WHERE provider_ref = ?",
    )
    .get<{
      id: string;
      order_id: string;
      return_id: string | null;
      status: string;
      amount: number;
      currency: string;
      reason: string | null;
    }>(providerRef);
  const status = refundStatusFromProvider(refund.status);
  if (existing) {
    const now = nowIso();
    await transaction(db, async () => {
      await db
        .prepare("UPDATE refunds SET status = ?, updated_at = ? WHERE id = ?")
        .run(status, now, existing.id);
      if (status === "succeeded" && existing.return_id) {
        await restockReturnedItems(db, existing.return_id, existing.order_id, now);
      }
      const order = await getOrder(existing.order_id);
      if (order) {
        await recomputeRefundStatus(order, await sumSucceededRefunds(order.id));
        if (status === "succeeded") {
          await issueCreditNoteForRefundInTransaction(db, {
            refundId: existing.id,
            order,
            actor: "payment-webhook",
            now: new Date(now),
          });
        }
        await recordOrderEvent(
          {
            orderId: order.id,
            type: status === "succeeded" ? "refund_issued" : `refund_${status}`,
            title:
              status === "succeeded"
                ? "Refund issued"
                : status === "failed"
                  ? "Refund failed"
                  : "Refund processing",
            description:
              status === "succeeded"
                ? "A refund was issued to the original payment method."
                : status === "failed"
                  ? "The refund could not be completed. Our team will follow up."
                  : "A refund has been initiated and is being processed.",
            metadata: {
              refundId: existing.id,
              amount: Number(existing.amount),
              currency: existing.currency,
              status,
              synced: true,
            },
            actor: "payment-webhook",
            createdAt: now,
          },
          db,
        );
        if (status === "succeeded") {
          await enqueueRefundIssuedInTransaction(
            db,
            order,
            {
              id: existing.id,
              amount: Number(existing.amount),
              currency: existing.currency,
              reason: existing.reason?.trim() || undefined,
            },
            { now: new Date(now) },
          );
        }
      }
    });
    return;
  }
  const paymentIntent = typeof refund.payment_intent === "string" ? refund.payment_intent : null;
  if (!paymentIntent) return;
  const orderRow = await db
    .prepare("SELECT id FROM orders WHERE payment_intent = ? ORDER BY created_at DESC LIMIT 1")
    .get<{ id: string }>(paymentIntent);
  if (!orderRow) return;
  const order = await getOrder(orderRow.id);
  if (!order) return;
  const paymentRow = await db
    .prepare("SELECT id FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1")
    .get<{ id: string }>(order.id);
  const now = nowIso();
  const refundId = randomUUID();
  await transaction(db, async () => {
    await db
      .prepare(
        `INSERT INTO refunds (id, return_id, order_id, payment_id, amount, currency, reason, provider_ref, status, created_at, updated_at)
         VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        refundId,
        order.id,
        paymentRow?.id ?? null,
        Number(refund.amount ?? 0),
        (refund.currency ?? order.currency).toUpperCase(),
        refund.reason ?? "",
        providerRef,
        status,
        now,
        now,
      );
    await db
      .prepare("UPDATE orders SET payment_intent = ? WHERE id = ?")
      .run(paymentIntent, order.id);
    await recordAudit({
      actor: "payment-webhook",
      action: "refund.synced_from_provider",
      entity: "order",
      entityId: order.id,
      details: { refundId, providerRef: refund.id, amount: Number(refund.amount ?? 0), status },
    });
    await recomputeRefundStatus(order, await sumSucceededRefunds(order.id));
    if (status === "succeeded") {
      await issueCreditNoteForRefundInTransaction(db, {
        refundId,
        order,
        actor: "payment-webhook",
        now: new Date(now),
      });
    }
    const refundCurrency = (refund.currency ?? order.currency).toUpperCase();
    await recordOrderEvent(
      {
        orderId: order.id,
        type: status === "succeeded" ? "refund_issued" : `refund_${status}`,
        title:
          status === "succeeded"
            ? "Refund issued"
            : status === "failed"
              ? "Refund failed"
              : "Refund processing",
        description:
          status === "succeeded"
            ? "A refund was issued to the original payment method."
            : "A refund was recorded from the payment provider.",
        metadata: {
          refundId,
          amount: Number(refund.amount ?? 0),
          currency: refundCurrency,
          status,
          synced: true,
        },
        actor: "payment-webhook",
        createdAt: now,
      },
      db,
    );
    if (status === "succeeded") {
      await enqueueRefundIssuedInTransaction(
        db,
        order,
        {
          id: refundId,
          amount: Number(refund.amount ?? 0),
          currency: refundCurrency,
          reason: refund.reason?.trim() || undefined,
        },
        { now: new Date(now) },
      );
    }
  });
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

export const syncDisputeFromProvider = async (dispute: StripeDisputeObject): Promise<void> => {
  if (!dispute.id) return;
  const db = getDb();
  const paymentIntent = typeof dispute.payment_intent === "string" ? dispute.payment_intent : null;
  const orderRow = paymentIntent
    ? await db
        .prepare("SELECT id FROM orders WHERE payment_intent = ? ORDER BY created_at DESC LIMIT 1")
        .get<{ id: string }>(paymentIntent)
    : undefined;
  const orderId = orderRow?.id ?? null;
  const now = nowIso();
  const dueBy = dispute.evidence_details?.due_by
    ? new Date(dispute.evidence_details.due_by * 1000).toISOString()
    : null;
  const openedAt = dispute.created ? new Date(dispute.created * 1000).toISOString() : now;
  const status = dispute.status ?? "needs_response";

  await db
    .prepare(
      `INSERT INTO disputes (id, order_id, payment_intent, provider_ref, amount, currency, status, reason, evidence_due_by, opened_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (provider_ref) DO UPDATE SET
         order_id = EXCLUDED.order_id,
         payment_intent = EXCLUDED.payment_intent,
         amount = EXCLUDED.amount,
         currency = EXCLUDED.currency,
         status = EXCLUDED.status,
         reason = EXCLUDED.reason,
         evidence_due_by = EXCLUDED.evidence_due_by,
         updated_at = EXCLUDED.updated_at`,
    )
    .run(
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
    const order = await getOrder(orderId);
    if (order) {
      const open =
        status !== "won" &&
        status !== "lost" &&
        status !== "warning_closed" &&
        status !== "charge_refunded";
      if (open && order.status !== "disputed") {
        await db
          .prepare("UPDATE orders SET status = 'disputed', updated_at = ? WHERE id = ?")
          .run(now, order.id);
      } else if (!open && order.status === "disputed") {
        let restored: OrderStatus;
        if (status === "lost" || status === "charge_refunded") {
          restored = "refunded";
        } else {
          const refunded = await sumSucceededRefunds(order.id);
          const total = orderTotalAmount(order);
          restored =
            refunded >= total && total > 0
              ? "refunded"
              : refunded > 0
                ? "partially_refunded"
                : "paid";
        }
        await db
          .prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?")
          .run(restored, now, order.id);
      }
      await recordAudit({
        actor: "payment-webhook",
        action: "dispute.updated",
        entity: "dispute",
        entityId: String(dispute.id),
        details: { orderId, status, amount: dispute.amount ?? 0 },
      });
      await recordOrderEvent(
        {
          orderId: order.id,
          type: "dispute_updated",
          title: "Payment dispute updated",
          description: `The payment provider reported a dispute status of ${status}.`,
          metadata: {
            disputeId: dispute.id,
            status,
            amount: Number(dispute.amount ?? 0),
            currency: (dispute.currency ?? order.currency).toUpperCase(),
          },
          visibleToCustomer: open,
          actor: "payment-webhook",
          createdAt: now,
        },
        db,
      );
    }
  }
};
