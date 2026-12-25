import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { getCurrentUser } from "@/lib/auth";
import type { SessionUser } from "@/lib/auth.server";
import { can } from "@/lib/rbac";
import { AdminError } from "@/components/admin/AdminUi";
import { CatalogueProducts } from "@/components/admin/CatalogueProducts";
import { CatalogueCategories } from "@/components/admin/CatalogueCategories";
import { CatalogueMedia } from "@/components/admin/CatalogueMedia";
import { CatalogueImport } from "@/components/admin/CatalogueImport";

export const Route = createFileRoute("/admin/catalogue")({
  component: AdminCatalogue,
});

type TabKey = "products" | "categories" | "media" | "import";

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "products", label: "Products" },
  { key: "categories", label: "Categories" },
  { key: "media", label: "Media" },
  { key: "import", label: "Import" },
];

function AdminCatalogue() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<TabKey>("products");

  useEffect(() => {
    let active = true;
    getCurrentUser()
      .then((current) => {
        if (!active) return;
        setUser(current);
        if (!current) setError("Please sign in to continue.");
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "Could not verify your session.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return <p className="text-sm text-muted-foreground">Loading catalogue workspace…</p>;
  }
  if (!user || !can(user.role, "catalogue.read")) {
    return <AdminError message={error || "You do not have permission to do that."} />;
  }
  const canWrite = can(user.role, "catalogue.write");

  return (
    <div className="space-y-5">
      <div>
        <p className="eyebrow">Catalogue</p>
        <h1 className="mt-1 text-3xl font-semibold text-navy">Products, categories &amp; media</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage the local catalogue, upload product imagery and import stock updates from CSV, TSV or
          Excel. On-hand stock remains ledgered; use Inventory for manual adjustments.
        </p>
      </div>

      <div className="flex flex-wrap gap-1 border-b border-border" role="tablist" aria-label="Catalogue sections">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            onClick={() => setTab(item.key)}
            className={`px-4 py-2 text-sm font-medium transition-colors ${
              tab === item.key
                ? "border-b-2 border-primary text-navy"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "products" && <CatalogueProducts canWrite={canWrite} />}
      {tab === "categories" && <CatalogueCategories canWrite={canWrite} />}
      {tab === "media" && <CatalogueMedia canWrite={canWrite} />}
      {tab === "import" && <CatalogueImport />}
    </div>
  );
}
