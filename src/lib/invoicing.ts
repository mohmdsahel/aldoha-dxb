export type DocumentKind = "invoice" | "credit-note";

export type DocumentLine = {
  description: string;
  options?: Record<string, string> | undefined;
  quantity: number;
  unitAmount: number;
  lineTotal: number;
};

export type PartySnapshot = {
  name: string;
  trn: string;
  address: string;
  email: string;
  phone: string;
};

export type BuyerSnapshot = {
  name: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  emirate: string;
  country: string;
};

export type InvoiceDocument = {
  kind: "invoice";
  id: string;
  number: string;
  orderId: string;
  orderReference: string;
  issuedAt: string;
  currency: string;
  seller: PartySnapshot;
  buyer: BuyerSnapshot;
  lines: DocumentLine[];
  subtotal: number;
  discount: number;
  shippingName: string | null;
  shippingAmount: number;
  taxRateBp: number;
  taxInclusive: boolean;
  taxableAmount: number;
  taxAmount: number;
  total: number;
  paymentReference: string | null;
};

export type CreditNoteDocument = {
  kind: "credit-note";
  id: string;
  number: string;
  invoiceId: string;
  invoiceNumber: string;
  orderId: string;
  orderReference: string;
  refundId: string;
  issuedAt: string;
  currency: string;
  seller: PartySnapshot;
  buyer: BuyerSnapshot;
  lines: DocumentLine[];
  reason: string;
  taxRateBp: number;
  taxableAmount: number;
  taxAmount: number;
  total: number;
};

export type AnyTaxDocument = InvoiceDocument | CreditNoteDocument;

export type DocumentSummary = {
  id: string;
  kind: DocumentKind;
  number: string;
  orderId: string;
  orderReference: string;
  issuedAt: string;
  currency: string;
  total: number;
  taxAmount: number;
  buyerName: string;
  reason: string | null;
};

export const formatDocumentNumber = (
  kind: "INV" | "CN",
  year: number,
  sequence: number,
): string => `${kind}-${year}-${String(sequence).padStart(6, "0")}`;

/**
 * Allocates VAT across partial refunds on a VAT-inclusive gross basis so the
 * sum of credit-note VAT approaches the invoice VAT without over-crediting.
 */
export const allocateCreditNoteTax = (input: {
  invoiceTaxAmount: number;
  invoiceTotal: number;
  cumulativeRefundAmount: number;
  priorCreditTaxAmount: number;
}): number => {
  if (input.invoiceTaxAmount <= 0 || input.invoiceTotal <= 0) return 0;
  const ratio = Math.min(1, Math.max(0, input.cumulativeRefundAmount / input.invoiceTotal));
  const cumulativeTax = Math.min(input.invoiceTaxAmount, Math.round(input.invoiceTaxAmount * ratio));
  return Math.max(0, cumulativeTax - Math.max(0, input.priorCreditTaxAmount));
};

export const safeDocumentJson = <T>(value: string | null | undefined, fallback: T): T => {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};
