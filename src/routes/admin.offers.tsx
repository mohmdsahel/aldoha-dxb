import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { getAdminPromotions, removeAdminPromotion, saveAdminPromotion } from "@/lib/admin";
import type { Promotion, PromotionType } from "@/lib/promotions";
import { PROMOTION_TYPES } from "@/lib/promotions";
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

export const Route = createFileRoute("/admin/offers")({
  component: AdminOffers,
});

type FormState = {
  id: string;
  name: string;
  code: string;
  type: PromotionType;
  value: string;
  percent: string;
  fixedPrice: string;
  bundleProductIds: string;
  bundlePrice: string;
  tiers: string;
  scopeProducts: string;
  scopeCategories: string;
  minSubtotal: string;
  maxDiscount: string;
  startsAt: string;
  endsAt: string;
  usageLimit: string;
  perCustomerLimit: string;
  stackable: boolean;
  active: boolean;
};

const EMPTY: FormState = {
  id: "",
  name: "",
  code: "",
  type: "percent_off",
  value: "",
  percent: "",
  fixedPrice: "",
  bundleProductIds: "",
  bundlePrice: "",
  tiers: "",
  scopeProducts: "",
  scopeCategories: "",
  minSubtotal: "",
  maxDiscount: "",
  startsAt: "",
  endsAt: "",
  usageLimit: "",
  perCustomerLimit: "",
  stackable: true,
  active: true,
};

const toLocalInput = (iso: string | null) => {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const fromLocalInput = (value: string): string | null => {
  if (!value.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const toForm = (promo: Promotion): FormState => {
  const percentTypes = promo.type === "percent_off" || promo.type === "flash_sale";
  return {
    id: promo.id,
    name: promo.name,
    code: promo.code ?? "",
    type: promo.type,
    value: percentTypes ? String(promo.value) : String(promo.value / 100),
    percent: promo.rules.percent !== undefined ? String(promo.rules.percent) : "",
    fixedPrice:
      promo.rules.fixedPrice !== undefined ? String(promo.rules.fixedPrice / 100) : "",
    bundleProductIds: (promo.rules.bundleProductIds ?? []).join(", "),
    bundlePrice: promo.rules.bundlePrice !== undefined ? String(promo.rules.bundlePrice / 100) : "",
    tiers: (promo.rules.tiers ?? []).map((tier) => `${tier.minQty}:${tier.percent}`).join(", "),
    scopeProducts: promo.scopeProducts.join(", "),
    scopeCategories: promo.scopeCategories.join(", "),
    minSubtotal: promo.minSubtotal ? String(promo.minSubtotal / 100) : "",
    maxDiscount: promo.maxDiscount !== null ? String(promo.maxDiscount / 100) : "",
    startsAt: toLocalInput(promo.startsAt),
    endsAt: toLocalInput(promo.endsAt),
    usageLimit: promo.usageLimit !== null ? String(promo.usageLimit) : "",
    perCustomerLimit: promo.perCustomerLimit !== null ? String(promo.perCustomerLimit) : "",
    stackable: promo.stackable,
    active: promo.active,
  };
};

const splitList = (value: string) =>
  value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

const optionalInt = (value: string): number | null => {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.round(parsed) : null;
};

const promoDescription = (promo: Promotion) => {
  switch (promo.type) {
    case "percent_off":
      return `${promo.value}% off`;
    case "flash_sale":
      return `${promo.rules.percent ?? promo.value}% flash sale`;
    case "fixed_off":
      return `${formatAed(promo.value)} off`;
    case "fixed_price":
      return `Fixed price ${formatAed(promo.rules.fixedPrice ?? promo.value)}`;
    case "bundle":
      return `Bundle ${formatAed(promo.rules.bundlePrice ?? promo.value)}`;
    case "tiered":
      return `Tiered: ${(promo.rules.tiers ?? []).map((t) => `${t.minQty}+ ${t.percent}%`).join(", ")}`;
    default:
      return promo.type;
  }
};

function AdminOffers() {
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setPromotions(await getAdminPromotions());
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load promotions.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const percentTypes = form.type === "percent_off" || form.type === "flash_sale" || form.type === "tiered";
    const rawValue = Number(form.value || 0);
    const value = percentTypes ? Math.round(rawValue) : Math.round(rawValue * 100);

    const rules: {
      percent?: number;
      fixedPrice?: number;
      bundleProductIds?: string[];
      bundlePrice?: number;
      tiers?: Array<{ minQty: number; percent: number }>;
    } = {};
    if (form.type === "flash_sale" && form.percent.trim()) {
      rules.percent = Number(form.percent);
    }
    if (form.type === "fixed_price" && form.fixedPrice.trim()) {
      rules.fixedPrice = Math.round(Number(form.fixedPrice) * 100);
    }
    if (form.type === "bundle") {
      rules.bundleProductIds = splitList(form.bundleProductIds);
      if (form.bundlePrice.trim()) rules.bundlePrice = Math.round(Number(form.bundlePrice) * 100);
    }
    if (form.type === "tiered") {
      rules.tiers = splitList(form.tiers).map((entry) => {
        const [qty, percent] = entry.split(":").map((part) => Number(part.trim()));
        return { minQty: Math.max(1, Math.round(qty || 1)), percent: percent || 0 };
      });
    }

    setBusy(true);
    try {
      await saveAdminPromotion({
        data: {
          ...(form.id ? { id: form.id } : {}),
          name: form.name,
          code: form.code || null,
          type: form.type,
          value,
          rules,
          scopeProducts: splitList(form.scopeProducts),
          scopeCategories: splitList(form.scopeCategories),
          minSubtotal: Math.round(Number(form.minSubtotal || 0) * 100),
          maxDiscount: form.maxDiscount.trim() ? Math.round(Number(form.maxDiscount) * 100) : null,
          startsAt: fromLocalInput(form.startsAt),
          endsAt: fromLocalInput(form.endsAt),
          usageLimit: optionalInt(form.usageLimit),
          perCustomerLimit: optionalInt(form.perCustomerLimit),
          stackable: form.stackable,
          active: form.active,
        },
      });
      toast.success(form.id ? "Promotion updated" : "Promotion created");
      setForm(EMPTY);
      await load();
    } catch (err) {
      toast.error("Could not save promotion", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (promo: Promotion) => {
    if (!window.confirm(`Delete promotion “${promo.name}”?`)) return;
    setBusy(true);
    try {
      await removeAdminPromotion({ data: { id: promo.id } });
      toast.success("Promotion deleted");
      await load();
    } catch (err) {
      toast.error("Delete failed", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  const percentLike = form.type === "percent_off" || form.type === "flash_sale";

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">Marketing</p>
        <h1 className="mt-1 text-3xl font-semibold text-navy">Promotions & offers</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Configure discount codes, automatic offers, bundles, tiered pricing, flash sales and
          loyalty redemption. Offers are evaluated server-side at checkout.
        </p>
      </div>

      {error && <AdminError message={error} />}

      <Panel
        title={form.id ? "Edit promotion" : "Create promotion"}
        actions={
          form.id ? (
            <button type="button" className="btn-ghost !py-1.5 text-xs" onClick={() => setForm(EMPTY)}>
              New promotion
            </button>
          ) : undefined
        }
      >
        <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
              Name
            </span>
            <input
              required
              minLength={2}
              className={inputClass}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
              Code (leave blank for automatic offer)
            </span>
            <input
              className={inputClass}
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
              Type
            </span>
            <select
              className={inputClass}
              value={form.type}
              onChange={(e) => setForm({ ...form, type: e.target.value as PromotionType })}
            >
              {PROMOTION_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
              {percentLike
                ? "Percentage off (0–100)"
                : form.type === "tiered"
                  ? "Base percentage (optional)"
                  : "Amount in AED"}
            </span>
            <input
              type="number"
              step="0.01"
              min="0"
              required={form.type !== "tiered"}
              className={inputClass}
              value={form.value}
              onChange={(e) => setForm({ ...form, value: e.target.value })}
            />
          </label>

          {form.type === "flash_sale" && (
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                Flash sale percentage (overrides value if set)
              </span>
              <input
                type="number"
                min="0"
                max="100"
                className={inputClass}
                value={form.percent}
                onChange={(e) => setForm({ ...form, percent: e.target.value })}
              />
            </label>
          )}
          {form.type === "fixed_price" && (
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                Fixed price in AED (per unit when scoped)
              </span>
              <input
                type="number"
                step="0.01"
                min="0"
                className={inputClass}
                value={form.fixedPrice}
                onChange={(e) => setForm({ ...form, fixedPrice: e.target.value })}
              />
            </label>
          )}
          {form.type === "bundle" && (
            <>
              <label className="block">
                <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                  Bundle product IDs (comma separated)
                </span>
                <input
                  className={inputClass}
                  placeholder="led-light-bar, interior-trim-kit"
                  value={form.bundleProductIds}
                  onChange={(e) => setForm({ ...form, bundleProductIds: e.target.value })}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                  Bundle price in AED
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  className={inputClass}
                  value={form.bundlePrice}
                  onChange={(e) => setForm({ ...form, bundlePrice: e.target.value })}
                />
              </label>
            </>
          )}
          {form.type === "tiered" && (
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                Tiers: quantity:percent (comma separated, e.g. 2:5, 5:10)
              </span>
              <input
                className={inputClass}
                placeholder="2:5, 5:10"
                value={form.tiers}
                onChange={(e) => setForm({ ...form, tiers: e.target.value })}
              />
            </label>
          )}

          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
              Scope product IDs (comma separated, optional)
            </span>
            <input
              className={inputClass}
              value={form.scopeProducts}
              onChange={(e) => setForm({ ...form, scopeProducts: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
              Scope categories (comma separated, optional)
            </span>
            <input
              className={inputClass}
              placeholder="Automotive lighting"
              value={form.scopeCategories}
              onChange={(e) => setForm({ ...form, scopeCategories: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
              Minimum order in AED
            </span>
            <input
              type="number"
              step="0.01"
              min="0"
              className={inputClass}
              value={form.minSubtotal}
              onChange={(e) => setForm({ ...form, minSubtotal: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
              Max discount in AED (optional)
            </span>
            <input
              type="number"
              step="0.01"
              min="0"
              className={inputClass}
              value={form.maxDiscount}
              onChange={(e) => setForm({ ...form, maxDiscount: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
              Starts at (optional)
            </span>
            <input
              type="datetime-local"
              className={inputClass}
              value={form.startsAt}
              onChange={(e) => setForm({ ...form, startsAt: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
              Ends at (optional)
            </span>
            <input
              type="datetime-local"
              className={inputClass}
              value={form.endsAt}
              onChange={(e) => setForm({ ...form, endsAt: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
              Total usage limit (optional)
            </span>
            <input
              type="number"
              min="1"
              className={inputClass}
              value={form.usageLimit}
              onChange={(e) => setForm({ ...form, usageLimit: e.target.value })}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
              Per-customer limit (optional)
            </span>
            <input
              type="number"
              min="1"
              className={inputClass}
              value={form.perCustomerLimit}
              onChange={(e) => setForm({ ...form, perCustomerLimit: e.target.value })}
            />
          </label>
          <div className="flex items-center gap-6 md:col-span-2">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.stackable}
                onChange={(e) => setForm({ ...form, stackable: e.target.checked })}
              />
              Stackable with other offers
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => setForm({ ...form, active: e.target.checked })}
              />
              Active
            </label>
          </div>
          <div className="flex gap-3 md:col-span-2">
            <button type="submit" disabled={busy} className="btn-brand">
              {form.id ? "Save changes" : "Create promotion"}
            </button>
            {form.id && (
              <button type="button" className="btn-ghost" onClick={() => setForm(EMPTY)}>
                Cancel edit
              </button>
            )}
          </div>
        </form>
      </Panel>

      <Panel title="All promotions" subtitle={`${promotions.length} configured`}>
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Name</th>
                <th className={thClass}>Code</th>
                <th className={thClass}>Offer</th>
                <th className={thClass}>Window</th>
                <th className={thClass}>Limits</th>
                <th className={thClass}>Status</th>
                <th className={thClass}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {promotions.map((promo) => (
                <tr key={promo.id}>
                  <td className={tdClass}>{promo.name}</td>
                  <td className={tdClass}>{promo.code ?? "Automatic"}</td>
                  <td className={tdClass}>{promoDescription(promo)}</td>
                  <td className={tdClass}>
                    <span className="text-xs">
                      {promo.startsAt ? new Date(promo.startsAt).toLocaleDateString("en-AE") : "Now"}
                      {" → "}
                      {promo.endsAt ? new Date(promo.endsAt).toLocaleDateString("en-AE") : "Open"}
                    </span>
                  </td>
                  <td className={tdClass}>
                    <span className="text-xs">
                      {promo.usageLimit !== null ? `${promo.usageLimit} total` : "Unlimited"}
                      {promo.perCustomerLimit !== null
                        ? ` · ${promo.perCustomerLimit}/customer`
                        : ""}
                      <br />
                      {promo.stackable ? "Stackable" : "Exclusive"}
                    </span>
                  </td>
                  <td className={tdClass}>
                    <StatusPill status={promo.active ? "active" : "pending"} />
                  </td>
                  <td className={tdClass}>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setForm(toForm(promo))}
                        className="border border-border px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:border-primary"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void remove(promo)}
                        className="border border-border px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:border-destructive hover:text-destructive"
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {promotions.length === 0 && (
            <p className="py-4 text-sm text-muted-foreground">No promotions configured yet.</p>
          )}
        </div>
      </Panel>
    </div>
  );
}
