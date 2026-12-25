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
  const [source, setSource] = useState<"shopify" | "focus6" | "database" | "static">("database");
  const [error, setError] = useState("");
  const [form, setForm] = useState({ productId: "", delta: 1, reason: "Stock received" });
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [total, setTotal] = useState(0);
  const [matching, setMatching] = useState(0);
  const [busy, setBusy] = useState(false);

  const tableProducts = products.slice(0, 100);
  const selectProducts = products.slice(0, 200);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [search]);

  const load = useCallback(async (query: string) => {
    try {
      const result = await getAdminInventory({
        data: query ? { query, limit: 200 } : { limit: 200 },
      });
      setProducts(result.products);
      setLogs(result.logs);
      setLive(result.live);
      setSource(result.source);
      setTotal(result.total);
      setMatching(result.matching);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load inventory.");
    }
  }, []);

  useEffect(() => {
    void load(debouncedSearch);
  }, [load, debouncedSearch]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!form.productId) {
      toast.error("Choose a product first.");
      return;
    }
    setBusy(true);
    try {
      const result = await setInventoryAdjustment({
        data: { productId: form.productId, delta: form.delta, reason: form.reason },
      });
      toast.success(`Stock updated: ${result.quantity} on hand`);
      setForm({ ...form, delta: 1 });
      await load(debouncedSearch);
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
          {source === "shopify"
            ? "Catalogue, stock and prices are managed in Shopify. Manual adjustments below are recorded locally for audit only and do not change Shopify inventory."
            : live
              ? "Live stock and prices are coming from Focus6."
              : source === "database"
                ? "Stock is stored in the local SQLite database. Adjustments below update available storefront stock immediately and are written to the inventory ledger."
                : "Focus6 is not connected and the local catalogue is unavailable — showing the built-in fallback catalogue."}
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
            {selectProducts.map((product) => (
              <option key={product.productId} value={product.productId}>
                {product.sku} — {product.name} ({product.quantity} on hand)
              </option>
            ))}
          </select>
          <input
            required
            type="number"
            aria-label="Stock change"
            placeholder="+/- quantity"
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
        <div className="mt-3">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by SKU, product or category…"
            aria-label="Filter catalogue stock"
            className={inputClass}
          />
          <p className="mt-1 text-xs text-muted-foreground">
            Showing {tableProducts.length} of {matching.toLocaleString("en-AE")} matching products (
            {total.toLocaleString("en-AE")} total). Refine the filter to find a specific SKU.
          </p>
        </div>
      </Panel>

      <Panel
        title="Catalogue stock"
        subtitle={`${matching.toLocaleString("en-AE")} matching / ${total.toLocaleString("en-AE")} products`}
      >
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>SKU</th>
                <th className={thClass}>Product</th>
                <th className={thClass}>Category</th>
                <th className={thClass}>Price</th>
                <th className={thClass}>On hand</th>
                <th className={thClass}>Reserved</th>
                <th className={thClass}>Available</th>
                <th className={thClass}>Availability</th>
              </tr>
            </thead>
            <tbody>
              {tableProducts.map((product) => (
                <tr key={product.productId}>
                  <td className={tdClass}>{product.sku}</td>
                  <td className={tdClass}>{product.name}</td>
                  <td className={tdClass}>{product.category}</td>
                  <td className={tdClass}>{formatAed(product.price * 100)}</td>
                  <td className={tdClass}>{product.quantity}</td>
                  <td className={tdClass}>{product.reserved}</td>
                  <td className={tdClass}>{product.available}</td>
                  <td className={tdClass}>
                    <StatusPill status={product.inStock ? "active" : "pending"} />
                    {!product.inStock && <span className="ml-1 text-xs">Out of stock</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel
        title="Recent inventory movements"
        subtitle="Reservations, sales, returns and manual adjustments"
      >
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Date</th>
                <th className={thClass}>SKU</th>
                <th className={thClass}>On hand Δ</th>
                <th className={thClass}>Reserved Δ</th>
                <th className={thClass}>On hand after</th>
                <th className={thClass}>Available after</th>
                <th className={thClass}>Reason</th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <tr key={log.id}>
                  <td className={tdClass}>{new Date(log.createdAt).toLocaleString("en-AE")}</td>
                  <td className={tdClass}>{log.sku}</td>
                  <td className={tdClass}>{log.delta > 0 ? `+${log.delta}` : log.delta}</td>
                  <td className={tdClass}>
                    {log.reservedDelta > 0 ? `+${log.reservedDelta}` : log.reservedDelta}
                  </td>
                  <td className={tdClass}>{log.balanceAfter}</td>
                  <td className={tdClass}>{log.availableAfter}</td>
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
