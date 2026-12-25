import { randomUUID } from "node:crypto";
import { getDb, nowIso } from "./db.server";
import { requireUser, type SessionUser } from "./auth.server";
import {
  orderTotal,
  recordAudit,
  type Order,
  type OrderLine,
  type OrderStatus,
} from "./orders.server";
import type { AnyTaxDocument, DocumentSummary } from "./invoicing";
import type { ReturnItem, ReturnRecord } from "./returns.server";
import { hashPassword, passwordIssues, verifyPassword } from "./password";
import type { FulfillmentStatus } from "./fulfillment";
import type { Shipment, ShipmentItem } from "./fulfillment.server";
import type { OrderEvent } from "./order-events.server";

export type AddressRecord = {
  id: string;
  label: string;
  name: string;
  phone: string;
  address: string;
  city: string;
  country: string;
  isDefault: boolean;
};

export type PublicOrderLine = Omit<OrderLine, "sku">;
export type PublicReturnItem = Omit<ReturnItem, "sku">;
export type PublicReturnRecord = Omit<ReturnRecord, "items"> & { items: PublicReturnItem[] };

export type AccountShipmentItem = {
  name: string;
  options: Record<string, string>;
  quantity: number;
};

export type AccountShipment = {
  id: string;
  reference: string;
  carrier: string;
  service: string;
  status: Shipment["status"];
  trackingNumber: string | null;
  trackingUrl: string | null;
  createdAt: string;
  shippedAt: string | null;
  deliveredAt: string | null;
  items: AccountShipmentItem[];
};

export type AccountTimelineEvent = {
  id: string;
  type: string;
  title: string;
  description: string;
  createdAt: string;
};

const publicShipmentItem = (item: ShipmentItem): AccountShipmentItem => ({
  name: item.name,
  options: item.options,
  quantity: item.quantity,
});

const toPublicShipment = (shipment: Shipment): AccountShipment => ({
  id: shipment.id,
  reference: shipment.reference,
  carrier: shipment.carrier,
  service: shipment.service,
  status: shipment.status,
  trackingNumber: shipment.trackingNumber,
  trackingUrl: shipment.trackingUrl,
  createdAt: shipment.createdAt,
  shippedAt: shipment.shippedAt,
  deliveredAt: shipment.deliveredAt,
  items: shipment.items.map(publicShipmentItem),
});

const toPublicEvent = (event: OrderEvent): AccountTimelineEvent => ({
  id: event.id,
  type: event.type,
  title: event.title,
  description: event.description,
  createdAt: event.createdAt,
});

export type AccountOrder = {
  id: string;
  reference: string;
  createdAt: string;
  status: OrderStatus;
  fulfillmentStatus: FulfillmentStatus;
  paymentMode: Order["paymentMode"];
  currency: string;
  subtotal: number;
  discount: number;
  shippingName: string | null;
  shippingAmount: number;
  taxRateBp: number;
  taxAmount: number;
  taxInclusive: boolean;
  total: number;
  lines: PublicOrderLine[];
  customer: Order["customer"];
  shipments: AccountShipment[];
  events: AccountTimelineEvent[];
};

const toPublicReturn = (record: ReturnRecord): PublicReturnRecord => {
  const { items, ...rest } = record;
  return {
    ...rest,
    items: items.map(({ sku: _sku, ...item }) => item),
  };
};

export type SavedPaymentMethod = {
  id: string;
  brand: string;
  last4: string;
  expMonth: number | null;
  expYear: number | null;
  isDefault: boolean;
  createdAt: string;
};

export type AccountOverview = {
  user: SessionUser;
  orders: AccountOrder[];
  addresses: AddressRecord[];
  paymentMethods: SavedPaymentMethod[];
  returns: PublicReturnRecord[];
  refunds: Awaited<ReturnType<typeof import("./returns.server").listRefunds>>;
  documents: DocumentSummary[];
};

type Row = Record<string, unknown>;

export const getAccountOverview = async (): Promise<AccountOverview> => {
  const user = await requireUser();
  const db = getDb();
  const orders = await import("./orders.server");
  const returns = await import("./returns.server");
  const invoices = await import("./invoices.server");
  const fulfillment = await import("./fulfillment.server");
  const orderEvents = await import("./order-events.server");

  const orderRows = await orders.listOrders({ userId: user.id, limit: 200 });
  const myOrders: AccountOrder[] = [];
  for (const order of orderRows) {
    const shipmentState = await fulfillment.getOrderShipmentState(order);
    myOrders.push({
      id: order.id,
      reference: order.reference,
      createdAt: order.createdAt,
      status: order.status,
      fulfillmentStatus: shipmentState.summary.status,
      paymentMode: order.paymentMode,
      currency: order.currency,
      subtotal: order.subtotal,
      discount: order.discount,
      shippingName: order.shippingName,
      shippingAmount: order.shippingAmount,
      taxRateBp: order.taxRateBp,
      taxAmount: order.taxAmount,
      taxInclusive: order.taxInclusive,
      total: orderTotal(order),
      lines: order.lines.map(({ sku: _sku, ...line }) => line),
      customer: order.customer,
      shipments: shipmentState.shipments
        .filter((shipment) => shipment.status !== "cancelled")
        .map(toPublicShipment),
      events: (await orderEvents.listOrderEvents(order.id, { visibleOnly: true, limit: 100 })).map(
        toPublicEvent,
      ),
    });
  }
  const documents = await invoices.listDocumentsForOrders(orderRows.map((order) => order.id));

  const addressRows = await db
    .prepare("SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, created_at DESC")
    .all<Row>(user.id);
  const addresses: AddressRecord[] = addressRows.map((row) => ({
    id: String(row["id"]),
    label: String(row["label"]),
    name: String(row["name"]),
    phone: String(row["phone"] ?? ""),
    address: String(row["address"]),
    city: String(row["city"]),
    country: String(row["country"]),
    isDefault: Number(row["is_default"]) === 1,
  }));

  const methodRows = await db
    .prepare(
      "SELECT * FROM payment_methods WHERE user_id = ? ORDER BY is_default DESC, created_at DESC",
    )
    .all<Row>(user.id);
  const paymentMethods: SavedPaymentMethod[] = methodRows.map((row) => ({
    id: String(row["id"]),
    brand: String(row["brand"] ?? "card"),
    last4: String(row["last4"] ?? "****"),
    expMonth: row["exp_month"] === null ? null : Number(row["exp_month"]),
    expYear: row["exp_year"] === null ? null : Number(row["exp_year"]),
    isDefault: Number(row["is_default"]) === 1,
    createdAt: String(row["created_at"]),
  }));

  const myReturns = await returns.listReturnsForUser(user.id, user.email);
  const refunds = (await returns.listRefunds()).filter((refund) =>
    orderRows.some((order) => order.id === refund.orderId),
  );

  return {
    user,
    orders: myOrders,
    addresses,
    paymentMethods,
    returns: myReturns.map(toPublicReturn),
    refunds,
    documents,
  };
};

export const getAccountDocument = async (id: string): Promise<AnyTaxDocument> => {
  const user = await requireUser();
  const invoices = await import("./invoices.server");
  const orders = await import("./orders.server");
  const document = await invoices.getDocumentById(id);
  if (!document) throw new Error("Document not found.");
  const order = await orders.getOrder(document.orderId);
  const ownsOrder =
    order !== null &&
    ((order.userId !== null && order.userId === user.id) ||
      order.customer.email.toLowerCase() === user.email.toLowerCase());
  if (!ownsOrder) throw new Error("Document not found.");
  return document;
};

export const updateProfile = async (input: {
  name: string;
  phone: string;
}): Promise<SessionUser> => {
  const user = await requireUser();
  await getDb()
    .prepare("UPDATE users SET name = ?, phone = ?, updated_at = ? WHERE id = ?")
    .run(input.name.trim(), input.phone.trim(), nowIso(), user.id);
  await recordAudit({
    actor: `user:${user.id}`,
    action: "user.profile_updated",
    entity: "user",
    entityId: user.id,
  });
  return { ...user, name: input.name.trim(), phone: input.phone.trim() };
};

export const changePassword = async (input: {
  currentPassword: string;
  newPassword: string;
}): Promise<{ ok: true }> => {
  const user = await requireUser();
  const issues = passwordIssues(input.newPassword);
  if (issues[0]) throw new Error(issues[0]);
  const row = await getDb()
    .prepare("SELECT password_hash FROM users WHERE id = ?")
    .get<{ password_hash: string }>(user.id);
  if (!row || !verifyPassword(input.currentPassword, row.password_hash)) {
    throw new Error("Current password is incorrect.");
  }
  await getDb()
    .prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?")
    .run(hashPassword(input.newPassword), nowIso(), user.id);
  await recordAudit({
    actor: `user:${user.id}`,
    action: "user.password_changed",
    entity: "user",
    entityId: user.id,
  });
  return { ok: true };
};

export const addAddress = async (input: {
  label: string;
  name: string;
  phone: string;
  address: string;
  city: string;
  country: string;
  isDefault: boolean;
}): Promise<AddressRecord> => {
  const user = await requireUser();
  const db = getDb();
  const id = randomUUID();
  if (input.isDefault) {
    await db.prepare("UPDATE addresses SET is_default = 0 WHERE user_id = ?").run(user.id);
  }
  await db
    .prepare(
      `INSERT INTO addresses (id, user_id, label, name, phone, address, city, country, is_default, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      user.id,
      input.label.trim().slice(0, 40) || "Home",
      input.name.trim(),
      input.phone.trim(),
      input.address.trim(),
      input.city.trim(),
      input.country.trim(),
      input.isDefault ? 1 : 0,
      nowIso(),
    );
  return { id, ...input };
};

export const deleteAddress = async (id: string): Promise<{ ok: true }> => {
  const user = await requireUser();
  await getDb().prepare("DELETE FROM addresses WHERE id = ? AND user_id = ?").run(id, user.id);
  return { ok: true };
};

export const requestReturn = async (input: {
  orderId: string;
  items: Array<{
    productId: string;
    options?: Record<string, string> | undefined;
    quantity: number;
  }>;
  reason: string;
}) => {
  const user = await requireUser();
  const returns = await import("./returns.server");
  const record = await returns.createReturnRequest({
    orderId: input.orderId,
    userId: user.id,
    customerEmail: user.email,
    items: input.items,
    reason: input.reason,
  });
  try {
    const email = await import("./email.server");
    await email.processEmailOutbox({ limit: 5 });
  } catch (error) {
    console.error("Email outbox processing failed after return request", error);
  }
  return toPublicReturn(record);
};

export const startSavedMethodSetup = async (): Promise<{ url: string }> => {
  const user = await requireUser();
  const payments = await import("./payments.server");
  const { getRequestUrl } = await import("@tanstack/react-start/server");
  if (!payments.isStripeConfigured()) {
    throw new Error("Saved payment methods require Stripe to be configured.");
  }
  const db = getDb();
  let customerId = user.stripeCustomerId;
  if (!customerId) {
    const customer = await payments.createStripeCustomer({
      email: user.email,
      name: user.name,
      metadata: { user_id: user.id },
    });
    customerId = customer.id;
    await db
      .prepare("UPDATE users SET stripe_customer_id = ?, updated_at = ? WHERE id = ?")
      .run(customerId, nowIso(), user.id);
  }
  const configured = process.env["APP_ORIGIN"]?.trim();
  let origin: string;
  try {
    origin = configured ? new URL(configured).origin : new URL(getRequestUrl()).origin;
  } catch {
    origin = new URL(getRequestUrl()).origin;
  }
  const session = await payments.createStripeSetupSession({
    customerId,
    origin,
    userId: user.id,
    idempotencyKey: `setup_${user.id}_${Date.now()}`,
  });
  if (!session.url) throw new Error("Payment provider did not return a setup URL.");
  return { url: session.url };
};

export const removeSavedMethod = async (id: string): Promise<{ ok: true }> => {
  const user = await requireUser();
  const db = getDb();
  const row = await db
    .prepare("SELECT provider_ref FROM payment_methods WHERE id = ? AND user_id = ?")
    .get<{ provider_ref: string }>(id, user.id);
  if (!row) throw new Error("Saved payment method not found.");
  const payments = await import("./payments.server");
  if (payments.isStripeConfigured()) {
    try {
      await payments.detachStripePaymentMethod(row.provider_ref);
    } catch (error) {
      console.error("Failed to detach Stripe payment method", error);
    }
  }
  await db.prepare("DELETE FROM payment_methods WHERE id = ? AND user_id = ?").run(id, user.id);
  await recordAudit({
    actor: `user:${user.id}`,
    action: "payment_method.removed",
    entity: "payment_method",
    entityId: id,
  });
  return { ok: true };
};
