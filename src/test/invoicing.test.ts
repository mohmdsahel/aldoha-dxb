import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDatabase, openDb } from "@/lib/db.server";
import { allocateCreditNoteTax, formatDocumentNumber } from "@/lib/invoicing";
import {
  getCreditNoteForRefund,
  getInvoiceForOrder,
  listDocumentsForOrders,
  listTaxDocuments,
} from "@/lib/invoices.server";
import { createOrder, markOrderPaid, type OrderLine } from "@/lib/orders.server";
import { saveTaxSettings } from "@/lib/pricing.server";
import { syncRefundFromProvider } from "@/lib/returns.server";

let dir = "";
let product: { id: string; sku: string; name: string };
let orderLine: OrderLine;
const year = new Date().getFullYear();

const count = (sql: string) => Number((openDb().prepare(sql).get() as { n: number }).n);

const createTestOrder = (email: string, providerRef: string) => {
  const order = createOrder({
    customer: {
      name: "Invoice Buyer",
      email,
      phone: "+971501234567",
      address: "123 Test Street, Deira",
      city: "Dubai",
      country: "United Arab Emirates",
      emirate: "Dubai",
      notes: "",
    },
    lines: [orderLine],
    subtotal: 10000,
    discount: 0,
    shippingRateId: "rate-standard",
    shippingName: "Standard delivery",
    shippingAmount: 2500,
    taxRateBp: 500,
    taxAmount: 595,
    taxInclusive: true,
    taxableAmount: 11905,
    currency: "AED",
    paymentMode: "stripe",
  });
  const paid = markOrderPaid({
    orderId: order.id,
    provider: "stripe",
    providerRef,
    paymentIntentId: `pi_${providerRef}`,
    amount: 12500,
    currency: "aed",
  });
  return { order: paid ?? order, providerRef };
};

beforeAll(() => {
  closeDatabase();
  dir = mkdtempSync(join(tmpdir(), "aldoha-invoicing-"));
  process.env["ORDERS_DB_PATH"] = join(dir, "invoicing.sqlite");
  const db = openDb();
  const row = db.prepare("SELECT id, sku, name FROM products LIMIT 1").get() as
    | { id: string; sku: string; name: string }
    | undefined;
  if (!row) throw new Error("Expected seeded products");
  product = row;
  orderLine = {
    productId: product.id,
    sku: product.sku,
    name: product.name,
    options: { Color: "Black" },
    unitAmount: 10000,
    quantity: 1,
  };
  saveTaxSettings(
    {
      vatEnabled: true,
      vatRateBp: 500,
      pricesIncludeVat: true,
      sellerName: "Al Doha General Trading LLC",
      sellerTrn: "100000000000003",
      sellerAddress: "Office 123, 1st Floor, Al Corniche, Deira, Dubai, UAE",
      sellerEmail: "billing@aldohageneral.ae",
      sellerPhone: "+971 50 123 4567",
    },
    "test",
  );
});

afterAll(() => {
  closeDatabase();
  delete process.env["ORDERS_DB_PATH"];
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe("document numbering and VAT allocation helpers", () => {
  it("formats padded document numbers", () => {
    expect(formatDocumentNumber("INV", 2026, 1)).toBe("INV-2026-000001");
    expect(formatDocumentNumber("CN", 2026, 42)).toBe("CN-2026-000042");
  });

  it("allocates credit note VAT cumulatively without exceeding invoice VAT", () => {
    const base = { invoiceTaxAmount: 595, invoiceTotal: 12500, priorCreditTaxAmount: 0 };
    const first = allocateCreditNoteTax({ ...base, cumulativeRefundAmount: 6250 });
    expect(first).toBe(298);
    const second = allocateCreditNoteTax({
      invoiceTaxAmount: 595,
      invoiceTotal: 12500,
      cumulativeRefundAmount: 12500,
      priorCreditTaxAmount: first,
    });
    expect(second).toBe(297);
    expect(first + second).toBe(595);
    expect(
      allocateCreditNoteTax({
        invoiceTaxAmount: 595,
        invoiceTotal: 12500,
        cumulativeRefundAmount: 20000,
        priorCreditTaxAmount: 595,
      }),
    ).toBe(0);
  });
});

describe("automatic tax invoices and credit notes", () => {
  it("issues a tax invoice when an order is paid and stays idempotent on retries", () => {
    const { order } = createTestOrder("buyer1@example.com", "cs_test_invoice_1");
    const invoice = getInvoiceForOrder(order.id);
    expect(invoice).not.toBeNull();
    expect(invoice?.number).toBe(`INV-${year}-000001`);
    expect(invoice?.orderReference).toBe(order.reference);
    expect(invoice?.seller).toMatchObject({
      name: "Al Doha General Trading LLC",
      trn: "100000000000003",
    });
    expect(invoice?.buyer).toMatchObject({
      name: "Invoice Buyer",
      email: "buyer1@example.com",
      emirate: "Dubai",
      country: "United Arab Emirates",
    });
    expect(invoice?.lines).toEqual([
      {
        description: product.name,
        options: { Color: "Black" },
        quantity: 1,
        unitAmount: 10000,
        lineTotal: 10000,
      },
    ]);
    expect(invoice).toMatchObject({
      subtotal: 10000,
      discount: 0,
      shippingName: "Standard delivery",
      shippingAmount: 2500,
      taxRateBp: 500,
      taxInclusive: true,
      taxableAmount: 11905,
      taxAmount: 595,
      total: 12500,
      paymentReference: "cs_test_invoice_1",
    });

    const paidAgain = markOrderPaid({
      orderId: order.id,
      provider: "stripe",
      providerRef: "cs_test_invoice_1",
      amount: 12500,
      currency: "aed",
    });
    expect(paidAgain?.status).toBe("paid");
    const settledRetry = markOrderPaid({
      orderId: order.id,
      provider: "stripe",
      providerRef: "cs_test_other_ref",
      amount: 12500,
      currency: "aed",
    });
    expect(settledRetry?.status).toBe("paid");
    expect(count("SELECT COUNT(*) AS n FROM invoices")).toBe(1);
    expect(getInvoiceForOrder(order.id)?.number).toBe(`INV-${year}-000001`);
  });

  it("increments invoice numbers for later orders and lists documents for accounts", () => {
    const { order } = createTestOrder("buyer2@example.com", "cs_test_invoice_2");
    const invoice = getInvoiceForOrder(order.id);
    expect(invoice?.number).toBe(`INV-${year}-000002`);

    const listed = listDocumentsForOrders([order.id]);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      kind: "invoice",
      number: `INV-${year}-000002`,
      orderId: order.id,
      total: 12500,
      taxAmount: 595,
      buyerName: "Invoice Buyer",
    });
  });

  it("issues credit notes for successful refunds with proportional VAT allocation", () => {
    const { order } = createTestOrder("buyer3@example.com", "cs_test_refund_order");
    const invoice = getInvoiceForOrder(order.id);
    expect(invoice?.number).toBe(`INV-${year}-000003`);
    const db = openDb();
    const payment = db
      .prepare("SELECT id FROM payments WHERE order_id = ? ORDER BY created_at DESC LIMIT 1")
      .get(order.id) as { id: string };
    const refundId = randomUUID();
    db.prepare(
      `INSERT INTO refunds (id, return_id, order_id, payment_id, amount, currency, reason, provider_ref, status, created_at, updated_at)
       VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    ).run(
      refundId,
      order.id,
      payment.id,
      6250,
      "AED",
      "Damaged item",
      "re_test_partial_1",
      new Date().toISOString(),
      new Date().toISOString(),
    );

    syncRefundFromProvider({ id: "re_test_partial_1", status: "succeeded" });
    const first = getCreditNoteForRefund(refundId);
    expect(first).not.toBeNull();
    expect(first?.number).toBe(`CN-${year}-000001`);
    expect(first?.invoiceNumber).toBe(invoice?.number);
    expect(first).toMatchObject({
      total: 6250,
      taxAmount: 298,
      taxableAmount: 5952,
      taxRateBp: 500,
      reason: "Damaged item",
    });
    expect(first?.seller).toEqual(invoice?.seller);
    expect(first?.buyer).toEqual(invoice?.buyer);

    syncRefundFromProvider({
      id: "re_test_partial_2",
      payment_intent: "pi_cs_test_refund_order",
      amount: 6250,
      currency: "aed",
      status: "succeeded",
      reason: "Second partial refund",
    });
    const secondRow = db
      .prepare("SELECT id FROM refunds WHERE provider_ref = ?")
      .get("re_test_partial_2") as { id: string };
    const second = getCreditNoteForRefund(secondRow.id);
    expect(second?.number).toBe(`CN-${year}-000002`);
    expect(second?.taxAmount).toBe(297);
    expect(second?.total).toBe(6250);
    expect((first?.taxAmount ?? 0) + (second?.taxAmount ?? 0)).toBe(invoice?.taxAmount);

    syncRefundFromProvider({
      id: "re_test_partial_2",
      payment_intent: "pi_cs_test_refund_order",
      amount: 6250,
      currency: "aed",
      status: "succeeded",
      reason: "Second partial refund",
    });
    const docs = listTaxDocuments();
    expect(docs.creditNotes).toHaveLength(2);
    expect(docs.invoices).toHaveLength(3);
    expect(docs.creditNotes[0]?.taxAmount).toBe(297);
  });
});
