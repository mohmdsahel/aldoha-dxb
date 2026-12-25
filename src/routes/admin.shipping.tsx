import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { getCurrentUser } from "@/lib/auth";
import type { SessionUser } from "@/lib/auth.server";
import { can } from "@/lib/rbac";
import { AdminError } from "@/components/admin/AdminUi";
import { ShippingTaxSettings } from "@/components/admin/ShippingTaxSettings";

export const Route = createFileRoute("/admin/shipping")({
  component: AdminShipping,
});

function AdminShipping() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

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

  if (loading) return <p className="text-sm text-muted-foreground">Loading shipping &amp; VAT…</p>;
  if (!user || !can(user.role, "settings.read")) {
    return <AdminError message={error || "You do not have permission to view shipping and VAT."} />;
  }

  return (
    <div className="space-y-5">
      <div>
        <p className="eyebrow">Configuration</p>
        <h1 className="mt-1 text-3xl font-semibold text-navy">Shipping &amp; VAT</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Configure delivery zones and rates, UAE VAT and the seller details printed on tax
          invoices and credit notes.
        </p>
      </div>
      <ShippingTaxSettings canWrite={can(user.role, "settings.write")} />
    </div>
  );
}
