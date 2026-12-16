import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { getAdminInventory, setInventoryAdjustment } from "@/lib/admin";
import type { InventoryLogRow, InventoryRow } from "@/lib/admin.server";
import {
  AdminError,
  Panel,
  StatusPill,
  formatAed,
  inputClass,
  tableClass,
  tdClass,
  thClass,
} from "@/components/admin/AdminUi";

export const Route = createFileRoute("/admin/inventory")({
  component: AdminInventory,
});

function AdminInventory() {
  const [products, setProducts] = useState<InventoryRow[]>([]);
  const [logs, setLogs] = useState<InventoryLogRow[]>([]);
  const [live, setLive] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ productId: "", delta: 1, reason: "Stock received" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await getAdminInventory();
      setProducts(result.products);
      setLogs(result.logs);
      setLive(result.live);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load inventory.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!form.productId) {
      toast.error("Choose a product first.");
      return;
    }
    setBusy(true);
    try {
      await setInventoryAdjustment({
        data: { productId: form.productId, delta: form.delta, reason: form.reason },
      });
      toast.success("Stock adjustment recorded");
      setForm({ ...form, delta: 1 });
      await load();
    } catch (err) {
      toast.error("Adjustment failed", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">Warehouse</p>
        <h1 className="mt-1 text-3xl font-semibold text-navy">Inventory management</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {live
            ? "Live stock and prices are coming from Focus6."
            : "Focus6 is not connected — showing the built-in catalogue."}
        </p>
      </div>

      {error && <AdminError message={error} />}

      <Panel title="Record stock adjustment" subtitle="Manual corrections and goods receipts">
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-[2fr_1fr_2fr_auto]">
          <select
            required
            aria-label="Product"
            className={inputClass}
            value={form.productId}
            onChange={(e) => setForm({ ...form, productId: e.target.value })}
          >
            <option value="">Select a product…</option>
            {products.map((product) => (
              <option key={product.productId} value={product.productId}>
                {product.sku} — {product.name}
              </option>
            ))}
          </select>
          <input
            required
            type="number"
            aria-label="Delta"
            className={inputClass}
            value={form.delta}
            onChange={(e) => setForm({ ...form, delta: Number(e.target.value) || 0 })}
          />
          <input
            required
            aria-label="Reason"
            className={inputClass}
            value={form.reason}
            onChange={(e) => setForm({ ...form, reason: e.target.value })}
          />
          <button type="submit" disabled={busy} className="btn-brand justify-center">
            Record
          </button>
        </form>
      </Panel>

      <Panel title="Catalogue stock" subtitle={`${products.length} products`}>
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>SKU</th>
                <th className={thClass}>Product</th>
                <th className={thClass}>Category</th>
                <th className={thClass}>Price</th>
                <th className={thClass}>Availability</th>
                <th className={thClass}>Logged adjustment</th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) => (
                <tr key={product.productId}>
                  <td className={tdClass}>{product.sku}</td>
                  <td className={tdClass}>{product.name}</td>
                  <td className={tdClass}>{product.category}</td>
                  <td className={tdClass}>{formatAed(product.price * 100)}</td>
                  <td className={tdClass}>
                    <StatusPill status={product.inStock ? "active" : "pending"} />
                    {!product.inStock && <span className="ml-1 text-xs">Out of stock</span>}
                  </td>
                  <td className={tdClass}>{product.loggedAdjustments}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Recent inventory movements" subtitle="Sales, returns and manual adjustments">
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Date</th>
                <th className={thClass}>SKU</th>
                <th className={thClass}>Delta</th>
                <th className={thClass}>Reason</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log.id}>
                  <td className={tdClass}>{new Date(log.createdAt).toLocaleString("en-AE")}</td>
                  <td className={tdClass}>{log.sku}</td>
                  <td className={tdClass}>{log.delta > 0 ? `+${log.delta}` : log.delta}</td>
                  <td className={tdClass}>{log.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {logs.length === 0 && (
            <p className="py-4 text-sm text-muted-foreground">No inventory movements yet.</p>
          )}
        </div>
      </Panel>
    </div>
  );
}
