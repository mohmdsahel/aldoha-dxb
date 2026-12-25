import { getDb, nowIso } from "./db.server";
import { requirePermission } from "./auth.server";
import {
  adjustProductStock,
  listInventoryItems,
  type InventoryItemRow,
  type InventoryMovementLogRow,
} from "./inventory.server";
import { recordAudit, type Order, type OrderStatus } from "./orders.server";
import { orderNetAmount, orderTotalAmount } from "./pricing";
import type { TaxSettings } from "./pricing";
import { isRole, ROLES, type Role } from "./rbac";
import type { FulfillmentSummary } from "./fulfillment";
import type { CancelOrderResult, Shipment } from "./fulfillment.server";
import type { OrderEvent } from "./order-events.server";
import type { DocumentSummary } from "./invoicing";
import type { AnyTaxDocument } from "./invoicing";
import type { RefundRecord, ReturnRecord } from "./returns.server";
import type {
  EmailConfigStatus,
  EmailOutboxRow,
  EmailProcessResult,
  EmailStats,
} from "./email.server";

const db = () => getDb();

export type AdminUser = {
  id: string;
  email: string;
  name: string;
  phone: string;
  role: Role;
  status: "active" | "suspended";
  createdAt: string;
  lastLoginAt: string | null;
};

export type InventoryRow = InventoryItemRow;
export type InventoryLogRow = InventoryMovementLogRow;

export type AuditRow = {
  id: string;
  actor: string;
  action: string;
  entity: string;
  entityId: string | null;
  details: string | null;
  createdAt: string;
};

export type DashboardStats = {
  ordersTotal: number;
  ordersPaid: number;
  ordersPending: number;
  revenue: number;
  taxCollected: number;
  refunded: number;
  disputesOpen: number;
  returnsOpen: number;
  usersTotal: number;
  activePromotions: number;
  fraudFlags: number;
  recentOrders: Order[];
  shopifyConfigured: boolean;
  stripeConfigured: boolean;
  focus6Configured: boolean;
  emailConfigured: boolean;
  emailsQueued: number;
  emailsFailed: number;
};

export type ReportSummary = {
  revenue: number;
  taxCollected: number;
  discounts: number;
  refunds: number;
  orderCount: number;
  averageOrderValue: number;
  byDay: Array<{ day: string; orders: number; revenue: number }>;
  topProducts: Array<{
    productId: string;
    name: string;
    category: string;
    quantity: number;
    revenue: number;
  }>;
  byStatus: Array<{ status: string; count: number }>;
};

export type AdminSettings = {
  appOrigin: string | null;
  database: string | null;
  mediaStorage: "Supabase Storage" | "Local disk";
  shopifyConfigured: boolean;
  shopifyStoreDomain: string | null;
  shopifyApiVersion: string | null;
  stripeConfigured: boolean;
  stripeWebhookConfigured: boolean;
  focus6Configured: boolean;
  focus6Url: string | null;
  adminSeedConfigured: boolean;
  nodeEnv: string;
  emailConfigured: boolean;
  emailProvider: "resend";
  emailFrom: string | null;
  emailReplyTo: string | null;
  emailsQueued: number;
  emailsFailed: number;
  emailsSent: number;
};

export type AdminFulfillmentQueueItem = {
  order: Order;
  fulfillment: FulfillmentSummary;
  shipments: Shipment[];
};

export type AdminFulfillmentWorkspace = {
  queue: AdminFulfillmentQueueItem[];
  recentShipments: Shipment[];
};

export type AdminOrderEvent = Pick<
  OrderEvent,
  "id" | "type" | "title" | "description" | "visibleToCustomer" | "actor" | "createdAt"
>;

export type AdminOrderDetail = {
  order: Order;
  events: AdminOrderEvent[];
  shipments: Shipment[];
  fulfillment: FulfillmentSummary;
  returns: ReturnRecord[];
  refunds: RefundRecord[];
  documents: DocumentSummary[];
};

export type AdminPackingSlip = {
  order: Order;
  fulfillment: FulfillmentSummary;
  shipments: Shipment[];
  seller: TaxSettings;
  generatedAt: string;
};

export type AdminEmailWorkspace = {
  rows: EmailOutboxRow[];
  stats: EmailStats;
  config: EmailConfigStatus;
};

const SETTLED: OrderStatus[] = ["paid", "fulfilled", "partially_refunded", "refunded", "disputed"];

const rowToUser = (row: Record<string, unknown>): AdminUser => ({
  id: String(row["id"]),
  email: String(row["email"]),
  name: String(row["name"]),
  phone: String(row["phone"] ?? ""),
  role: isRole(row["role"]) ? row["role"] : "customer",
  status: row["status"] === "suspended" ? "suspended" : "active",
  createdAt: String(row["created_at"]),
  lastLoginAt: row["last_login_at"] ? String(row["last_login_at"]) : null,
});

export const getDashboard = async (): Promise<DashboardStats> => {
  await requirePermission("orders.read");
  const orders = await import("./orders.server");
  const payments = await import("./payments.server");
  const focus6 = await import("./focus6.server");
  const shopify = await import("./shopify.server");
  const email = await import("./email.server");
  const database = db();
  const emailStats = await email.getEmailStats();

  const count = async (sql: string): Promise<number> => {
    const row = await database.prepare(sql).get<{ n: string }>();
    return Number(row?.n ?? 0);
  };
  const orderList = await orders.listOrders({ limit: 500 });
  const settledOrders = orderList.filter((order) => SETTLED.includes(order.status));
  const revenue = settledOrders.reduce((sum, order) => sum + orderNetAmount(order), 0);
  const taxCollected = settledOrders.reduce(
    (sum, order) => sum + Math.max(0, order.taxAmount ?? 0),
    0,
  );
  const refundedRow = await database
    .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE status = 'succeeded'")
    .get<{ total: string }>();

  return {
    ordersTotal: await count("SELECT COUNT(*) AS n FROM orders"),
    ordersPaid: await count(
      "SELECT COUNT(*) AS n FROM orders WHERE status IN ('paid','fulfilled','partially_refunded','refunded','disputed')",
    ),
    ordersPending: await count("SELECT COUNT(*) AS n FROM orders WHERE status = 'pending'"),
    revenue,
    taxCollected,
    refunded: Number(refundedRow?.total ?? 0),
    disputesOpen: await count(
      "SELECT COUNT(*) AS n FROM disputes WHERE status NOT IN ('won','lost','warning_closed','charge_refunded')",
    ),
    returnsOpen: await count(
      "SELECT COUNT(*) AS n FROM returns WHERE status IN ('requested','approved','received')",
    ),
    usersTotal: await count("SELECT COUNT(*) AS n FROM users"),
    activePromotions: await count("SELECT COUNT(*) AS n FROM promotions WHERE active = 1"),
    fraudFlags: await count("SELECT COUNT(*) AS n FROM fraud_flags"),
    recentOrders: orderList.slice(0, 10),
    shopifyConfigured: shopify.isShopifyConfigured(),
    stripeConfigured: payments.isStripeConfigured(),
    focus6Configured: focus6.focus6Config() !== null,
    emailConfigured: emailStats.configured,
    emailsQueued: emailStats.counts.queued,
    emailsFailed: emailStats.counts.failed,
  };
};

export const listAdminOrders = async (filter?: {
  status?: OrderStatus | undefined;
  email?: string | undefined;
  limit?: number | undefined;
}): Promise<Order[]> => {
  await requirePermission("orders.read");
  const orders = await import("./orders.server");
  return await orders.listOrders({
    status: filter?.status,
    email: filter?.email?.trim() || undefined,
    limit: filter?.limit ?? 200,
  });
};

const ALLOWED_MANUAL_TRANSITIONS: Record<string, OrderStatus[]> = {
  pending: ["cancelled"],
  paid: ["fulfilled"],
  fulfilled: ["paid"],
};

export const updateOrderStatus = async (input: {
  orderId: string;
  status: OrderStatus;
  reason?: string;
}): Promise<Order> => {
  const actor = await requirePermission("orders.write");
  const orders = await import("./orders.server");
  const payments = await import("./payments.server");
  const order = await orders.getOrder(input.orderId);
  if (!order) throw new Error("Order not found.");
  const allowed = ALLOWED_MANUAL_TRANSITIONS[order.status] ?? [];
  if (!allowed.includes(input.status)) {
    throw new Error(`Cannot change an order from ${order.status} to ${input.status}.`);
  }
  if (
    input.status === "cancelled" &&
    order.paymentMode === "stripe" &&
    order.paymentRef &&
    payments.isStripeConfigured()
  ) {
    try {
      await payments.expireStripeCheckoutSession(order.paymentRef);
    } catch (error) {
      console.error("Failed to expire Stripe checkout session during cancellation", error);
    }
  }
  if (
    input.status === "paid" &&
    order.status === "fulfilled" &&
    Number(
      (
        await db()
          .prepare("SELECT fulfilled_by_shipments FROM orders WHERE id = ?")
          .get<{ fulfilled_by_shipments: boolean | number | null }>(order.id)
      )?.fulfilled_by_shipments ?? 0,
    ) === 1
  ) {
    throw new Error(
      "This order was fulfilled automatically by its shipments. Cancel a shipment to reopen it.",
    );
  }
  const updated = await orders.setOrderStatus(order.id, input.status, input.reason, {
    actor: `user:${actor.id}`,
    details: { from: order.status },
  });
  return updated!;
};

const flushEmailOutbox = async (limit = 10): Promise<void> => {
  try {
    const email = await import("./email.server");
    await email.processEmailOutbox({ limit });
  } catch (error) {
    console.error("Email outbox processing failed after admin action", error);
  }
};

export const listFulfillmentWorkspace = async (): Promise<AdminFulfillmentWorkspace> => {
  await requirePermission("fulfillment.read");
  const orders = await import("./orders.server");
  const fulfillment = await import("./fulfillment.server");
  const all = await orders.listOrders({ limit: 400 });
  const queue: AdminFulfillmentQueueItem[] = [];
  for (const order of all) {
    if (order.status !== "paid" && order.status !== "partially_refunded") continue;
    const state = await fulfillment.getOrderShipmentState(order);
    if (state.summary.status === "fulfilled") continue;
    queue.push({ order, fulfillment: state.summary, shipments: state.shipments });
  }
  const recentShipments = await fulfillment.listShipments({ limit: 100 });
  return { queue, recentShipments };
};

export const createAdminShipment = async (input: {
  orderId: string;
  items: Array<{ lineIndex: number; quantity: number }>;
  carrier: string;
  service?: string | undefined;
  trackingNumber?: string | null | undefined;
  trackingUrl?: string | null | undefined;
  notes?: string | undefined;
  status: "pending" | "shipped";
}): Promise<Shipment> => {
  const actor = await requirePermission("fulfillment.write");
  const fulfillment = await import("./fulfillment.server");
  const notifications = await import("./notifications.server");
  const shipment = await fulfillment.createShipment({
    orderId: input.orderId,
    items: input.items,
    carrier: input.carrier,
    service: input.service,
    trackingNumber: input.trackingNumber,
    trackingUrl: input.trackingUrl,
    notes: input.notes,
    status: input.status,
    actor: `user:${actor.id}`,
    origin: notifications.resolveEmailOrigin(),
  });
  await flushEmailOutbox();
  return shipment;
};

export const markAdminShipmentShipped = async (
  shipmentId: string,
  input: {
    carrier?: string | undefined;
    service?: string | undefined;
    trackingNumber?: string | null | undefined;
    trackingUrl?: string | null | undefined;
    notes?: string | undefined;
  },
): Promise<Shipment> => {
  const actor = await requirePermission("fulfillment.write");
  const fulfillment = await import("./fulfillment.server");
  const notifications = await import("./notifications.server");
  const shipment = await fulfillment.markShipmentShipped(shipmentId, {
    ...input,
    actor: `user:${actor.id}`,
    origin: notifications.resolveEmailOrigin(),
  });
  await flushEmailOutbox();
  return shipment;
};

export const markAdminShipmentDelivered = async (shipmentId: string): Promise<Shipment> => {
  const actor = await requirePermission("fulfillment.write");
  const fulfillment = await import("./fulfillment.server");
  const notifications = await import("./notifications.server");
  const shipment = await fulfillment.markShipmentDelivered(shipmentId, {
    actor: `user:${actor.id}`,
    origin: notifications.resolveEmailOrigin(),
  });
  await flushEmailOutbox();
  return shipment;
};

export const cancelAdminShipment = async (input: {
  shipmentId: string;
  reason: string;
}): Promise<Shipment> => {
  const actor = await requirePermission("fulfillment.write");
  const fulfillment = await import("./fulfillment.server");
  return await fulfillment.cancelShipment(input.shipmentId, {
    reason: input.reason,
    actor: `user:${actor.id}`,
  });
};

export const cancelAdminOrder = async (input: {
  orderId: string;
  reason: string;
  restock: boolean;
}): Promise<CancelOrderResult> => {
  const actor = await requirePermission("fulfillment.write");
  const orders = await import("./orders.server");
  const payments = await import("./payments.server");
  const fulfillment = await import("./fulfillment.server");
  const notifications = await import("./notifications.server");
  const order = await orders.getOrder(input.orderId);
  if (!order) throw new Error("Order not found.");
  if (["paid", "fulfilled", "partially_refunded"].includes(order.status)) {
    const { can } = await import("./rbac");
    if (!can(actor.role, "payments.write")) {
      throw new Error("Cancelling a paid order issues a refund and requires payments permission.");
    }
  }
  if (
    order.paymentMode === "stripe" &&
    order.paymentRef &&
    order.status === "pending" &&
    payments.isStripeConfigured()
  ) {
    try {
      await payments.expireStripeCheckoutSession(order.paymentRef);
    } catch (error) {
      console.error("Failed to expire Stripe checkout session during admin cancellation", error);
    }
  }
  const result = await fulfillment.cancelOrderWithRestock({
    orderId: order.id,
    reason: input.reason,
    restock: input.restock,
    actor: `user:${actor.id}`,
    origin: notifications.resolveEmailOrigin(),
  });
  await flushEmailOutbox();
  return result;
};

export const getAdminOrderDetail = async (orderId: string): Promise<AdminOrderDetail> => {
  await requirePermission("fulfillment.read");
  const orders = await import("./orders.server");
  const fulfillment = await import("./fulfillment.server");
  const orderEvents = await import("./order-events.server");
  const returns = await import("./returns.server");
  const invoices = await import("./invoices.server");
  const order = await orders.getOrder(orderId);
  if (!order) throw new Error("Order not found.");
  const state = await fulfillment.getOrderShipmentState(order);
  return {
    order,
    events: (await orderEvents.listOrderEvents(order.id, { limit: 200 })).map(
      ({ metadata: _metadata, ...event }) => event,
    ),
    shipments: state.shipments,
    fulfillment: state.summary,
    returns: (await returns.listReturns()).filter((record) => record.orderId === order.id),
    refunds: (await returns.listRefunds()).filter((refund) => refund.orderId === order.id),
    documents: await invoices.listDocumentsForOrders([order.id]),
  };
};

export const getPackingSlip = async (orderId: string): Promise<AdminPackingSlip> => {
  await requirePermission("fulfillment.read");
  const orders = await import("./orders.server");
  const fulfillment = await import("./fulfillment.server");
  const pricing = await import("./pricing.server");
  const order = await orders.getOrder(orderId);
  if (!order) throw new Error("Order not found.");
  const state = await fulfillment.getOrderShipmentState(order);
  return {
    order,
    fulfillment: state.summary,
    shipments: state.shipments.filter((shipment) => shipment.status !== "cancelled"),
    seller: await pricing.loadTaxSettings(db()),
    generatedAt: nowIso(),
  };
};

export const listAdminEmails = async (filter?: {
  status?: string | undefined;
}): Promise<AdminEmailWorkspace> => {
  await requirePermission("emails.read");
  const email = await import("./email.server");
  return {
    rows: await email.listEmailOutbox({ status: filter?.status, limit: 300 }),
    stats: await email.getEmailStats(),
    config: await email.getEmailConfigStatus(),
  };
};

export const resendAdminEmail = async (id: string): Promise<EmailProcessResult> => {
  const actor = await requirePermission("emails.write");
  const email = await import("./email.server");
  await email.resendEmailRow(id);
  await recordAudit({
    actor: `user:${actor.id}`,
    action: "email.resent",
    entity: "email",
    entityId: id,
  });
  return email.processEmailOutbox({ limit: 10 });
};

export const retryAdminEmailQueue = async (): Promise<{
  retried: number;
  result: EmailProcessResult;
}> => {
  const actor = await requirePermission("emails.write");
  const email = await import("./email.server");
  const retried = await email.retryFailedEmailRows();
  await recordAudit({
    actor: `user:${actor.id}`,
    action: "email.queue_retried",
    entity: "email",
    entityId: null,
    details: { retried },
  });
  const result = await email.processEmailOutbox({ limit: 25 });
  return { retried, result };
};

export const processAdminEmailQueue = async (): Promise<EmailProcessResult> => {
  await requirePermission("emails.write");
  const email = await import("./email.server");
  return email.processEmailOutbox({ limit: 25 });
};

export { flushEmailOutbox };

export const listInventory = async (
  input: { query?: string | undefined; limit?: number | undefined } = {},
): Promise<{
  products: InventoryRow[];
  logs: InventoryLogRow[];
  live: boolean;
  source: "shopify" | "focus6" | "database" | "static";
  total: number;
  matching: number;
}> => {
  await requirePermission("inventory.read");
  const catalogue = await import("./catalog.server");
  const { live, source } = await catalogue.loadCatalogue();
  const result = await listInventoryItems(input);
  return {
    live,
    source,
    total: result.total,
    matching: result.matching,
    products: result.products,
    logs: result.logs,
  };
};

export const adjustInventory = async (input: {
  productId: string;
  delta: number;
  reason: string;
}): Promise<{ ok: true; quantity: number; available: number }> => {
  const actor = await requirePermission("inventory.write");
  const reason = input.reason.trim().slice(0, 200) || "manual_adjustment";
  const result = await adjustProductStock({
    productId: input.productId,
    delta: input.delta,
    reason,
    actor: `user:${actor.id}`,
  });
  await recordAudit({
    actor: `user:${actor.id}`,
    action: "inventory.adjusted",
    entity: "product",
    entityId: input.productId,
    details: {
      delta: input.delta,
      reason,
      quantity: result.quantity,
      available: result.available,
    },
  });
  return { ok: true, quantity: result.quantity, available: result.available };
};

export const reconcileOrderPayment = async (orderId: string): Promise<Order> => {
  const actor = await requirePermission("payments.write");
  const orders = await import("./orders.server");
  const payments = await import("./payments.server");
  const order = await orders.getOrder(orderId);
  if (!order) throw new Error("Order not found.");
  if (order.status !== "pending" || order.paymentMode !== "stripe" || !order.paymentRef) {
    return order;
  }
  if (!payments.isStripeConfigured()) {
    throw new Error("Stripe is not configured; cannot reconcile with provider.");
  }
  const session = await payments.retrieveStripeSession(order.paymentRef);
  if (session.status === "complete" && session.payment_status === "paid") {
    await orders.markOrderPaid({
      orderId: order.id,
      provider: "stripe",
      providerRef: session.id,
      paymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : null,
      ...(typeof session.amount_total === "number" ? { amount: session.amount_total } : {}),
      ...(typeof session.currency === "string" ? { currency: session.currency } : {}),
    });
  } else if (session.status === "expired") {
    await orders.setOrderStatus(order.id, "expired", "manual_reconciliation");
  }
  await recordAudit({
    actor: `user:${actor.id}`,
    action: "payment.reconciled",
    entity: "order",
    entityId: order.id,
    details: { sessionId: order.paymentRef, sessionStatus: session.status ?? null },
  });
  return (await orders.getOrder(order.id))!;
};

export const listAudit = async (limit = 100): Promise<AuditRow[]> => {
  await requirePermission("reports.read");
  const clamped = Math.min(Math.max(limit, 1), 500);
  const rows = await db()
    .prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?")
    .all<Record<string, unknown>>(clamped);
  return rows.map((row) => {
    let details: string | null = null;
    if (row["details"]) {
      try {
        details = JSON.stringify(JSON.parse(String(row["details"])));
      } catch {
        details = String(row["details"]);
      }
    }
    return {
      id: String(row["id"]),
      actor: String(row["actor"]),
      action: String(row["action"]),
      entity: String(row["entity"]),
      entityId: row["entity_id"] ? String(row["entity_id"]) : null,
      details,
      createdAt: String(row["created_at"]),
    };
  });
};

export const getAdminUsers = async (): Promise<AdminUser[]> => {
  await requirePermission("users.read");
  const rows = await db()
    .prepare("SELECT * FROM users ORDER BY created_at DESC LIMIT 500")
    .all<Record<string, unknown>>();
  return rows.map(rowToUser);
};

export const setUserRole = async (input: { userId: string; role: Role }): Promise<AdminUser> => {
  const actor = await requirePermission("users.write");
  if (!ROLES.includes(input.role)) throw new Error("Invalid role.");
  if (input.userId === actor.id) throw new Error("You cannot change your own role.");
  const target = await db()
    .prepare("SELECT * FROM users WHERE id = ?")
    .get<Record<string, unknown>>(input.userId);
  if (!target) throw new Error("User not found.");
  await db()
    .prepare("UPDATE users SET role = ?, updated_at = ? WHERE id = ?")
    .run(input.role, nowIso(), input.userId);
  await recordAudit({
    actor: `user:${actor.id}`,
    action: "user.role_changed",
    entity: "user",
    entityId: input.userId,
    details: { from: target["role"], to: input.role },
  });
  return rowToUser(
    (await db()
      .prepare("SELECT * FROM users WHERE id = ?")
      .get<Record<string, unknown>>(input.userId))!,
  );
};

export const setUserStatus = async (input: {
  userId: string;
  status: "active" | "suspended";
}): Promise<AdminUser> => {
  const actor = await requirePermission("users.write");
  if (input.userId === actor.id) throw new Error("You cannot change your own account status.");
  const target = await db()
    .prepare("SELECT id FROM users WHERE id = ?")
    .get<{ id: string }>(input.userId);
  if (!target) throw new Error("User not found.");
  await db()
    .prepare("UPDATE users SET status = ?, updated_at = ? WHERE id = ?")
    .run(input.status, nowIso(), input.userId);
  if (input.status === "suspended") {
    await db().prepare("DELETE FROM sessions WHERE user_id = ?").run(input.userId);
  }
  await recordAudit({
    actor: `user:${actor.id}`,
    action: "user.status_changed",
    entity: "user",
    entityId: input.userId,
    details: { status: input.status },
  });
  return rowToUser(
    (await db()
      .prepare("SELECT * FROM users WHERE id = ?")
      .get<Record<string, unknown>>(input.userId))!,
  );
};

export const getReports = async (): Promise<ReportSummary> => {
  await requirePermission("reports.read");
  const orders = await import("./orders.server");
  const { shopProducts } = await import("./shop-data");
  const categoryById = new Map(shopProducts.map((product) => [product.id, product.category]));
  const all = await orders.listOrders({ limit: 1000 });
  const settled = all.filter((order) => SETTLED.includes(order.status));

  const byDayMap = new Map<string, { orders: number; revenue: number }>();
  const productMap = new Map<string, { name: string; quantity: number; revenue: number }>();
  const statusMap = new Map<string, number>();
  let revenue = 0;
  let taxCollected = 0;
  let discounts = 0;

  for (const order of all) {
    statusMap.set(order.status, (statusMap.get(order.status) ?? 0) + 1);
    if (!SETTLED.includes(order.status)) continue;
    const orderGross = orderTotalAmount(order);
    const orderTax = Math.max(0, order.taxAmount ?? 0);
    const total = Math.max(0, orderGross - orderTax);
    revenue += total;
    taxCollected += orderTax;
    discounts += order.discount;
    const day = order.createdAt.slice(0, 10);
    const entry = byDayMap.get(day) ?? { orders: 0, revenue: 0 };
    entry.orders += 1;
    entry.revenue += total;
    byDayMap.set(day, entry);
    const inclusiveDivisor =
      order.taxInclusive && order.taxRateBp > 0 ? 10000 + order.taxRateBp : 10000;
    for (const line of order.lines) {
      const product = productMap.get(line.productId) ?? {
        name: line.name,
        quantity: 0,
        revenue: 0,
      };
      product.quantity += line.quantity;
      product.revenue +=
        order.taxInclusive && order.taxRateBp > 0
          ? Math.round((line.unitAmount * line.quantity * 10000) / inclusiveDivisor)
          : line.unitAmount * line.quantity;
      productMap.set(line.productId, product);
    }
  }

  const refundedRow = await db()
    .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE status = 'succeeded'")
    .get<{ total: string }>();

  return {
    revenue,
    taxCollected,
    discounts,
    refunds: Number(refundedRow?.total ?? 0),
    orderCount: settled.length,
    averageOrderValue: settled.length ? Math.round(revenue / settled.length) : 0,
    byDay: [...byDayMap.entries()]
      .map(([day, value]) => ({ day, ...value }))
      .sort((a, b) => a.day.localeCompare(b.day))
      .slice(-30),
    topProducts: [...productMap.entries()]
      .map(([productId, value]) => ({
        productId,
        ...value,
        category: categoryById.get(productId) ?? "",
      }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 10),
    byStatus: [...statusMap.entries()].map(([status, count]) => ({ status, count })),
  };
};

export const getAdminSettings = async (): Promise<AdminSettings> => {
  await requirePermission("settings.read");
  const payments = await import("./payments.server");
  const focus6 = await import("./focus6.server");
  const shopify = await import("./shopify.server");
  const email = await import("./email.server");
  const shopifyCfg = shopify.shopifyConfig();
  const emailConfigStatus = await email.getEmailConfigStatus();
  const emailStats = await email.getEmailStats();
  return {
    appOrigin: process.env["APP_ORIGIN"]?.trim() || null,
    database: process.env["DATABASE_URL"]?.trim() ? "Supabase Postgres" : null,
    mediaStorage: (await import("./media.server")).supabaseStorageConfig()
      ? "Supabase Storage"
      : "Local disk",
    shopifyConfigured: shopifyCfg !== null,
    shopifyStoreDomain: shopifyCfg?.domain ?? null,
    shopifyApiVersion: shopifyCfg?.apiVersion ?? null,
    stripeConfigured: payments.isStripeConfigured(),
    stripeWebhookConfigured: payments.stripeWebhookSecret() !== null,
    focus6Configured: focus6.focus6Config() !== null,
    focus6Url: process.env["FOCUS6_API_URL"]?.trim() || null,
    adminSeedConfigured: Boolean(
      process.env["ADMIN_EMAIL"]?.trim() && process.env["ADMIN_PASSWORD"],
    ),
    nodeEnv: process.env["NODE_ENV"] ?? "development",
    emailConfigured: emailConfigStatus.configured,
    emailProvider: emailConfigStatus.provider,
    emailFrom: emailConfigStatus.from,
    emailReplyTo: emailConfigStatus.replyTo,
    emailsQueued: emailStats.counts.queued,
    emailsFailed: emailStats.counts.failed,
    emailsSent: emailStats.counts.sent,
  };
};

export const listFraudFlags = async (): Promise<
  Array<{
    id: string;
    orderId: string | null;
    email: string | null;
    ip: string | null;
    score: number;
    decision: string;
    reasons: string[];
    createdAt: string;
  }>
> => {
  await requirePermission("orders.read");
  const rows = await db()
    .prepare("SELECT * FROM fraud_flags ORDER BY created_at DESC LIMIT 200")
    .all<Record<string, unknown>>();
  return rows.map((row) => ({
    id: String(row["id"]),
    orderId: row["order_id"] ? String(row["order_id"]) : null,
    email: row["email"] ? String(row["email"]) : null,
    ip: row["ip"] ? String(row["ip"]) : null,
    score: Number(row["score"]),
    decision: String(row["decision"]),
    reasons: (() => {
      try {
        return JSON.parse(String(row["reasons"])) as string[];
      } catch {
        return [];
      }
    })(),
    createdAt: String(row["created_at"]),
  }));
};
