import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SiteLayout } from "@/components/site/SiteLayout";
import { DocumentView } from "@/components/tax/DocumentView";
import { getCustomerDocument } from "@/lib/account";
import type { AnyTaxDocument } from "@/lib/invoicing";

export const Route = createFileRoute("/documents/$documentId")({
  head: () => ({
    meta: [{ title: "Tax document | Al Doha General Trading" }, { name: "robots", content: "noindex" }],
  }),
  component: AccountDocument,
});

function AccountDocument() {
  const { documentId } = Route.useParams();
  const [doc, setDoc] = useState<AnyTaxDocument | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "login" | "error">("loading");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getCustomerDocument({ data: { id: documentId } })
      .then((result) => {
        if (!active) return;
        setDoc(result);
        setState("ready");
      })
      .catch((err: unknown) => {
        if (!active) return;
        const message = err instanceof Error ? err.message : "Could not load document.";
        if (message.toLowerCase().includes("sign in")) {
          setState("login");
        } else {
          setError(message);
          setState("error");
        }
      });
    return () => {
      active = false;
    };
  }, [documentId]);

  return (
    <SiteLayout>
      <section className="container-site py-10 print:py-0">
        {state === "loading" && (
          <p className="text-sm text-muted-foreground">Loading tax document…</p>
        )}
        {state === "login" && (
          <div className="flex flex-col items-start gap-4">
            <p className="eyebrow">Account</p>
            <h1 className="text-4xl font-semibold text-navy">Sign in to view this document.</h1>
            <Link
              to="/login"
              search={{ redirect: `/documents/${documentId}` }}
              className="btn-brand"
            >
              Sign in
            </Link>
          </div>
        )}
        {state === "error" && (
          <div className="flex flex-col items-start gap-4">
            <p className="eyebrow">Account</p>
            <h1 className="text-3xl font-semibold text-navy">Document unavailable</h1>
            <p className="text-sm text-destructive">{error || "Document not found."}</p>
            <Link to="/account" search={{ tab: "orders" }} className="btn-ghost">
              Back to your orders
            </Link>
          </div>
        )}
        {state === "ready" && doc && (
          <DocumentView document={doc} backHref="/account" backLabel="Back to account" />
        )}
      </section>
    </SiteLayout>
  );
}
