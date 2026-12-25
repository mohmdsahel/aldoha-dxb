import { randomUUID } from "node:crypto";
import { writeAudit } from "./audit.server";
import { nowIso, openDb, transaction, type Db } from "./db.server";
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

const nextDocumentNumber = async (
  db: Db,
  kind: "INV" | "CN",
  issuedAt: string,
): Promise<string> => {
  const parsed = new Date(issuedAt);
  const year = Number.isNaN(parsed.getTime()) ? new Date().getUTCFullYear() : parsed.getUTCFullYear();
  const row = await db
    .prepare(
      `INSERT INTO document_sequences (kind, year, last_sequence)
       VALUES (?, ?, 1)
       ON CONFLICT (kind, year)
       DO UPDATE SET last_sequence = document_sequences.last_sequence + 1
       RETURNING last_sequence`,
    )
    .get<{ last_sequence: number }>(kind, year);
  const next = Number(row?.last_sequence ?? 1);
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

const sellerSnapshot = async (db: Db): Promise<PartySnapshot> => {
  const settings = await loadTaxSettings(db);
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

const resolvePaymentReference = async (db: Db, order: Order): Promise<string | null> => {
  if (order.paymentRef) return order.paymentRef;
  const row = await db
    .prepare(
      "SELECT provider_ref FROM payments WHERE order_id = ? AND status = 'succeeded' ORDER BY created_at DESC LIMIT 1",
    )
    .get<{ provider_ref: string }>(order.id);
  return row?.provider_ref ?? null;
};

export const ensureInvoiceForOrderInTransaction = async (
  db: Db,
  order: Order,
  options?: {
    actor?: string | undefined;
    now?: Date | undefined;
    paymentReference?: string | null | undefined;
  },
): Promise<InvoiceDocument> => {
  const existing = await db
    .prepare("SELECT * FROM invoices WHERE order_id = ?")
    .get<Row>(order.id);
  if (existing) return rowToInvoice(existing);

  const issuedAt = (options?.now ?? new Date()).toISOString();
  const seller = await sellerSnapshot(db);
  const buyer = buyerSnapshot(order);
  const total = orderTotalAmount(order);
  const taxAmount = Math.max(0, Math.round(Number(order.taxAmount ?? 0)));
  const storedTaxable = Math.max(0, Math.round(Number(order.taxableAmount ?? 0)));
  const taxableAmount = storedTaxable > 0 ? storedTaxable : Math.max(0, total - taxAmount);
  const shippingAmount = Math.max(0, Math.round(Number(order.shippingAmount ?? 0)));
  const lines = invoiceLinesFromOrder(order);
  const id = randomUUID();
  const number = await nextDocumentNumber(db, "INV", issuedAt);
  const paymentReference = options?.paymentReference ?? (await resolvePaymentReference(db, order));

  await db
    .prepare(
      `INSERT INTO invoices
        (id, number, order_id, order_reference, issued_at, currency, seller, buyer, lines,
         subtotal, discount, shipping_name, shipping_amount, tax_rate_bp, tax_inclusive,
         taxable_amount, tax_amount, total, payment_reference, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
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

  await writeAudit(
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

export const ensureInvoiceForOrder = async (
  order: Order,
  options?: {
    actor?: string | undefined;
    now?: Date | undefined;
    paymentReference?: string | null | undefined;
  },
): Promise<InvoiceDocument> => {
  const db = openDb();
  return transaction(db, () => ensureInvoiceForOrderInTransaction(db, order, options));
};

export const getInvoiceForOrder = async (orderId: string): Promise<InvoiceDocument | null> => {
  const row = await openDb().prepare("SELECT * FROM invoices WHERE order_id = ?").get<Row>(orderId);
  return row ? rowToInvoice(row) : null;
};

export const getInvoiceById = async (id: string): Promise<InvoiceDocument | null> => {
  const row = await openDb().prepare("SELECT * FROM invoices WHERE id = ?").get<Row>(id);
  return row ? rowToInvoice(row) : null;
};

export const getCreditNoteForRefund = async (
  refundId: string,
): Promise<CreditNoteDocument | null> => {
  const row = await openDb()
    .prepare("SELECT * FROM credit_notes WHERE refund_id = ?")
    .get<Row>(refundId);
  return row ? rowToCreditNote(row) : null;
};

export const getCreditNoteById = async (id: string): Promise<CreditNoteDocument | null> => {
  const row = await openDb().prepare("SELECT * FROM credit_notes WHERE id = ?").get<Row>(id);
  return row ? rowToCreditNote(row) : null;
};

export const getDocumentById = async (id: string): Promise<AnyTaxDocument | null> =>
  (await getInvoiceById(id)) ?? (await getCreditNoteById(id));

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

export const listInvoices = async (limit = 250): Promise<DocumentSummary[]> => {
  const capped = Math.min(Math.max(1, Math.round(limit)), 1000);
  const rows = await openDb()
    .prepare("SELECT * FROM invoices ORDER BY issued_at DESC, created_at DESC LIMIT ?")
    .all<Row>(capped);
  return rows.map(invoiceSummary);
};

export const listCreditNotes = async (limit = 250): Promise<DocumentSummary[]> => {
  const capped = Math.min(Math.max(1, Math.round(limit)), 1000);
  const rows = await openDb()
    .prepare("SELECT * FROM credit_notes ORDER BY issued_at DESC, created_at DESC LIMIT ?")
    .all<Row>(capped);
  return rows.map(creditSummary);
};

export const listTaxDocuments = async (
  limit = 250,
): Promise<{ invoices: DocumentSummary[]; creditNotes: DocumentSummary[] }> => ({
  invoices: await listInvoices(limit),
  creditNotes: await listCreditNotes(limit),
});

export const listDocumentsForOrders = async (
  orderIds: string[],
): Promise<DocumentSummary[]> => {
  const unique = Array.from(new Set(orderIds.filter(Boolean)));
  if (unique.length === 0) return [];
  const db = openDb();
  const placeholders = unique.map(() => "?").join(", ");
  const invoices = await db
    .prepare(
      `SELECT * FROM invoices WHERE order_id IN (${placeholders}) ORDER BY issued_at DESC, created_at DESC`,
    )
    .all<Row>(...unique);
  const creditNotes = await db
    .prepare(
      `SELECT * FROM credit_notes WHERE order_id IN (${placeholders}) ORDER BY issued_at DESC, created_at DESC`,
    )
    .all<Row>(...unique);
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
export const issueCreditNoteForRefundInTransaction = async (
  db: Db,
  input: {
    refundId: string;
    order: Order;
    actor?: string | undefined;
    now?: Date | undefined;
  },
): Promise<CreditNoteDocument> => {
  const existing = await db
    .prepare("SELECT * FROM credit_notes WHERE refund_id = ?")
    .get<Row>(input.refundId);
  if (existing) return rowToCreditNote(existing);

  const refund = await db
    .prepare("SELECT id, return_id, order_id, amount, reason, status FROM refunds WHERE id = ?")
    .get<RefundRow>(input.refundId);
  if (!refund) throw new Error("Refund not found.");
  if (refund.status !== "succeeded") {
    throw new Error("Credit notes can only be issued for succeeded refunds.");
  }
  if (refund.order_id !== input.order.id) {
    throw new Error("Refund does not belong to this order.");
  }

  const issuedAt = (input.now ?? new Date()).toISOString();
  const invoice = await ensureInvoiceForOrderInTransaction(db, input.order, {
    actor: input.actor,
    now: input.now ?? new Date(),
  });

  const total = Math.max(0, Math.round(Number(refund.amount)));
  const priorRow = await db
    .prepare("SELECT COALESCE(SUM(tax_amount), 0) AS total FROM credit_notes WHERE order_id = ?")
    .get<{ total: string }>(input.order.id);
  const cumulativeRow = await db
    .prepare(
      "SELECT COALESCE(SUM(amount), 0) AS total FROM refunds WHERE order_id = ? AND status = 'succeeded'",
    )
    .get<{ total: string }>(input.order.id);
  const taxAmount = allocateCreditNoteTax({
    invoiceTaxAmount: invoice.taxAmount,
    invoiceTotal: invoice.total,
    cumulativeRefundAmount: Number(cumulativeRow?.total ?? 0),
    priorCreditTaxAmount: Number(priorRow?.total ?? 0),
  });
  const taxableAmount = Math.max(0, total - taxAmount);

  const lines: DocumentLine[] = [];
  if (refund.return_id) {
    const returnRow = await db
      .prepare("SELECT items FROM returns WHERE id = ?")
      .get<{ items: string }>(refund.return_id);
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
  const number = await nextDocumentNumber(db, "CN", issuedAt);

  await db
    .prepare(
      `INSERT INTO credit_notes
        (id, number, invoice_id, invoice_number, order_id, order_reference, refund_id, issued_at, currency,
         seller, buyer, lines, reason, tax_rate_bp, taxable_amount, tax_amount, total, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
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

  await writeAudit(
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

export const issueCreditNoteForRefund = async (input: {
  refundId: string;
  order: Order;
  actor?: string | undefined;
  now?: Date | undefined;
}): Promise<CreditNoteDocument> => {
  const db = openDb();
  return transaction(db, () => issueCreditNoteForRefundInTransaction(db, input));
};
