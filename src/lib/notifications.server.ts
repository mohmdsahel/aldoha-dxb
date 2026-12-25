import { getRequestUrl } from "@tanstack/react-start/server";
import type { Db } from "./db.server";
import { orderTotalAmount } from "./pricing";
import { loadTaxSettings } from "./pricing.server";
import type { Order } from "./orders.server";
import {
  emailVerificationEmail,
  orderCancelledEmail,
  orderConfirmationEmail,
  passwordResetEmail,
  refundIssuedEmail,
  returnUpdateEmail,
  shipmentDeliveredEmail,
  shipmentShippedEmail,
  type EmailSeller,
} from "./email-templates";
import { enqueueEmailInTransaction } from "./email.server";
import { EMAIL } from "./site-data";

export type ShipmentEmailInfo = {
  id: string;
  reference: string;
  carrier: string;
  service: string;
  trackingNumber: string | null;
  trackingUrl: string | null;
  items: Array<{
    name: string;
    options?: Record<string, string> | undefined;
    quantity: number;
  }>;
};

export type RefundEmailInfo = {
  id: string;
  amount: number;
  currency?: string | undefined;
  reason?: string | undefined;
};

export type ReturnEmailInfo = {
  id: string;
  reference: string;
  status: string;
  adminNote?: string | undefined;
  items: Array<{ name: string; quantity: number }>;
};

type EnqueueResult = { id: string; queued: boolean };

type NotificationOptions = {
  origin?: string | undefined;
  now?: Date | undefined;
};

export const resolveEmailOrigin = (fallbackOrigin?: string): string => {
  const configured = process.env["APP_ORIGIN"]?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Ignore malformed APP_ORIGIN and try the fallbacks below.
    }
  }
  if (fallbackOrigin) {
    try {
      return new URL(fallbackOrigin).origin;
    } catch {
      // Ignore malformed fallback origin.
    }
  }
  try {
    return new URL(getRequestUrl()).origin;
  } catch {
    return "";
  }
};

const link = (origin: string, path: string): string => (origin ? `${origin}${path}` : path);

const sellerInfo = async (db: Db): Promise<EmailSeller> => {
  const settings = await loadTaxSettings(db);
  return {
    name: settings.sellerName,
    email: settings.sellerEmail || EMAIL,
    phone: settings.sellerPhone,
    address: settings.sellerAddress,
  };
};

const formatDeliveryAddress = (order: Order): string =>
  [
    order.customer.name,
    order.customer.address,
    [order.customer.city, order.customer.emirate, order.customer.country]
      .filter((part) => part && part.trim())
      .join(", "),
    order.customer.phone,
  ]
    .filter((part) => part && part.trim())
    .join("\n");

const orderAccountUrl = (origin: string): string => link(origin, "/account?tab=orders");

export const enqueueOrderConfirmationInTransaction = async (
  db: Db,
  order: Order,
  options?: NotificationOptions,
): Promise<EnqueueResult> => {
  const origin = resolveEmailOrigin(options?.origin);
  const invoice = await db
    .prepare("SELECT id, number FROM invoices WHERE order_id = ?")
    .get<{ id: string; number: string }>(order.id);
  const content = orderConfirmationEmail({
    customerName: order.customer.name,
    orderReference: order.reference,
    currency: order.currency,
    lines: order.lines.map((line) => ({
      name: line.name,
      options: line.options,
      quantity: line.quantity,
      lineTotal: line.unitAmount * line.quantity,
    })),
    subtotal: order.subtotal,
    discount: order.discount,
    shippingName: order.shippingName,
    shippingAmount: order.shippingAmount,
    taxRateBp: order.taxRateBp,
    taxAmount: order.taxAmount,
    taxInclusive: order.taxInclusive,
    total: orderTotalAmount(order),
    deliveryAddress: formatDeliveryAddress(order),
    notes: order.customer.notes || undefined,
    invoiceNumber: invoice?.number ?? null,
    invoiceUrl: invoice ? link(origin, `/documents/${invoice.id}`) : null,
    orderUrl: orderAccountUrl(origin),
    seller: await sellerInfo(db),
  });
  return enqueueEmailInTransaction(db, {
    template: "order-confirmation",
    toEmail: order.customer.email,
    toName: order.customer.name,
    subject: content.subject,
    html: content.html,
    text: content.text,
    dedupeKey: `order-confirmed:${order.id}`,
    orderId: order.id,
    userId: order.userId,
    now: options?.now,
  });
};

export const enqueueShipmentShippedInTransaction = async (
  db: Db,
  order: Order,
  shipment: ShipmentEmailInfo,
  options?: NotificationOptions & { remainingItems?: number | undefined },
): Promise<EnqueueResult> => {
  const origin = resolveEmailOrigin(options?.origin);
  const content = shipmentShippedEmail({
    customerName: order.customer.name,
    orderReference: order.reference,
    shipmentReference: shipment.reference,
    carrier: shipment.carrier,
    service: shipment.service,
    trackingNumber: shipment.trackingNumber,
    trackingUrl: shipment.trackingUrl,
    items: shipment.items,
    remainingItems: options?.remainingItems,
    orderUrl: orderAccountUrl(origin),
    seller: await sellerInfo(db),
  });
  return enqueueEmailInTransaction(db, {
    template: "shipment-shipped",
    toEmail: order.customer.email,
    toName: order.customer.name,
    subject: content.subject,
    html: content.html,
    text: content.text,
    dedupeKey: `shipment-shipped:${shipment.id}`,
    orderId: order.id,
    userId: order.userId,
    now: options?.now,
  });
};

export const enqueueShipmentDeliveredInTransaction = async (
  db: Db,
  order: Order,
  shipment: ShipmentEmailInfo,
  options?: NotificationOptions,
): Promise<EnqueueResult> => {
  const origin = resolveEmailOrigin(options?.origin);
  const content = shipmentDeliveredEmail({
    customerName: order.customer.name,
    orderReference: order.reference,
    shipmentReference: shipment.reference,
    carrier: shipment.carrier,
    orderUrl: orderAccountUrl(origin),
    seller: await sellerInfo(db),
  });
  return enqueueEmailInTransaction(db, {
    template: "shipment-delivered",
    toEmail: order.customer.email,
    toName: order.customer.name,
    subject: content.subject,
    html: content.html,
    text: content.text,
    dedupeKey: `shipment-delivered:${shipment.id}`,
    orderId: order.id,
    userId: order.userId,
    now: options?.now,
  });
};

export const enqueueOrderCancelledInTransaction = async (
  db: Db,
  order: Order,
  input: { reason: string; refundAmount?: number | undefined; restocked: boolean },
  options?: NotificationOptions,
): Promise<EnqueueResult> => {
  const origin = resolveEmailOrigin(options?.origin);
  const content = orderCancelledEmail({
    customerName: order.customer.name,
    orderReference: order.reference,
    reason: input.reason,
    currency: order.currency,
    refundAmount: input.refundAmount,
    restocked: input.restocked,
    orderUrl: orderAccountUrl(origin),
    seller: await sellerInfo(db),
  });
  return enqueueEmailInTransaction(db, {
    template: "order-cancelled",
    toEmail: order.customer.email,
    toName: order.customer.name,
    subject: content.subject,
    html: content.html,
    text: content.text,
    dedupeKey: `order-cancelled:${order.id}`,
    orderId: order.id,
    userId: order.userId,
    now: options?.now,
  });
};

export const enqueueRefundIssuedInTransaction = async (
  db: Db,
  order: Order,
  refund: RefundEmailInfo,
  options?: NotificationOptions,
): Promise<EnqueueResult> => {
  const origin = resolveEmailOrigin(options?.origin);
  const creditNote = await db
    .prepare("SELECT id, number FROM credit_notes WHERE refund_id = ?")
    .get<{ id: string; number: string }>(refund.id);
  const content = refundIssuedEmail({
    customerName: order.customer.name,
    orderReference: order.reference,
    currency: refund.currency ?? order.currency,
    amount: refund.amount,
    reason: refund.reason,
    creditNoteNumber: creditNote?.number ?? null,
    creditNoteUrl: creditNote ? link(origin, `/documents/${creditNote.id}`) : null,
    orderUrl: orderAccountUrl(origin),
    seller: await sellerInfo(db),
  });
  return enqueueEmailInTransaction(db, {
    template: "refund-issued",
    toEmail: order.customer.email,
    toName: order.customer.name,
    subject: content.subject,
    html: content.html,
    text: content.text,
    dedupeKey: `refund-issued:${refund.id}`,
    orderId: order.id,
    userId: order.userId,
    now: options?.now,
  });
};

export const enqueueReturnUpdateInTransaction = async (
  db: Db,
  order: Order,
  ret: ReturnEmailInfo,
  options?: NotificationOptions,
): Promise<EnqueueResult> => {
  const origin = resolveEmailOrigin(options?.origin);
  const content = returnUpdateEmail({
    customerName: order.customer.name,
    orderReference: order.reference,
    returnReference: ret.reference,
    status: ret.status,
    adminNote: ret.adminNote,
    items: ret.items,
    orderUrl: orderAccountUrl(origin),
    seller: await sellerInfo(db),
  });
  return enqueueEmailInTransaction(db, {
    template: "return-update",
    toEmail: order.customer.email,
    toName: order.customer.name,
    subject: content.subject,
    html: content.html,
    text: content.text,
    dedupeKey: `return-update:${ret.id}:${ret.status}`,
    orderId: order.id,
    userId: order.userId,
    now: options?.now,
  });
};

export const enqueuePasswordResetEmailInTransaction = async (
  db: Db,
  user: { id: string; email: string; name: string },
  input: { tokenId: string; token: string; expiresMinutes: number },
  options?: NotificationOptions,
): Promise<EnqueueResult> => {
  const origin = resolveEmailOrigin(options?.origin);
  const resetUrl = link(origin, `/reset-password?token=${encodeURIComponent(input.token)}`);
  const content = passwordResetEmail({
    customerName: user.name,
    resetUrl,
    expiresMinutes: input.expiresMinutes,
    seller: await sellerInfo(db),
  });
  return enqueueEmailInTransaction(db, {
    template: "password-reset",
    toEmail: user.email,
    toName: user.name,
    subject: content.subject,
    html: content.html,
    text: content.text,
    dedupeKey: `password-reset:${input.tokenId}`,
    userId: user.id,
    now: options?.now,
  });
};

export const enqueueEmailVerificationInTransaction = async (
  db: Db,
  user: { id: string; email: string; name: string },
  input: { tokenId: string; token: string; expiresHours: number },
  options?: NotificationOptions,
): Promise<EnqueueResult> => {
  const origin = resolveEmailOrigin(options?.origin);
  const verifyUrl = link(origin, `/verify-email?token=${encodeURIComponent(input.token)}`);
  const content = emailVerificationEmail({
    customerName: user.name,
    verifyUrl,
    expiresHours: input.expiresHours,
    seller: await sellerInfo(db),
  });
  return enqueueEmailInTransaction(db, {
    template: "email-verification",
    toEmail: user.email,
    toName: user.name,
    subject: content.subject,
    html: content.html,
    text: content.text,
    dedupeKey: `email-verification:${input.tokenId}`,
    userId: user.id,
    now: options?.now,
  });
};
