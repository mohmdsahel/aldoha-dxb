import { randomUUID } from "node:crypto";
import { getDb, openDb, transaction, type Db } from "./db.server";
import { applyInventoryMovement } from "./inventory.server";
import { recordOrderEvent } from "./order-events.server";
import {
  enqueueOrderCancelledInTransaction,
  enqueueShipmentDeliveredInTransaction,
  enqueueShipmentShippedInTransaction,
  type ShipmentEmailInfo,
} from "./notifications.server";
import { getOrder, recordAudit, setOrderStatus, type Order } from "./orders.server";
import {
  buildFulfillmentSummary,
  normalizeOptions,
  orderLineKey,
  SHIPMENT_STATUSES,
  type FulfillmentSummary,
  type ShipmentStatus,
} from "./fulfillment";
import type { RefundRecord } from "./returns.server";

export type ShipmentItem = {
  id: string;
  shipmentId: string;
  orderId: string;
  lineIndex: number;
  lineKey: string;
  productId: string;
  sku: string;
  name: string;
  options: Record<string, string>;
  quantity: number;
  createdAt: string;
};

export type Shipment = {
  id: string;
  reference: string;
  orderId: string;
  orderReference: string | null;
  carrier: string;
  service: string;
  trackingNumber: string | null;
  trackingUrl: string | null;
  status: ShipmentStatus;
  notes: string;
  cancelReason: string;
  shippedAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  items: ShipmentItem[];
};

export type OrderShipmentState = {
  summary: FulfillmentSummary;
  shipments: Shipment[];
};

export type CancelOrderResult = {
  order: Order;
  refund: RefundRecord | null;
  restockedQuantity: number;
  cancelledShipments: number;
};

type Row = Record<string, unknown>;

const buildShipmentReference = () => {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const suffix = randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase();
  return `SHP-${stamp}-${suffix}`;
};

const mapItem = (row: Row): ShipmentItem => {
  let options: Record<string, string> = {};
  try {
    const parsed = JSON.parse(String(row["options"] ?? "{}")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      options = parsed as Record<string, string>;
    }
  } catch {
    options = {};
  }
  return {
    id: String(row["id"]),
    shipmentId: String(row["shipment_id"]),
    orderId: String(row["order_id"]),
    lineIndex: Number(row["line_index"]),
    lineKey: String(row["line_key"]),
    productId: String(row["product_id"]),
    sku: String(row["sku"]),
    name: String(row["name"]),
    options,
    quantity: Number(row["quantity"]),
    createdAt: String(row["created_at"]),
  };
};

const mapShipment = (row: Row, items: ShipmentItem[]): Shipment => ({
  id: String(row["id"]),
  reference: String(row["reference"]),
  orderId: String(row["order_id"]),
  orderReference: row["order_reference"] ? String(row["order_reference"]) : null,
  carrier: String(row["carrier"] ?? ""),
  service: String(row["service"] ?? ""),
  trackingNumber: row["tracking_number"] ? String(row["tracking_number"]) : null,
  trackingUrl: row["tracking_url"] ? String(row["tracking_url"]) : null,
  status: String(row["status"]) as ShipmentStatus,
  notes: String(row["notes"] ?? ""),
  cancelReason: String(row["cancel_reason"] ?? ""),
  shippedAt: row["shipped_at"] ? String(row["shipped_at"]) : null,
  deliveredAt: row["delivered_at"] ? String(row["delivered_at"]) : null,
  cancelledAt: row["cancelled_at"] ? String(row["cancelled_at"]) : null,
  createdBy: row["created_by"] ? String(row["created_by"]) : null,
  createdAt: String(row["created_at"]),
  updatedAt: String(row["updated_at"]),
  items,
});

const attachItems = async (db: Db, rows: Row[]): Promise<Shipment[]> => {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => String(row["id"]));
  const placeholders = ids.map(() => "?").join(", ");
  const itemRows = await db
    .prepare(
      `SELECT * FROM shipment_items WHERE shipment_id IN (${placeholders}) ORDER BY line_index ASC, seq ASC`,
    )
    .all<Row>(...ids);
  const byShipment = new Map<string, ShipmentItem[]>();
  for (const itemRow of itemRows) {
    const item = mapItem(itemRow);
    const list = byShipment.get(item.shipmentId) ?? [];
    list.push(item);
    byShipment.set(item.shipmentId, list);
  }
  return rows.map((row) => mapShipment(row, byShipment.get(String(row["id"])) ?? []));
};

export const getShipment = async (id: string): Promise<Shipment | null> => {
  const db = openDb();
  const row = await db
    .prepare(
      `SELECT s.*, o.reference AS order_reference FROM shipments s
       JOIN orders o ON o.id = s.order_id WHERE s.id = ?`,
    )
    .get<Row>(id);
  if (!row) return null;
  return (await attachItems(db, [row]))[0] ?? null;
};

export const listShipments = async (filter?: {
  orderId?: string | undefined;
  status?: string | undefined;
  limit?: number | undefined;
}): Promise<Shipment[]> => {
  const db = openDb();
  const where: string[] = [];
  const params: string[] = [];
  if (filter?.orderId) {
    where.push("s.order_id = ?");
    params.push(filter.orderId);
  }
  const status = SHIPMENT_STATUSES.includes(filter?.status as ShipmentStatus)
    ? (filter?.status as ShipmentStatus)
    : undefined;
  if (status) {
    where.push("s.status = ?");
    params.push(status);
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const ordering = filter?.orderId
    ? "s.created_at ASC, s.seq ASC"
    : "s.created_at DESC, s.seq DESC";
  const limit = Math.min(Math.max(filter?.limit ?? 200, 1), 500);
  const rows = await db
    .prepare(
      `SELECT s.*, o.reference AS order_reference FROM shipments s
       JOIN orders o ON o.id = s.order_id ${clause} ORDER BY ${ordering} LIMIT ?`,
    )
    .all<Row>(...params, limit);
  return attachItems(db, rows);
};

export const getOrderShipmentState = async (order: Order): Promise<OrderShipmentState> => {
  const shipments = await listShipments({ orderId: order.id });
  const summary = buildFulfillmentSummary(
    order.lines,
    shipments.map((shipment) => ({
      status: shipment.status,
      items: shipment.items.map((item) => ({
        lineIndex: item.lineIndex,
        lineKey: item.lineKey,
        quantity: item.quantity,
      })),
    })),
  );
  return { summary, shipments };
};

export const shipmentEmailInfo = (shipment: Shipment): ShipmentEmailInfo => ({
  id: shipment.id,
  reference: shipment.reference,
  carrier: shipment.carrier,
  service: shipment.service,
  trackingNumber: shipment.trackingNumber,
  trackingUrl: shipment.trackingUrl,
  items: shipment.items.map((item) => ({
    name: item.name,
    options: normalizeOptions(item.options),
    quantity: item.quantity,
  })),
});

const cleanTrackingUrl = (value: string | null | undefined): string | null => {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Tracking URL must be a valid http(s) link.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Tracking URL must be a valid http(s) link.");
  }
  return parsed.toString();
};

const recomputeOrderFulfillmentInTransaction = async (
  db: Db,
  orderId: string,
  options?: { actor?: string | undefined; now?: Date | undefined },
): Promise<Order | null> => {
  const order = await getOrder(orderId);
  if (!order) return null;
  const state = await getOrderShipmentState(order);
  const row = await db
    .prepare("SELECT fulfilled_by_shipments FROM orders WHERE id = ?")
    .get<{ fulfilled_by_shipments: number | null }>(orderId);
  const autoFulfilled = Number(row?.fulfilled_by_shipments ?? 0) === 1;
  const actor = options?.actor ?? "system";
  const timestamp = (options?.now ?? new Date()).toISOString();

  if (state.summary.allShipped) {
    if (order.status === "paid") {
      await db
        .prepare(
          "UPDATE orders SET status = 'fulfilled', fulfilled_by_shipments = 1, updated_at = ? WHERE id = ?",
        )
        .run(timestamp, orderId);
      await recordAudit({
        actor,
        action: "order.status.fulfilled",
        entity: "order",
        entityId: orderId,
        details: { automatic: true },
      });
      await recordOrderEvent(
        {
          orderId,
          type: "order_fulfilled",
          title: "Order fulfilled",
          description: "All items have been shipped.",
          metadata: { automatic: true },
          actor,
          createdAt: timestamp,
        },
        db,
      );
    }
  } else if (order.status === "fulfilled" && autoFulfilled) {
    await db
      .prepare(
        "UPDATE orders SET status = 'paid', fulfilled_by_shipments = 0, updated_at = ? WHERE id = ?",
      )
      .run(timestamp, orderId);
    await recordAudit({
      actor,
      action: "order.status.paid",
      entity: "order",
      entityId: orderId,
      details: { automatic: true, reason: "shipments_incomplete" },
    });
    await recordOrderEvent(
      {
        orderId,
        type: "status_paid",
        title: "Order reopened",
        description: "A shipment was cancelled, so the order is awaiting fulfillment again.",
        metadata: { automatic: true, from: "fulfilled", to: "paid" },
        actor,
        createdAt: timestamp,
      },
      db,
    );
  }
  return getOrder(orderId);
};

export const createShipment = async (input: {
  orderId: string;
  items: Array<{ lineIndex: number; quantity: number }>;
  carrier: string;
  service?: string | undefined;
  trackingNumber?: string | null | undefined;
  trackingUrl?: string | null | undefined;
  notes?: string | undefined;
  status?: "pending" | "shipped" | undefined;
  actor: string;
  origin?: string | undefined;
  now?: Date | undefined;
}): Promise<Shipment> => {
  const db = openDb();
  const now = input.now ?? new Date();
  const timestamp = now.toISOString();
  const status: ShipmentStatus = input.status === "pending" ? "pending" : "shipped";
  const carrier = input.carrier.trim();
  if (carrier.length < 2) throw new Error("Carrier is required.");
  const service = (input.service ?? "").trim();
  const trackingNumber = (input.trackingNumber ?? "").trim() || null;
  const trackingUrl = cleanTrackingUrl(input.trackingUrl);
  const notes = (input.notes ?? "").trim().slice(0, 500);

  return transaction(db, async () => {
    const order = await getOrder(input.orderId);
    if (!order) throw new Error("Order not found.");
    if (!["paid", "fulfilled", "partially_refunded"].includes(order.status)) {
      throw new Error("Only paid orders can be fulfilled.");
    }
    if (input.items.length === 0) throw new Error("Select at least one item to ship.");

    const state = await getOrderShipmentState(order);
    const seen = new Set<number>();
    const lines = input.items.map((requested) => {
      if (!Number.isInteger(requested.lineIndex) || !Number.isInteger(requested.quantity)) {
        throw new Error("Shipment quantities must be whole numbers.");
      }
      if (seen.has(requested.lineIndex)) {
        throw new Error("Duplicate shipment line. Combine quantities into one line.");
      }
      seen.add(requested.lineIndex);
      const lineState = state.summary.lines[requested.lineIndex];
      if (!lineState) throw new Error("One of the selected items is not part of this order.");
      if (requested.quantity < 1) {
        throw new Error("Shipment quantity must be at least 1.");
      }
      if (requested.quantity > lineState.remaining) {
        throw new Error(
          lineState.remaining === 0
            ? `${lineState.name} has already been fully allocated to shipments.`
            : `Only ${lineState.remaining} × ${lineState.name} remaining to ship.`,
        );
      }
      const orderLine = order.lines[requested.lineIndex]!;
      return {
        lineIndex: requested.lineIndex,
        lineKey: orderLineKey(orderLine),
        productId: orderLine.productId,
        sku: orderLine.sku,
        name: orderLine.name,
        options: normalizeOptions(orderLine.options),
        quantity: requested.quantity,
      };
    });

    const id = randomUUID();
    const reference = buildShipmentReference();
    await db
      .prepare(
        `INSERT INTO shipments
          (id, reference, order_id, carrier, service, tracking_number, tracking_url, status, notes, cancel_reason, shipped_at, delivered_at, cancelled_at, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, NULL, NULL, ?, ?, ?)`,
      )
      .run(
        id,
        reference,
        order.id,
        carrier,
        service,
        trackingNumber,
        trackingUrl,
        status,
        notes,
        status === "shipped" ? timestamp : null,
        input.actor,
        timestamp,
        timestamp,
      );
    for (const line of lines) {
      await db
        .prepare(
          `INSERT INTO shipment_items
            (id, shipment_id, order_id, line_index, line_key, product_id, sku, name, options, quantity, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          randomUUID(),
          id,
          order.id,
          line.lineIndex,
          line.lineKey,
          line.productId,
          line.sku,
          line.name,
          JSON.stringify(line.options),
          line.quantity,
          timestamp,
        );
    }

    const itemCount = lines.reduce((sum, line) => sum + line.quantity, 0);
    await recordAudit({
      actor: input.actor,
      action: status === "shipped" ? "shipment.shipped" : "shipment.created",
      entity: "shipment",
      entityId: id,
      details: {
        orderId: order.id,
        reference,
        carrier,
        service,
        trackingNumber,
        status,
        items: lines.map((line) => ({
          lineIndex: line.lineIndex,
          name: line.name,
          quantity: line.quantity,
        })),
      },
    });
    if (status === "shipped") {
      await recordOrderEvent(
        {
          orderId: order.id,
          type: "shipment_shipped",
          title: `Shipment ${reference} shipped`,
          description: `${itemCount} item(s) dispatched with ${carrier}.${trackingNumber ? ` Tracking: ${trackingNumber}.` : ""}`,
          metadata: {
            shipmentId: id,
            reference,
            carrier,
            service,
            trackingNumber,
            trackingUrl,
            items: lines.map((line) => ({
              name: line.name,
              quantity: line.quantity,
            })),
          },
          actor: input.actor,
          createdAt: timestamp,
        },
        db,
      );
    } else {
      await recordOrderEvent(
        {
          orderId: order.id,
          type: "shipment_created",
          title: `Shipment ${reference} prepared`,
          description: "A shipment has been created and is awaiting dispatch.",
          metadata: { shipmentId: id, reference, carrier, service, trackingNumber },
          actor: input.actor,
          createdAt: timestamp,
        },
        db,
      );
    }

    const shipment = (await getShipment(id))!;
    if (status === "shipped") {
      await recomputeOrderFulfillmentInTransaction(db, order.id, { actor: input.actor, now });
      const refreshed = (await getOrder(order.id))!;
      const after = await getOrderShipmentState(refreshed);
      const remainingItems = Math.max(0, after.summary.totalOrdered - after.summary.totalShipped);
      await enqueueShipmentShippedInTransaction(db, refreshed, shipmentEmailInfo(shipment), {
        remainingItems,
        origin: input.origin,
        now,
      });
    }
    return shipment;
  });
};

export const markShipmentShipped = async (
  shipmentId: string,
  input: {
    carrier?: string | undefined;
    service?: string | undefined;
    trackingNumber?: string | null | undefined;
    trackingUrl?: string | null | undefined;
    notes?: string | undefined;
    actor: string;
    origin?: string | undefined;
    now?: Date | undefined;
  },
): Promise<Shipment> => {
  const db = openDb();
  const now = input.now ?? new Date();
  const timestamp = now.toISOString();
  return transaction(db, async () => {
    const existing = await getShipment(shipmentId);
    if (!existing) throw new Error("Shipment not found.");
    if (existing.status !== "pending") {
      throw new Error(
        `Only pending shipments can be marked as shipped (currently ${existing.status}).`,
      );
    }
    const carrier = input.carrier !== undefined ? input.carrier.trim() : existing.carrier;
    if (carrier.length < 2) throw new Error("Carrier is required.");
    const service = input.service !== undefined ? input.service.trim() : existing.service;
    const trackingNumber =
      input.trackingNumber !== undefined
        ? input.trackingNumber?.trim() || null
        : existing.trackingNumber;
    const trackingUrl =
      input.trackingUrl !== undefined ? cleanTrackingUrl(input.trackingUrl) : existing.trackingUrl;
    const notes = input.notes !== undefined ? input.notes.trim().slice(0, 500) : existing.notes;

    await db
      .prepare(
        `UPDATE shipments
         SET carrier = ?, service = ?, tracking_number = ?, tracking_url = ?, notes = ?, status = 'shipped', shipped_at = ?, updated_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(carrier, service, trackingNumber, trackingUrl, notes, timestamp, timestamp, shipmentId);

    await recordAudit({
      actor: input.actor,
      action: "shipment.shipped",
      entity: "shipment",
      entityId: shipmentId,
      details: {
        orderId: existing.orderId,
        reference: existing.reference,
        carrier,
        trackingNumber,
      },
    });
    const shipment = (await getShipment(shipmentId))!;
    const itemCount = shipment.items.reduce((sum, item) => sum + item.quantity, 0);
    await recordOrderEvent(
      {
        orderId: existing.orderId,
        type: "shipment_shipped",
        title: `Shipment ${shipment.reference} shipped`,
        description: `${itemCount} item(s) dispatched with ${carrier}.${trackingNumber ? ` Tracking: ${trackingNumber}.` : ""}`,
        metadata: {
          shipmentId,
          reference: shipment.reference,
          carrier,
          service,
          trackingNumber,
          trackingUrl,
        },
        actor: input.actor,
        createdAt: timestamp,
      },
      db,
    );
    await recomputeOrderFulfillmentInTransaction(db, existing.orderId, {
      actor: input.actor,
      now,
    });
    const order = (await getOrder(existing.orderId))!;
    const after = await getOrderShipmentState(order);
    const remainingItems = Math.max(0, after.summary.totalOrdered - after.summary.totalShipped);
    await enqueueShipmentShippedInTransaction(db, order, shipmentEmailInfo(shipment), {
      remainingItems,
      origin: input.origin,
      now,
    });
    return shipment;
  });
};

export const markShipmentDelivered = async (
  shipmentId: string,
  input: {
    actor: string;
    origin?: string | undefined;
    now?: Date | undefined;
  },
): Promise<Shipment> => {
  const db = openDb();
  const now = input.now ?? new Date();
  const timestamp = now.toISOString();
  return transaction(db, async () => {
    const existing = await getShipment(shipmentId);
    if (!existing) throw new Error("Shipment not found.");
    if (existing.status === "cancelled") {
      throw new Error("Cancelled shipments cannot be marked as delivered.");
    }
    if (existing.status === "pending") {
      throw new Error("Mark the shipment as shipped before marking it delivered.");
    }
    if (existing.status === "delivered") return existing;

    await db
      .prepare(
        `UPDATE shipments SET status = 'delivered', delivered_at = ?, updated_at = ?
         WHERE id = ? AND status = 'shipped'`,
      )
      .run(timestamp, timestamp, shipmentId);

    await recordAudit({
      actor: input.actor,
      action: "shipment.delivered",
      entity: "shipment",
      entityId: shipmentId,
      details: { orderId: existing.orderId, reference: existing.reference },
    });
    const shipment = (await getShipment(shipmentId))!;
    await recordOrderEvent(
      {
        orderId: existing.orderId,
        type: "shipment_delivered",
        title: `Shipment ${shipment.reference} delivered`,
        description: "The shipment was delivered to the customer.",
        metadata: { shipmentId, reference: shipment.reference, carrier: shipment.carrier },
        actor: input.actor,
        createdAt: timestamp,
      },
      db,
    );
    await recomputeOrderFulfillmentInTransaction(db, existing.orderId, {
      actor: input.actor,
      now,
    });
    const order = (await getOrder(existing.orderId))!;
    await enqueueShipmentDeliveredInTransaction(db, order, shipmentEmailInfo(shipment), {
      origin: input.origin,
      now,
    });
    return shipment;
  });
};

export const cancelShipment = async (
  shipmentId: string,
  input: { reason: string; actor: string; now?: Date | undefined },
): Promise<Shipment> => {
  const db = openDb();
  const now = input.now ?? new Date();
  const timestamp = now.toISOString();
  const reason = input.reason.trim().slice(0, 300);
  return transaction(db, async () => {
    const existing = await getShipment(shipmentId);
    if (!existing) throw new Error("Shipment not found.");
    if (existing.status === "cancelled") return existing;
    if (existing.status === "delivered") {
      throw new Error("Delivered shipments cannot be cancelled.");
    }
    const finalReason = reason || "Shipment cancelled";

    await db
      .prepare(
        `UPDATE shipments
         SET status = 'cancelled', cancel_reason = ?, cancelled_at = ?, updated_at = ?
         WHERE id = ? AND status IN ('pending', 'shipped')`,
      )
      .run(finalReason, timestamp, timestamp, shipmentId);

    await recordAudit({
      actor: input.actor,
      action: "shipment.cancelled",
      entity: "shipment",
      entityId: shipmentId,
      details: { orderId: existing.orderId, reference: existing.reference, reason: finalReason },
    });
    await recordOrderEvent(
      {
        orderId: existing.orderId,
        type: "shipment_cancelled",
        title: `Shipment ${existing.reference} cancelled`,
        description: `Reason: ${finalReason}`,
        metadata: { shipmentId, reference: existing.reference, reason: finalReason },
        actor: input.actor,
        createdAt: timestamp,
      },
      db,
    );
    await recomputeOrderFulfillmentInTransaction(db, existing.orderId, {
      actor: input.actor,
      now,
    });
    return (await getShipment(shipmentId))!;
  });
};

const refundedReturnQuantities = async (db: Db, orderId: string): Promise<Map<string, number>> => {
  const rows = await db
    .prepare("SELECT items FROM returns WHERE order_id = ? AND status = 'refunded'")
    .all<{ items: string }>(orderId);
  const quantities = new Map<string, number>();
  for (const row of rows) {
    let items: Array<{
      productId: string;
      options?: Record<string, string> | undefined;
      quantity: number;
    }> = [];
    try {
      const parsed = JSON.parse(row.items) as unknown;
      if (Array.isArray(parsed)) items = parsed as typeof items;
    } catch {
      items = [];
    }
    for (const item of items) {
      const key = orderLineKey({
        productId: item.productId,
        options: normalizeOptions(item.options),
      });
      quantities.set(key, (quantities.get(key) ?? 0) + Number(item.quantity ?? 0));
    }
  }
  return quantities;
};

/**
 * Cancels an order. Paid orders are refunded for the remaining refundable
 * balance first, then open shipments are cancelled and unreturned quantities
 * are posted back to inventory idempotently.
 */
export const cancelOrderWithRestock = async (input: {
  orderId: string;
  reason: string;
  actor: string;
  restock?: boolean | undefined;
  origin?: string | undefined;
  now?: Date | undefined;
}): Promise<CancelOrderResult> => {
  const db = getDb();
  const order = await getOrder(input.orderId);
  if (!order) throw new Error("Order not found.");
  const reason = input.reason.trim().slice(0, 300);
  if (reason.length < 3) {
    throw new Error("Please provide a cancellation reason (at least 3 characters).");
  }
  if (order.status === "cancelled") throw new Error("This order is already cancelled.");

  if (["pending", "failed", "expired"].includes(order.status)) {
    const updated = await setOrderStatus(order.id, "cancelled", reason, {
      actor: input.actor,
      details: { from: order.status, restock: false },
      now: input.now,
    });
    return {
      order: updated!,
      refund: null,
      restockedQuantity: 0,
      cancelledShipments: 0,
    };
  }
  if (!["paid", "fulfilled", "partially_refunded"].includes(order.status)) {
    throw new Error(`Orders with status "${order.status}" cannot be cancelled here.`);
  }

  const returns = await import("./returns.server");
  const refundable = await returns.getRefundableAmount(order.id);
  if (refundable <= 0) {
    throw new Error("This order has no refundable balance remaining to cancel.");
  }
  const refund = await returns.createRefund({
    orderId: order.id,
    returnId: null,
    amount: refundable,
    reason: `Order cancelled: ${reason}`.slice(0, 300),
    actor: input.actor,
  });

  const restock = input.restock !== false;
  const now = input.now ?? new Date();
  const timestamp = now.toISOString();

  const result = await transaction(db, async () => {
    const fromStatus = order.status;
    const openShipments = await db
      .prepare(
        "SELECT id, reference FROM shipments WHERE order_id = ? AND status IN ('pending', 'shipped') ORDER BY created_at ASC",
      )
      .all<{ id: string; reference: string }>(order.id);
    for (const shipment of openShipments) {
      await db
        .prepare(
          `UPDATE shipments
           SET status = 'cancelled', cancel_reason = ?, cancelled_at = ?, updated_at = ?
           WHERE id = ? AND status IN ('pending', 'shipped')`,
        )
        .run(`Order cancelled: ${reason}`, timestamp, timestamp, shipment.id);
      await recordOrderEvent(
        {
          orderId: order.id,
          type: "shipment_cancelled",
          title: `Shipment ${shipment.reference} cancelled`,
          description: "The shipment was cancelled with the order.",
          metadata: { shipmentId: shipment.id, reference: shipment.reference, reason },
          actor: input.actor,
          createdAt: timestamp,
        },
        db,
      );
    }

    let restockedQuantity = 0;
    if (restock) {
      const alreadyRestocked = await refundedReturnQuantities(db, order.id);
      for (let lineIndex = 0; lineIndex < order.lines.length; lineIndex += 1) {
        const line = order.lines[lineIndex]!;
        const key = orderLineKey(line);
        const returned = alreadyRestocked.get(key) ?? 0;
        const quantity = line.quantity - returned;
        if (quantity <= 0) continue;
        const movement = await applyInventoryMovement(db, {
          productId: line.productId,
          sku: line.sku,
          delta: quantity,
          reason: "cancellation",
          orderId: order.id,
          referenceType: "order",
          referenceId: order.id,
          actor: input.actor,
          idempotencyKey: `order:${order.id}:cancel_restock:${lineIndex}`,
        });
        if (movement) restockedQuantity += quantity;
      }
    }

    await db
      .prepare(
        "UPDATE orders SET status = 'cancelled', fulfilled_by_shipments = 0, updated_at = ? WHERE id = ?",
      )
      .run(timestamp, order.id);

    await recordAudit({
      actor: input.actor,
      action: "order.cancelled",
      entity: "order",
      entityId: order.id,
      details: {
        fromStatus,
        reason,
        refundId: refund.id,
        refundAmount: refundable,
        restocked: restock,
        restockedQuantity,
        cancelledShipments: openShipments.length,
      },
    });
    await recordOrderEvent(
      {
        orderId: order.id,
        type: "order_cancelled",
        title: "Order cancelled",
        description: `Reason: ${reason}.${restock ? " Items were returned to stock." : ""}`,
        metadata: {
          reason,
          refundId: refund.id,
          refundAmount: refundable,
          restocked: restock,
          restockedQuantity,
        },
        actor: input.actor,
        createdAt: timestamp,
      },
      db,
    );

    const updated = (await getOrder(order.id))!;
    await enqueueOrderCancelledInTransaction(
      db,
      updated,
      { reason, refundAmount: refundable, restocked: restock },
      { origin: input.origin, now },
    );
    return { order: updated, restockedQuantity, cancelledShipments: openShipments.length };
  });

  return {
    order: result.order,
    refund,
    restockedQuantity: result.restockedQuantity,
    cancelledShipments: result.cancelledShipments,
  };
};
