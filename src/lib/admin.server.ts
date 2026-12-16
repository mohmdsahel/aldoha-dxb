import { randomUUID } from "node:crypto";
import { getDb, nowIso } from "./db.server";
import { requirePermission } from "./auth.server";
import { recordAudit, type Order, type OrderStatus } from "./orders.server";
import { isRole, ROLES, type Role } from "./rbac";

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

export type InventoryRow = {
  productId: string;
  sku: string;
  name: string;
  category: string;
  inStock: boolean;
  price: number;
  image: string;
  loggedAdjustments: number;
};

export type InventoryLogRow = {
  id: string;
  productId: string;
  sku: string;
  delta: number;
  reason: string;
  orderId: string | null;
  createdAt: string;
};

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
  refunded: number;
  disputesOpen: number;
  returnsOpen: number;
  usersTotal: number;
  activePromotions: number;
  fraudFlags: number;
  recentOrders: Order[];
  stripeConfigured: boolean;
  demoPaymentsEnabled: boolean;
  focus6Configured: boolean;
};

export type ReportSummary = {
  revenue: number;
  discounts: number;
  refunds: number;
  orderCount: number;
  averageOrderValue: number;
  byDay: Array<{ day: string; orders: number; revenue: number }>;
  topProducts: Array<{ productId: string; name: string; quantity: number; revenue: number }>;
  byStatus: Array<{ status: string; count: number }>;
};

export type AdminSettings = {
  appOrigin: string | null;
  dbPath: string | null;
  stripeConfigured: boolean;
  stripeWebhookConfigured: boolean;
  demoPaymentsEnabled: boolean;
  focus6Configured: boolean;
  focus6Url: string | null;
  adminSeedConfigured: boolean;
  nodeEnv: string;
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
  requirePermission("orders.read");
  const orders = await import("./orders.server");
  const payments = await import("./payments.server");
  const focus6 = await import("./focus6.server");
  const database = db();

  const count = (sql: string) =>
    Number((database.prepare(sql).get() as { n: number }).n);
  const orderList = orders.listOrders({ limit: 500 });
  const revenue = orderList
    .filter((order) => SETTLED.includes(order.status))
    .reduce((sum, order) => sum + Math.max(0, order.subtotal - order.discount), 0);
  const refundedRow = database
    .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE status = 'succeeded'")
    .get() as { total: number };

  return {
    ordersTotal: count("SELECT COUNT(*) AS n FROM orders"),
    ordersPaid: count("SELECT COUNT(*) AS n FROM orders WHERE status IN ('paid','fulfilled','partially_refunded','refunded','disputed')"),
    ordersPending: count("SELECT COUNT(*) AS n FROM orders WHERE status = 'pending'"),
    revenue,
    refunded: Number(refundedRow.total),
    disputesOpen: count("SELECT COUNT(*) AS n FROM disputes WHERE status NOT IN ('won','lost','warning_closed','charge_refunded')"),
    returnsOpen: count("SELECT COUNT(*) AS n FROM returns WHERE status IN ('requested','approved','received')"),
    usersTotal: count("SELECT COUNT(*) AS n FROM users"),
    activePromotions: count("SELECT COUNT(*) AS n FROM promotions WHERE active = 1"),
    fraudFlags: count("SELECT COUNT(*) AS n FROM fraud_flags"),
    recentOrders: orderList.slice(0, 10),
    stripeConfigured: payments.isStripeConfigured(),
    demoPaymentsEnabled: payments.isDemoPaymentsEnabled(),
    focus6Configured: focus6.focus6Config() !== null,
  };
};

export const listAdminOrders = async (filter?: {
  status?: OrderStatus | undefined;
  email?: string | undefined;
  limit?: number | undefined;
}): Promise<Order[]> => {
  requirePermission("orders.read");
  const orders = await import("./orders.server");
  return orders.listOrders({
    status: filter?.status,
    email: filter?.email?.trim() || undefined,
    limit: filter?.limit ?? 200,
  });
};

const ALLOWED_MANUAL_TRANSITIONS: Record<string, OrderStatus[]> = {
  pending: ["cancelled"],
  paid: ["fulfilled", "cancelled"],
  fulfilled: ["paid"],
};

export const updateOrderStatus = async (input: {
  orderId: string;
  status: OrderStatus;
  reason?: string;
}): Promise<Order> => {
  const actor = requirePermission("orders.write");
  const orders = await import("./orders.server");
  const order = orders.getOrder(input.orderId);
  if (!order) throw new Error("Order not found.");
  const allowed = ALLOWED_MANUAL_TRANSITIONS[order.status] ?? [];
  if (!allowed.includes(input.status)) {
    throw new Error(`Cannot change an order from ${order.status} to ${input.status}.`);
  }
  const now = nowIso();
  db().prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?").run(
    input.status,
    now,
    order.id,
  );
  recordAudit({
    actor: `user:${actor.id}`,
    action: `order.status.${input.status}`,
    entity: "order",
    entityId: order.id,
    details: { from: order.status, reason: input.reason ?? null },
  });
  return orders.getOrder(order.id)!;
};

export const listInventory = async (): Promise<{
  products: InventoryRow[];
  logs: InventoryLogRow[];
  live: boolean;
}> => {
  requirePermission("inventory.read");
  const catalogue = await import("./catalog.server");
  const { products, live } = await catalogue.loadCatalogue();
  const database = db();
  const sums = database
    .prepare("SELECT product_id, COALESCE(SUM(delta), 0) AS total FROM inventory_logs GROUP BY product_id")
    .all() as Array<{ product_id: string; total: number }>;
  const sumById = new Map(sums.map((row) => [row.product_id, Number(row.total)]));
  const logs = (
    database
      .prepare("SELECT * FROM inventory_logs ORDER BY created_at DESC LIMIT 100")
      .all() as Array<Record<string, unknown>>
  ).map((row) => ({
    id: String(row["id"]),
    productId: String(row["product_id"]),
    sku: String(row["sku"]),
    delta: Number(row["delta"]),
    reason: String(row["reason"]),
    orderId: row["order_id"] ? String(row["order_id"]) : null,
    createdAt: String(row["created_at"]),
  }));
  return {
    live,
    products: products.map((product) => ({
      productId: product.id,
      sku: product.sku,
      name: product.name,
      category: product.category,
      inStock: product.inStock,
      price: product.price,
      image: product.image,
      loggedAdjustments: sumById.get(product.id) ?? 0,
    })),
    logs,
  };
};

export const adjustInventory = async (input: {
  productId: string;
  delta: number;
  reason: string;
}): Promise<{ ok: true }> => {
  const actor = requirePermission("inventory.write");
  const { shopProducts } = await import("./shop-data");
  const product = shopProducts.find((item) => item.id === input.productId);
  if (!product) throw new Error("Product not found.");
  if (!Number.isInteger(input.delta) || input.delta === 0) {
    throw new Error("Adjustment must be a non-zero whole number.");
  }
  const database = db();
  database
    .prepare(
      `INSERT INTO inventory_logs (id, product_id, sku, delta, reason, order_id, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?)`,
    )
    .run(randomUUID(), product.id, product.sku, input.delta, input.reason.trim().slice(0, 200) || "manual_adjustment", nowIso());
  recordAudit({
    actor: `user:${actor.id}`,
    action: "inventory.adjusted",
    entity: "product",
    entityId: product.id,
    details: { sku: product.sku, delta: input.delta, reason: input.reason },
  });
  return { ok: true };
};

export const reconcileOrderPayment = async (orderId: string): Promise<Order> => {
  const actor = requirePermission("payments.write");
  const orders = await import("./orders.server");
  const payments = await import("./payments.server");
  const order = orders.getOrder(orderId);
  if (!order) throw new Error("Order not found.");
  if (order.status !== "pending" || order.paymentMode !== "stripe" || !order.paymentRef) {
    return order;
  }
  if (!payments.isStripeConfigured()) {
    throw new Error("Stripe is not configured; cannot reconcile with provider.");
  }
  const session = await payments.retrieveStripeSession(order.paymentRef);
  if (session.status === "complete" && session.payment_status === "paid") {
    orders.markOrderPaid({
      orderId: order.id,
      provider: "stripe",
      providerRef: session.id,
      paymentIntentId:
        typeof session.payment_intent === "string" ? session.payment_intent : null,
      ...(typeof session.amount_total === "number" ? { amount: session.amount_total } : {}),
      ...(typeof session.currency === "string" ? { currency: session.currency } : {}),
    });
  } else if (session.status === "expired") {
    orders.setOrderStatus(order.id, "expired", "manual_reconciliation");
  }
  recordAudit({
    actor: `user:${actor.id}`,
    action: "payment.reconciled",
    entity: "order",
    entityId: order.id,
    details: { sessionId: order.paymentRef, sessionStatus: session.status ?? null },
  });
  return orders.getOrder(order.id)!;
};

export const listAudit = async (limit = 100): Promise<AuditRow[]> => {
  requirePermission("reports.read");
  const clamped = Math.min(Math.max(limit, 1), 500);
  const rows = db()
    .prepare("SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?")
    .all(clamped) as Array<Record<string, unknown>>;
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
  requirePermission("users.read");
  const rows = db().prepare("SELECT * FROM users ORDER BY created_at DESC LIMIT 500").all() as Array<
    Record<string, unknown>
  >;
  return rows.map(rowToUser);
};

export const setUserRole = async (input: {
  userId: string;
  role: Role;
}): Promise<AdminUser> => {
  const actor = requirePermission("users.write");
  if (!ROLES.includes(input.role)) throw new Error("Invalid role.");
  if (input.userId === actor.id) throw new Error("You cannot change your own role.");
  const target = db().prepare("SELECT * FROM users WHERE id = ?").get(input.userId) as
    | Record<string, unknown>
    | undefined;
  if (!target) throw new Error("User not found.");
  db().prepare("UPDATE users SET role = ?, updated_at = ? WHERE id = ?").run(
    input.role,
    nowIso(),
    input.userId,
  );
  recordAudit({
    actor: `user:${actor.id}`,
    action: "user.role_changed",
    entity: "user",
    entityId: input.userId,
    details: { from: target["role"], to: input.role },
  });
  return rowToUser(db().prepare("SELECT * FROM users WHERE id = ?").get(input.userId) as Record<string, unknown>);
};

export const setUserStatus = async (input: {
  userId: string;
  status: "active" | "suspended";
}): Promise<AdminUser> => {
  const actor = requirePermission("users.write");
  if (input.userId === actor.id) throw new Error("You cannot change your own account status.");
  const target = db().prepare("SELECT id FROM users WHERE id = ?").get(input.userId);
  if (!target) throw new Error("User not found.");
  db().prepare("UPDATE users SET status = ?, updated_at = ? WHERE id = ?").run(
    input.status,
    nowIso(),
    input.userId,
  );
  if (input.status === "suspended") {
    db().prepare("DELETE FROM sessions WHERE user_id = ?").run(input.userId);
  }
  recordAudit({
    actor: `user:${actor.id}`,
    action: "user.status_changed",
    entity: "user",
    entityId: input.userId,
    details: { status: input.status },
  });
  return rowToUser(db().prepare("SELECT * FROM users WHERE id = ?").get(input.userId) as Record<string, unknown>);
};

export const getReports = async (): Promise<ReportSummary> => {
  requirePermission("reports.read");
  const orders = await import("./orders.server");
  const { shopProducts } = await import("./shop-data");
  const categoryById = new Map(shopProducts.map((product) => [product.id, product.category]));
  const all = orders.listOrders({ limit: 1000 });
  const settled = all.filter((order) => SETTLED.includes(order.status));

  const byDayMap = new Map<string, { orders: number; revenue: number }>();
  const productMap = new Map<string, { name: string; quantity: number; revenue: number }>();
  const statusMap = new Map<string, number>();
  let revenue = 0;
  let discounts = 0;

  for (const order of all) {
    statusMap.set(order.status, (statusMap.get(order.status) ?? 0) + 1);
    if (!SETTLED.includes(order.status)) continue;
    const total = Math.max(0, order.subtotal - order.discount);
    revenue += total;
    discounts += order.discount;
    const day = order.createdAt.slice(0, 10);
    const entry = byDayMap.get(day) ?? { orders: 0, revenue: 0 };
    entry.orders += 1;
    entry.revenue += total;
    byDayMap.set(day, entry);
    for (const line of order.lines) {
      const product = productMap.get(line.productId) ?? {
        name: line.name,
        quantity: 0,
        revenue: 0,
      };
      product.quantity += line.quantity;
      product.revenue += line.unitAmount * line.quantity;
      productMap.set(line.productId, product);
    }
  }

  const refundedRow = db()
    .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE status = 'succeeded'")
    .get() as { total: number };

  return {
    revenue,
    discounts,
    refunds: Number(refundedRow.total),
    orderCount: settled.length,
    averageOrderValue: settled.length ? Math.round(revenue / settled.length) : 0,
    byDay: [...byDayMap.entries()]
      .map(([day, value]) => ({ day, ...value }))
      .sort((a, b) => a.day.localeCompare(b.day))
      .slice(-30),
    topProducts: [...productMap.entries()]
      .map(([productId, value]) => ({ productId, ...value, category: categoryById.get(productId) ?? "" }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 10),
    byStatus: [...statusMap.entries()].map(([status, count]) => ({ status, count })),
  };
};

export const getAdminSettings = async (): Promise<AdminSettings> => {
  requirePermission("settings.read");
  const payments = await import("./payments.server");
  const focus6 = await import("./focus6.server");
  return {
    appOrigin: process.env["APP_ORIGIN"]?.trim() || null,
    dbPath: process.env["ORDERS_DB_PATH"]?.trim() || null,
    stripeConfigured: payments.isStripeConfigured(),
    stripeWebhookConfigured: payments.stripeWebhookSecret() !== null,
    demoPaymentsEnabled: payments.isDemoPaymentsEnabled(),
    focus6Configured: focus6.focus6Config() !== null,
    focus6Url: process.env["FOCUS6_API_URL"]?.trim() || null,
    adminSeedConfigured: Boolean(process.env["ADMIN_EMAIL"]?.trim() && process.env["ADMIN_PASSWORD"]),
    nodeEnv: process.env["NODE_ENV"] ?? "development",
  };
};

export const listFraudFlags = async (): Promise<
  Array<{ id: string; orderId: string | null; email: string | null; ip: string | null; score: number; decision: string; reasons: string[]; createdAt: string }>
> => {
  requirePermission("orders.read");
  const rows = db().prepare("SELECT * FROM fraud_flags ORDER BY created_at DESC LIMIT 200").all() as Array<
    Record<string, unknown>
  >;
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
