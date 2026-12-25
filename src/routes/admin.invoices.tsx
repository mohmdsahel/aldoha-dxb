import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { getAdminInvoices } from "@/lib/admin";
import type { DocumentSummary } from "@/lib/invoicing";
import {
  AdminError,
  Panel,
  StatusPill,
  formatAed,
  tableClass,
  tdClass,
  thClass,
} from "@/components/admin/AdminUi";

export const Route = createFileRoute("/admin/invoices")({
  component: AdminInvoices,
});

function DocumentTable({
  documents,
  emptyLabel,
}: {
  documents: DocumentSummary[];
  emptyLabel: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className={tableClass}>
        <thead>
          <tr>
            <th className={thClass}>Document</th>
            <th className={thClass}>Kind</th>
            <th className={thClass}>Issued</th>
            <th className={thClass}>Order</th>
            <th className={thClass}>Customer</th>
            <th className={thClass}>Total</th>
            <th className={thClass}>VAT</th>
            <th className={thClass} />
          </tr>
        </thead>
        <tbody>
          {documents.map((doc) => (
            <tr key={doc.id}>
              <td className={tdClass}>
                <span className="font-semibold text-navy">{doc.number}</span>
                {doc.reason && (
                  <span className="block text-xs text-muted-foreground">{doc.reason}</span>
                )}
              </td>
              <td className={tdClass}>
                <StatusPill status={doc.kind === "invoice" ? "invoice" : "credit note"} />
              </td>
              <td className={tdClass}>{new Date(doc.issuedAt).toLocaleString("en-AE")}</td>
              <td className={tdClass}>{doc.orderReference}</td>
              <td className={tdClass}>{doc.buyerName}</td>
              <td className={tdClass}>{formatAed(doc.total)}</td>
              <td className={tdClass}>{formatAed(doc.taxAmount)}</td>
              <td className={tdClass}>
                <Link
                  to="/admin/documents/$documentId"
                  params={{ documentId: doc.id }}
                  className="text-xs font-semibold uppercase tracking-wider text-primary hover:underline"
                >
                  View
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {documents.length === 0 && (
        <p className="py-4 text-sm text-muted-foreground">{emptyLabel}</p>
      )}
    </div>
  );
}

function AdminInvoices() {
  const [invoices, setInvoices] = useState<DocumentSummary[]>([]);
  const [creditNotes, setCreditNotes] = useState<DocumentSummary[]>([]);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await getAdminInvoices();
      setInvoices(result.invoices);
      setCreditNotes(result.creditNotes);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load tax documents.");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">Finance</p>
        <h1 className="mt-1 text-3xl font-semibold text-navy">Tax invoices &amp; credit notes</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Invoices are issued automatically when an order is paid. Credit notes are issued when a
          refund succeeds. Open a document to print or save it as a PDF.
        </p>
      </div>

      {error && <AdminError message={error} />}

      {!loaded ? (
        <p className="text-sm text-muted-foreground">Loading tax documents…</p>
      ) : (
        <>
          <Panel title="Tax invoices" subtitle={`${invoices.length} issued`}>
            <DocumentTable
              documents={invoices}
              emptyLabel="No tax invoices yet. An invoice is created automatically once an order is paid."
            />
          </Panel>

          <Panel title="Credit notes" subtitle={`${creditNotes.length} issued`}>
            <DocumentTable
              documents={creditNotes}
              emptyLabel="No credit notes yet. A credit note is created automatically when a refund succeeds."
            />
          </Panel>
        </>
      )}
    </div>
  );
}
