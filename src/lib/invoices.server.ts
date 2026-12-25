import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { writeAudit } from "./audit.server";
import { nowIso, openDb, transaction } from "./db.server";
import {
  allocateCreditNoteTax,
  formatDocumentNumber,
  safeDocumentJson,
  type BuyerSnapshot,
  type CreditNoteDocument,
  type DocumentLine,
  type DocumentSummary,
  type InvoiceDocument,
  type PartySnapshot,
  type AnyTaxDocument,
} from "./invoicing";
import { normalizeEmirate, orderTotalAmount } from "./pricing";
import { loadTaxSettings } from "./pricing.server";
import type { Order } from "./orders.server";

type Row = Record<string, unknown>;

const parseParty = (value: unknown, fallback: PartySnapshot): PartySnapshot => {
  const parsed = safeDocumentJson<Partial<PartySnapshot> | null>(
    typeof value === "string" ? value : null,
    null,
  );
  if (!parsed) return fallback;
  return {
    name: typeof parsed.name === "string" ? parsed.name : fallback.name,
    trn: typeof parsed.trn === "string" ? parsed.trn : fallback.trn,
    address: typeof parsed.address === "string" ? parsed.address : fallback.address,
    email: typeof parsed.email === "string" ? parsed.email : fallback.email,
    phone: typeof parsed.phone === "string" ? parsed.phone : fallback.phone,
  };
};

const parseBuyer = (value: unknown, fallback: BuyerSnapshot): BuyerSnapshot => {
  const parsed = safeDocumentJson<Partial<BuyerSnapshot> | null>(
    typeof value === "string" ? value : null,
    null,
  );
  if (!parsed) return fallback;
  return {
    name: typeof parsed.name === "string" ? parsed.name : fallback.name,
    email: typeof parsed.email === "string" ? parsed.email : fallback.email,
    phone: typeof parsed.phone === "string" ? parsed.phone : fallback.phone,
    address: typeof parsed.address === "string" ? parsed.address : fallback.address,
    city: typeof parsed.city === "string" ? parsed.city : fallback.city,
    emirate: typeof parsed.emirate === "string" ? parsed.emirate : fallback.emirate,
    country: typeof parsed.country === "string" ? parsed.country : fallback.country,
  };
};

const parseLines = (value: unknown): DocumentLine[] =>
  safeDocumentJson<DocumentLine[]>(typeof value === "string" ? value : null, []);

const rowToInvoice = (row: Row): InvoiceDocument => {
  const seller = parseParty(row["seller"], {
    name: "",
    trn: "",
    address: "",
    email: "",
    phone: "",
  });
  const buyer = parseBuyer(row["buyer"], {
    name: "",
    email: "",
    phone: "",
    address: "",
    city: "",
    emirate: "",
    country: "",
  });
  return {
    kind: "invoice",
    id: String(row["id"]),
    number: String(row["number"]),
    orderId: String(row["order_id"]),
    orderReference: String(row["order_reference"]),
    issuedAt: String(row["issued_at"]),
    currency: String(row["currency"] ?? "AED"),
    seller,
    buyer,
    lines: parseLines(row["lines"]),
    subtotal: Number(row["subtotal"] ?? 0),
    discount: Number(row["discount"] ?? 0),
    shippingName: row["shipping_name"] ? String(row["shipping_name"]) : null,
    shippingAmount: Number(row["shipping_amount"] ?? 0),
    taxRateBp: Number(row["tax_rate_bp"] ?? 0),
    taxInclusive: Boolean(Number(row["tax_inclusive"] ?? 0)),
    taxableAmount: Number(row["taxable_amount"] ?? 0),
    taxAmount: Number(row["tax_amount"] ?? 0),
    total: Number(row["total"] ?? 0),
    paymentReference: row["payment_reference"] ? String(row["payment_reference"]) : null,
  };
};

const rowToCreditNote = (row: Row): CreditNoteDocument => {
  const seller = parseParty(row["seller"], {
    name: "",
    trn: "",
    address: "",
    email: "",
    phone: "",
  });
  const buyer = parseBuyer(row["buyer"], {
    name: "",
    email: "",
    phone: "",
    address: "",
    city: "",
    emirate: "",
    country: "",
  });
  return {
    kind: "credit-note",
    id: String(row["id"]),
    number: String(row["number"]),
    invoiceId: String(row["invoice_id"]),
    invoiceNumber: String(row["invoice_number"]),
    orderId: String(row["order_id"]),
    orderReference: String(row["order_reference"]),
    refundId: String(row["refund_id"]),
    issuedAt: String(row["issued_at"]),
    currency: String(row["currency"] ?? "AED"),
    seller,
    buyer,
    lines: parseLines(row["lines"]),
    reason: String(row["reason"] ?? ""),
    taxRateBp: Number(row["tax_rate_bp"] ?? 0),
    taxableAmount: Number(row["taxable_amount"] ?? 0),
    taxAmount: Number(row["tax_amount"] ?? 0),
    total: Number(row["total"] ?? 0),
  };
};

const nextDocumentNumber = (
  db: DatabaseSync,
  kind: "INV" | "CN",
  issuedAt: string,
): string => {
  const parsed = new Date(issuedAt);
  const year = Number.isNaN(parsed.getTime()) ? new Date().getUTCFullYear() : parsed.getUTCFullYear();
  const row = db
    .prepare("SELECT last_sequence FROM document_sequences WHERE kind = ? AND year = ?")
    .get(kind, year) as { last_sequence: number } | undefined;
  const next = Number(row?.last_sequence ?? 0) + 1;
  if (row) {
    db.prepare(
      "UPDATE document_sequences SET last_sequence = ? WHERE kind = ? AND year = ?",
    ).run(next, kind, year);
  } else {
    db.prepare(
      "INSERT INTO document_sequences (kind, year, last_sequence) VALUES (?, ?, ?)",
    ).run(kind, year, next);
  }
  return formatDocumentNumber(kind, year, next);
};

const invoiceLinesFromOrder = (order: Order): DocumentLine[] =>
  order.lines.map((line) => {
    const options = Object.fromEntries(
      Object.entries(line.options ?? {}).filter(([, value]) => String(value).trim().length > 0),
    );
    return {
      description: line.name,
      ...(Object.keys(options).length > 0 ? { options } : {}),
      quantity: line.quantity,
      unitAmount: line.unitAmount,
      lineTotal: line.unitAmount * line.quantity,
    };
  });

const sellerSnapshot = (db: DatabaseSync): PartySnapshot => {
  const settings = loadTaxSettings(db);
  return {
    name: settings.sellerName,
    trn: settings.sellerTrn,
    address: settings.sellerAddress,
    email: settings.sellerEmail,
    phone: settings.sellerPhone,
  };
};

const buyerSnapshot = (order: Order): BuyerSnapshot => {
  const customer = order.customer;
  const emirate =
    (customer.emirate ?? "").trim() || normalizeEmirate(customer.city) || "";
  return {
    name: customer.name,
    email: customer.email,
    phone: customer.phone,
    address: customer.address,
    city: customer.city,
    emirate,
    country: customer.country,
  };
};

const resolvePaymentReference = (db: DatabaseSync, order: Order): string | null => {
  if (order.paymentRef) return order.paymentRef;
  const row = db
    .prepare(
      "SELECT provider_ref FROM payments WHERE order_id = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1",
    )
    .get(order.id) as { provider_ref: string } | undefined;
  return row?.provider_ref ?? null;
};

export const ensureInvoiceForOrderInTransaction = (
  db: DatabaseSync,
  order: Order,
  options?: {
    actor?: string | undefined;
    now?: Date | undefined;
    paymentReference?: string | null | undefined;
  },
): InvoiceDocument => {
  const existing = db.prepare("SELECT * FROM invoices WHERE order_id = ?").get(order.id) as
    | Row
    | undefined;
  if (existing) return rowToInvoice(existing);

  const issuedAt = (options?.now ?? new Date()).toISOString();
  const seller = sellerSnapshot(db);
  const buyer = buyerSnapshot(order);
  const total = orderTotalAmount(order);
  const taxAmount = Math.max(0, Math.round(Number(order.taxAmount ?? 0)));
  const storedTaxable = Math.max(0, Math.round(Number(order.taxableAmount ?? 0)));
  const taxableAmount = storedTaxable > 0 ? storedTaxable : Math.max(0, total - taxAmount);
  const shippingAmount = Math.max(0, Math.round(Number(order.shippingAmount ?? 0)));
  const lines = invoiceLinesFromOrder(order);
  const id = randomUUID();
  const number = nextDocumentNumber(db, "INV", issuedAt);
  const paymentReference = options?.paymentReference ?? resolvePaymentReference(db, order);

  db.prepare(
    `INSERT INTO invoices
      (id, number, order_id, order_reference, issued_at, currency, seller, buyer, lines,
       subtotal, discount, shipping_name, shipping_amount, tax_rate_bp, tax_inclusive,
       taxable_amount, tax_amount, total, payment_reference, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    number,
    order.id,
    order.reference,
    issuedAt,
    order.currency,
    JSON.stringify(seller),
    JSON.stringify(buyer),
    JSON.stringify(lines),
    order.subtotal,
    order.discount,
    order.shippingName ?? null,
    shippingAmount,
    Math.max(0, Math.round(Number(order.taxRateBp ?? 0))),
    order.taxInclusive ? 1 : 0,
    taxableAmount,
    taxAmount,
    total,
    paymentReference,
    issuedAt,
  );

  writeAudit(
    {
      actor: options?.actor ?? "system",
      action: "invoice.issued",
      entity: "invoice",
      entityId: id,
      details: { number, orderId: order.id, orderReference: order.reference, total, taxAmount },
      ...(options?.now ? { now: options.now } : {}),
    },
    db,
  );

  return {
    kind: "invoice",
    id,
    number,
    orderId: order.id,
    orderReference: order.reference,
    issuedAt,
    currency: order.currency,
    seller,
    buyer,
    lines,
    subtotal: order.subtotal,
    discount: order.discount,
    shippingName: order.shippingName ?? null,
    shippingAmount,
    taxRateBp: Math.max(0, Math.round(Number(order.taxRateBp ?? 0))),
    taxInclusive: order.taxInclusive,
    taxableAmount,
    taxAmount,
    total,
    paymentReference,
  };
};

export const ensureInvoiceForOrder = (
  order: Order,
  options?: {
    actor?: string | undefined;
    now?: Date | undefined;
    paymentReference?: string | null | undefined;
  },
): InvoiceDocument => {
  const db = openDb();
  return transaction(db, () => ensureInvoiceForOrderInTransaction(db, order, options));
};

export const getInvoiceForOrder = (orderId: string): InvoiceDocument | null => {
  const row = openDb().prepare("SELECT * FROM invoices WHERE order_id = ?").get(orderId) as
    | Row
    | undefined;
  return row ? rowToInvoice(row) : null;
};

export const getInvoiceById = (id: string): InvoiceDocument | null => {
  const row = openDb().prepare("SELECT * FROM invoices WHERE id = ?").get(id) as Row | undefined;
  return row ? rowToInvoice(row) : null;
};

export const getCreditNoteForRefund = (refundId: string): CreditNoteDocument | null => {
  const row = openDb().prepare("SELECT * FROM credit_notes WHERE refund_id = ?").get(refundId) as
    | Row
    | undefined;
  return row ? rowToCreditNote(row) : null;
};

export const getCreditNoteById = (id: string): CreditNoteDocument | null => {
  const row = openDb().prepare("SELECT * FROM credit_notes WHERE id = ?").get(id) as
    | Row
    | undefined;
  return row ? rowToCreditNote(row) : null;
};

export const getDocumentById = (id: string): AnyTaxDocument | null =>
  getInvoiceById(id) ?? getCreditNoteById(id);

const invoiceSummary = (row: Row): DocumentSummary => {
  const buyer = parseBuyer(row["buyer"], {
    name: "",
    email: "",
    phone: "",
    address: "",
    city: "",
    emirate: "",
    country: "",
  });
  return {
    id: String(row["id"]),
    kind: "invoice",
    number: String(row["number"]),
    orderId: String(row["order_id"]),
    orderReference: String(row["order_reference"]),
    issuedAt: String(row["issued_at"]),
    currency: String(row["currency"] ?? "AED"),
    total: Number(row["total"] ?? 0),
    taxAmount: Number(row["tax_amount"] ?? 0),
    buyerName: buyer.name,
    reason: null,
  };
};

const creditSummary = (row: Row): DocumentSummary => {
  const buyer = parseBuyer(row["buyer"], {
    name: "",
    email: "",
    phone: "",
    address: "",
    city: "",
    emirate: "",
    country: "",
  });
  return {
    id: String(row["id"]),
    kind: "credit-note",
    number: String(row["number"]),
    orderId: String(row["order_id"]),
    orderReference: String(row["order_reference"]),
    issuedAt: String(row["issued_at"]),
    currency: String(row["currency"] ?? "AED"),
    total: Number(row["total"] ?? 0),
    taxAmount: Number(row["tax_amount"] ?? 0),
    buyerName: buyer.name,
    reason: String(row["reason"] ?? ""),
  };
};

export const listInvoices = (limit = 250): DocumentSummary[] => {
  const capped = Math.min(Math.max(1, Math.round(limit)), 1000);
  const rows = openDb()
    .prepare("SELECT * FROM invoices ORDER BY issued_at DESC, created_at DESC LIMIT ?")
    .all(capped) as Row[];
  return rows.map(invoiceSummary);
};

export const listCreditNotes = (limit = 250): DocumentSummary[] => {
  const capped = Math.min(Math.max(1, Math.round(limit)), 1000);
  const rows = openDb()
    .prepare("SELECT * FROM credit_notes ORDER BY issued_at DESC, created_at DESC LIMIT ?")
    .all(capped) as Row[];
  return rows.map(creditSummary);
};

export const listTaxDocuments = (
  limit = 250,
): { invoices: DocumentSummary[]; creditNotes: DocumentSummary[] } => ({
  invoices: listInvoices(limit),
  creditNotes: listCreditNotes(limit),
});

export const listDocumentsForOrders = (orderIds: string[]): DocumentSummary[] => {
  const unique = Array.from(new Set(orderIds.filter(Boolean)));
  if (unique.length === 0) return [];
  const db = openDb();
  const placeholders = unique.map(() => "?").join(", ");
  const invoices = db
    .prepare(
      `SELECT * FROM invoices WHERE order_id IN (${placeholders}) ORDER BY issued_at DESC, created_at DESC`,
    )
    .all(...unique) as Row[];
  const creditNotes = db
    .prepare(
      `SELECT * FROM credit_notes WHERE order_id IN (${placeholders}) ORDER BY issued_at DESC, created_at DESC`,
    )
    .all(...unique) as Row[];
  return [...invoices.map(invoiceSummary), ...creditNotes.map(creditSummary)].sort((left, right) =>
    right.issuedAt.localeCompare(left.issuedAt),
  );
};

type ReturnItemRow = {
  name: string;
  options?: Record<string, string> | undefined;
  quantity: number;
  unitAmount: number;
};

type RefundRow = {
  id: string;
  return_id: string | null;
  order_id: string;
  amount: number;
  reason: string;
  status: string;
};

/**
 * Issues the credit note for a succeeded refund exactly once per refund,
 * allocating VAT proportionally against the original invoice so cumulative
 * credit-note VAT never exceeds the invoiced VAT.
 */
export const issueCreditNoteForRefundInTransaction = (
  db: DatabaseSync,
  input: {
    refundId: string;
    order: Order;
    actor?: string | undefined;
    now?: Date | undefined;
  },
): CreditNoteDocument => {
  const existing = db
    .prepare("SELECT * FROM credit_notes WHERE refund_id = ?")
    .get(input.refundId) as Row | undefined;
  if (existing) return rowToCreditNote(existing);

  const refund = db
    .prepare("SELECT id, return_id, order_id, amount, reason, status FROM refunds WHERE id = ?")
    .get(input.refundId) as RefundRow | undefined;
  if (!refund) throw new Error("Refund not found.");
  if (refund.status !== "succeeded") {
    throw new Error("Credit notes can only be issued for succeeded refunds.");
  }
  if (refund.order_id !== input.order.id) {
    throw new Error("Refund does not belong to this order.");
  }

  const issuedAt = (input.now ?? new Date()).toISOString();
  const invoice = ensureInvoiceForOrderInTransaction(db, input.order, {
    actor: input.actor,
    now: input.now ?? new Date(),
  });

  const total = Math.max(0, Math.round(Number(refund.amount)));
  const priorRow = db
    .prepare("SELECT COALESCE(SUM(tax_amount), 0) AS total FROM credit_notes WHERE order_id = ?")
    .get(input.order.id) as { total: number };
  const cumulativeRow = db
    .prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE order_id = ? AND status = 'succeeded'",
    )
    .get(input.order.id) as { total: number };
  const taxAmount = allocateCreditNoteTax({
    invoiceTaxAmount: invoice.taxAmount,
    invoiceTotal: invoice.total,
    cumulativeRefundAmount: Number(cumulativeRow.total),
    priorCreditTaxAmount: Number(priorRow.total),
  });
  const taxableAmount = Math.max(0, total - taxAmount);

  const lines: DocumentLine[] = [];
  if (refund.return_id) {
    const returnRow = db
      .prepare("SELECT items FROM returns WHERE id = ?")
      .get(refund.return_id) as { items: string } | undefined;
    const items = returnRow ? safeDocumentJson<ReturnItemRow[]>(returnRow.items, []) : [];
    for (const item of items) {
      const options = Object.fromEntries(
        Object.entries(item.options ?? {}).filter(([, value]) => String(value).trim().length > 0),
      );
      lines.push({
        description: item.name,
        ...(Object.keys(options).length > 0 ? { options } : {}),
        quantity: item.quantity,
        unitAmount: item.unitAmount,
        lineTotal: item.unitAmount * item.quantity,
      });
    }
  }
  if (lines.length === 0) {
    const reason = refund.reason.trim();
    lines.push({
      description: reason
        ? `Refund — ${reason}`
        : `Refund for order ${input.order.reference}`,
      quantity: 1,
      unitAmount: total,
      lineTotal: total,
    });
  }

  const reason = refund.reason.trim() || "Customer refund";
  const id = randomUUID();
  const number = nextDocumentNumber(db, "CN", issuedAt);

  db.prepare(
    `INSERT INTO credit_notes
      (id, number, invoice_id, invoice_number, order_id, order_reference, refund_id, issued_at, currency,
       seller, buyer, lines, reason, tax_rate_bp, taxable_amount, tax_amount, total, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    number,
    invoice.id,
    invoice.number,
    input.order.id,
    input.order.reference,
    refund.id,
    issuedAt,
    invoice.currency,
    JSON.stringify(invoice.seller),
    JSON.stringify(invoice.buyer),
    JSON.stringify(lines),
    reason,
    invoice.taxRateBp,
    taxableAmount,
    taxAmount,
    total,
    issuedAt,
  );

  writeAudit(
    {
      actor: input.actor ?? "system",
      action: "credit_note.issued",
      entity: "credit_note",
      entityId: id,
      details: {
        number,
        refundId: refund.id,
        orderId: input.order.id,
        orderReference: input.order.reference,
        invoiceNumber: invoice.number,
        total,
        taxAmount,
      },
      ...(input.now ? { now: input.now } : {}),
    },
    db,
  );

  return {
    kind: "credit-note",
    id,
    number,
    invoiceId: invoice.id,
    invoiceNumber: invoice.number,
    orderId: input.order.id,
    orderReference: input.order.reference,
    refundId: refund.id,
    issuedAt,
    currency: invoice.currency,
    seller: invoice.seller,
    buyer: invoice.buyer,
    lines,
    reason,
    taxRateBp: invoice.taxRateBp,
    taxableAmount,
    taxAmount,
    total,
  };
};

export const issueCreditNoteForRefund = (input: {
  refundId: string;
  order: Order;
  actor?: string | undefined;
  now?: Date | undefined;
}): CreditNoteDocument => {
  const db = openDb();
  return transaction(db, () => issueCreditNoteForRefundInTransaction(db, input));
};
