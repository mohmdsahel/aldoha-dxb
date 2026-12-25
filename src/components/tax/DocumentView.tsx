import { Printer } from "lucide-react";
import type { AnyTaxDocument, DocumentLine } from "@/lib/invoicing";
import { formatMoneyMinor } from "@/lib/pricing";

const formatIssuedDate = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-AE", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Dubai",
  }).format(date);
};

const formatRate = (bp: number): string => `${Number((bp / 100).toFixed(2))}%`;

function LinesTable({
  lines,
  currency,
}: {
  lines: DocumentLine[];
  currency: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b-2 border-navy text-left text-xs uppercase tracking-[0.08em] text-muted-foreground print:border-black print:text-black">
            <th className="py-2 pr-3 font-semibold">Description</th>
            <th className="py-2 pr-3 text-right font-semibold">Qty</th>
            <th className="py-2 pr-3 text-right font-semibold">Unit price</th>
            <th className="py-2 text-right font-semibold">Line total</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => (
            <tr key={`${line.description}-${index}`} className="border-b border-border align-top print:border-neutral-300">
              <td className="py-3 pr-3">
                <p className="font-medium text-navy print:text-black">{line.description}</p>
                {line.options && Object.keys(line.options).length > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground print:text-neutral-600">
                    {Object.entries(line.options)
                      .map(([name, value]) => `${name}: ${value}`)
                      .join(" · ")}
                  </p>
                )}
              </td>
              <td className="py-3 pr-3 text-right tabular-nums">{line.quantity}</td>
              <td className="py-3 pr-3 text-right tabular-nums">
                {formatMoneyMinor(line.unitAmount, currency)}
              </td>
              <td className="py-3 text-right font-medium tabular-nums">
                {formatMoneyMinor(line.lineTotal, currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TotalRow({
  label,
  value,
  strong = false,
  muted = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
  muted?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-6 py-1.5 text-sm ${
        strong ? "border-t-2 border-navy pt-3 text-base font-semibold text-navy print:border-black print:text-black" : ""
      } ${muted ? "text-muted-foreground print:text-neutral-600" : ""}`}
    >
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

export function DocumentView({
  document: doc,
  backHref,
  backLabel,
}: {
  document: AnyTaxDocument;
  backHref?: string | undefined;
  backLabel?: string | undefined;
}) {
  const title = doc.kind === "invoice" ? "Tax Invoice" : "Tax Credit Note";
  const buyerLocation = [doc.buyer.city, doc.buyer.emirate, doc.buyer.country]
    .filter((part) => Boolean(part && part.trim()))
    .filter((part, index, list) => list.indexOf(part) === index)
    .join(", ");
  const isInvoice = doc.kind === "invoice";

  return (
    <div className="mx-auto max-w-3xl border border-border bg-white p-6 text-navy shadow-sm sm:p-10 print:max-w-none print:border-0 print:p-0 print:shadow-none print:text-black">
      <div className="flex flex-wrap items-start justify-between gap-4 print:hidden">
        <div className="flex items-center gap-3">
          {backHref && (
            <a href={backHref} className="btn-ghost text-xs">
              {backLabel ?? "Back"}
            </a>
          )}
        </div>
        <button type="button" onClick={() => window.print()} className="btn-brand text-xs">
          <Printer size={14} /> Print / save PDF
        </button>
      </div>

      <header className="mt-6 flex flex-wrap items-start justify-between gap-6 border-b border-border pb-6 print:mt-0 print:border-neutral-300">
        <div>
          <p className="text-xs uppercase tracking-[0.16em] text-muted-foreground print:text-neutral-600">
            {isInvoice ? "Tax document" : "Credit note"}
          </p>
          <h1 className="mt-1 font-display text-3xl font-semibold text-navy print:text-black">
            {title}
          </h1>
          <p className="mt-2 text-sm font-semibold">Issued by {doc.seller.name}</p>
        </div>
        <div className="min-w-[13rem] text-sm">
          <dl className="space-y-1.5">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground print:text-neutral-600">Document no.</dt>
              <dd className="font-semibold">{doc.number}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground print:text-neutral-600">Issue date</dt>
              <dd>{formatIssuedDate(doc.issuedAt)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground print:text-neutral-600">Order</dt>
              <dd>{doc.orderReference}</dd>
            </div>
            {!isInvoice && (
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground print:text-neutral-600">Invoice</dt>
                <dd>{doc.invoiceNumber}</dd>
              </div>
            )}
            {isInvoice && doc.paymentReference && (
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground print:text-neutral-600">Payment ref.</dt>
                <dd className="max-w-[10rem] truncate" title={doc.paymentReference}>
                  {doc.paymentReference}
                </dd>
              </div>
            )}
          </dl>
        </div>
      </header>

      <section className="mt-6 grid gap-6 sm:grid-cols-2">
        <div>
          <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground print:text-neutral-600">
            Supplier
          </p>
          <p className="mt-2 font-semibold">{doc.seller.name}</p>
          <p className="mt-1 text-xs text-muted-foreground print:text-neutral-700">
            {doc.seller.address}
          </p>
          <p className="mt-1 text-xs">TRN: {doc.seller.trn || "Not configured"}</p>
        </div>
        <div>
          <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground print:text-neutral-600">
            Bill to
          </p>
          <p className="mt-2 font-semibold">{doc.buyer.name}</p>
          <p className="mt-1 text-xs text-muted-foreground print:text-neutral-700">
            {doc.buyer.address}
          </p>
          <p className="mt-1 text-xs text-muted-foreground print:text-neutral-700">
            {buyerLocation}
          </p>
          <p className="mt-1 text-xs text-muted-foreground print:text-neutral-700">
            {doc.buyer.email}
            {doc.buyer.phone ? ` · ${doc.buyer.phone}` : ""}
          </p>
        </div>
      </section>

      {!isInvoice && doc.reason && (
        <section className="mt-6 border border-border bg-secondary/60 p-4 text-sm print:border-neutral-300 print:bg-transparent">
          <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground print:text-neutral-600">
            Reason for credit
          </p>
          <p className="mt-1 font-medium">{doc.reason}</p>
        </section>
      )}

      <section className="mt-8">
        <LinesTable lines={doc.lines} currency={doc.currency} />
      </section>

      <section className="mt-6 flex justify-end">
        <div className="w-full max-w-sm">
          {isInvoice ? (
            <>
              <TotalRow
                label="Merchandise subtotal"
                value={formatMoneyMinor(doc.subtotal, doc.currency)}
              />
              {doc.discount > 0 && (
                <TotalRow
                  label="Discount"
                  value={`−${formatMoneyMinor(doc.discount, doc.currency)}`}
                />
              )}
              {(doc.shippingAmount > 0 || doc.shippingName) && (
                <TotalRow
                  label={`Delivery${doc.shippingName ? ` — ${doc.shippingName}` : ""}`}
                  value={
                    doc.shippingAmount > 0
                      ? formatMoneyMinor(doc.shippingAmount, doc.currency)
                      : "Free"
                  }
                />
              )}
              {doc.taxRateBp > 0 ? (
                doc.taxInclusive ? (
                  <>
                    <TotalRow
                      label={`Total (VAT ${formatRate(doc.taxRateBp)} included)`}
                      value={formatMoneyMinor(doc.total, doc.currency)}
                      strong
                    />
                    <TotalRow
                      label={`Includes VAT @ ${formatRate(doc.taxRateBp)}`}
                      value={formatMoneyMinor(doc.taxAmount, doc.currency)}
                      muted
                    />
                    <TotalRow
                      label="Net amount"
                      value={formatMoneyMinor(doc.taxableAmount, doc.currency)}
                      muted
                    />
                  </>
                ) : (
                  <>
                    <TotalRow
                      label="Net amount (excl. VAT)"
                      value={formatMoneyMinor(doc.taxableAmount, doc.currency)}
                    />
                    <TotalRow
                      label={`VAT @ ${formatRate(doc.taxRateBp)}`}
                      value={formatMoneyMinor(doc.taxAmount, doc.currency)}
                    />
                    <TotalRow
                      label="Total"
                      value={formatMoneyMinor(doc.total, doc.currency)}
                      strong
                    />
                  </>
                )
              ) : (
                <TotalRow
                  label="Total"
                  value={formatMoneyMinor(doc.total, doc.currency)}
                  strong
                />
              )}
            </>
          ) : (
            <>
              <TotalRow
                label="Credit net amount (excl. VAT)"
                value={formatMoneyMinor(doc.taxableAmount, doc.currency)}
              />
              {doc.taxRateBp > 0 && (
                <TotalRow
                  label={`VAT @ ${formatRate(doc.taxRateBp)}`}
                  value={formatMoneyMinor(doc.taxAmount, doc.currency)}
                />
              )}
              <TotalRow
                label="Total credited"
                value={formatMoneyMinor(doc.total, doc.currency)}
                strong
              />
            </>
          )}
        </div>
      </section>

      <footer className="mt-10 border-t border-border pt-4 text-xs text-muted-foreground print:border-neutral-300 print:text-neutral-600">
        {!isInvoice && (
          <p className="mb-1">
            This credit note relates to tax invoice {doc.invoiceNumber} for order{" "}
            {doc.orderReference}.
          </p>
        )}
        <p>
          This is a computer-generated tax document and does not require a signature. Amounts are
          shown in {doc.currency}.
        </p>
      </footer>
    </div>
  );
}
