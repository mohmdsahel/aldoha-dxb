import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { getAdminDocument } from "@/lib/admin";
import type { AnyTaxDocument } from "@/lib/invoicing";
import { AdminError } from "@/components/admin/AdminUi";
import { DocumentView } from "@/components/tax/DocumentView";

export const Route = createFileRoute("/admin/documents/$documentId")({
  component: AdminDocument,
});

function AdminDocument() {
  const { documentId } = Route.useParams();
  const [doc, setDoc] = useState<AnyTaxDocument | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getAdminDocument({ data: { id: documentId } })
      .then((result) => {
        if (active) setDoc(result);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "Could not load document.");
      });
    return () => {
      active = false;
    };
  }, [documentId]);

  if (error) return <AdminError message={error} />;
  if (!doc) return <p className="text-sm text-muted-foreground">Loading tax document…</p>;

  return <DocumentView document={doc} backHref="/admin/invoices" backLabel="Back to invoices" />;
}
