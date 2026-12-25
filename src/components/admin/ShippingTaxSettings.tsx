import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  deleteAdminShippingRate,
  deleteAdminShippingZone,
  getAdminShippingConfig,
  saveAdminShippingRate,
  saveAdminShippingZone,
  saveAdminTaxSettings,
  type AdminShippingConfig,
} from "@/lib/admin";
import {
  UAE_EMIRATES,
  type ShippingRate,
  type ShippingZoneWithRates,
  type TaxSettings,
} from "@/lib/pricing";
import {
  AdminError,
  Panel,
  StatusPill,
  formatAed,
  inputClass,
  tableClass,
  tdClass,
  thClass,
} from "./AdminUi";

type TaxFormState = {
  vatEnabled: boolean;
  vatRatePercent: string;
  pricesIncludeVat: boolean;
  sellerName: string;
  sellerTrn: string;
  sellerAddress: string;
  sellerEmail: string;
  sellerPhone: string;
};

type ZoneFormState = {
  id: string;
  name: string;
  countries: string;
  emirates: string[];
  priority: string;
  active: boolean;
};

type RateFormState = {
  id: string;
  zoneId: string;
  name: string;
  description: string;
  amount: string;
  perItem: boolean;
  freeThreshold: string;
  minDays: string;
  maxDays: string;
  active: boolean;
  sortOrder: string;
};

const fieldLabel = "mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground";

const toTaxForm = (settings: TaxSettings): TaxFormState => ({
  vatEnabled: settings.vatEnabled,
  vatRatePercent: String(Number((settings.vatRateBp / 100).toFixed(2))),
  pricesIncludeVat: settings.pricesIncludeVat,
  sellerName: settings.sellerName,
  sellerTrn: settings.sellerTrn,
  sellerAddress: settings.sellerAddress,
  sellerEmail: settings.sellerEmail,
  sellerPhone: settings.sellerPhone,
});

const emptyZone = (): ZoneFormState => ({
  id: "",
  name: "",
  countries: "AE",
  emirates: [],
  priority: "10",
  active: true,
});

const toZoneForm = (zone: ShippingZoneWithRates): ZoneFormState => ({
  id: zone.id,
  name: zone.name,
  countries: zone.countries.join(", "),
  emirates: [...zone.emirates],
  priority: String(zone.priority),
  active: zone.active,
});

const emptyRate = (zoneId: string): RateFormState => ({
  id: "",
  zoneId,
  name: "",
  description: "",
  amount: "0",
  perItem: false,
  freeThreshold: "",
  minDays: "",
  maxDays: "",
  active: true,
  sortOrder: "0",
});

const toRateForm = (rate: ShippingRate): RateFormState => ({
  id: rate.id,
  zoneId: rate.zoneId,
  name: rate.name,
  description: rate.description,
  amount: String(Number((rate.amountMinor / 100).toFixed(2))),
  perItem: rate.perItem,
  freeThreshold:
    rate.freeThresholdMinor === null ? "" : String(Number((rate.freeThresholdMinor / 100).toFixed(2))),
  minDays: rate.minDays === null ? "" : String(rate.minDays),
  maxDays: rate.maxDays === null ? "" : String(rate.maxDays),
  active: rate.active,
  sortOrder: String(rate.sortOrder),
});

const splitList = (value: string) =>
  value
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);

const parseMoneyMinor = (value: string, label: string): number => {
  const parsed = Number(value);
  if (!value.trim() || !Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${label} must be zero or more.`);
  }
  return Math.round(parsed * 100);
};

const parseOptionalMoneyMinor = (value: string, label: string): number | null => {
  if (!value.trim()) return null;
  return parseMoneyMinor(value, label);
};

const parseOptionalInt = (value: string, label: string): number | null => {
  if (!value.trim()) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${label} must be zero or more.`);
  }
  return Math.round(parsed);
};

export function ShippingTaxSettings({ canWrite }: { canWrite: boolean }) {
  const [config, setConfig] = useState<AdminShippingConfig | null>(null);
  const [taxForm, setTaxForm] = useState<TaxFormState | null>(null);
  const [zoneForm, setZoneForm] = useState<ZoneFormState | null>(null);
  const [rateForm, setRateForm] = useState<RateFormState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (syncTax: boolean) => {
    try {
      const data = await getAdminShippingConfig();
      setConfig(data);
      if (syncTax) setTaxForm(toTaxForm(data.taxSettings));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load shipping and tax settings.");
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      await load(false);
    } catch (err) {
      toast.error("Action failed", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  const submitTax = async (event: FormEvent) => {
    event.preventDefault();
    if (!taxForm) return;
    const percent = Number(taxForm.vatRatePercent);
    if (!taxForm.vatRatePercent.trim() || !Number.isFinite(percent) || percent < 0 || percent > 100) {
      toast.error("VAT rate must be between 0 and 100 percent.");
      return;
    }
    setBusy(true);
    try {
      const saved = await saveAdminTaxSettings({
        data: {
          vatEnabled: taxForm.vatEnabled,
          vatRateBp: Math.round(percent * 100),
          pricesIncludeVat: taxForm.pricesIncludeVat,
          sellerName: taxForm.sellerName,
          sellerTrn: taxForm.sellerTrn,
          sellerAddress: taxForm.sellerAddress,
          sellerEmail: taxForm.sellerEmail,
          sellerPhone: taxForm.sellerPhone,
        },
      });
      setTaxForm(toTaxForm(saved));
      toast.success("Tax settings saved");
      await load(false);
    } catch (err) {
      toast.error("Could not save tax settings", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  const submitZone = async (event: FormEvent) => {
    event.preventDefault();
    if (!zoneForm) return;
    const priority = Number(zoneForm.priority);
    if (!Number.isFinite(priority)) {
      toast.error("Priority must be a number.");
      return;
    }
    const payload = {
      name: zoneForm.name,
      countries: splitList(zoneForm.countries),
      emirates: zoneForm.emirates,
      priority: Math.round(priority),
      active: zoneForm.active,
    };
    await run(async () => {
      await saveAdminShippingZone({
        data: zoneForm.id ? { ...payload, id: zoneForm.id } : payload,
      });
      setZoneForm(null);
      if (rateForm?.zoneId === zoneForm.id) setRateForm(null);
    }, zoneForm.id ? "Shipping zone updated" : "Shipping zone created");
  };

  const submitRate = async (event: FormEvent) => {
    event.preventDefault();
    if (!rateForm) return;
    const sortOrder = Number(rateForm.sortOrder);
    if (!Number.isFinite(sortOrder)) {
      toast.error("Sort order must be a number.");
      return;
    }
    setBusy(true);
    try {
      const payload = {
        zoneId: rateForm.zoneId,
        name: rateForm.name,
        description: rateForm.description,
        amountMinor: parseMoneyMinor(rateForm.amount, "Shipping amount"),
        perItem: rateForm.perItem,
        freeThresholdMinor: parseOptionalMoneyMinor(
          rateForm.freeThreshold,
          "Free shipping threshold",
        ),
        minDays: parseOptionalInt(rateForm.minDays, "Minimum days"),
        maxDays: parseOptionalInt(rateForm.maxDays, "Maximum days"),
        active: rateForm.active,
        sortOrder: Math.round(sortOrder),
      };
      await saveAdminShippingRate({
        data: rateForm.id ? { ...payload, id: rateForm.id } : payload,
      });
      toast.success(rateForm.id ? "Shipping rate updated" : "Shipping rate created");
      setRateForm(null);
      await load(false);
    } catch (err) {
      toast.error("Could not save shipping rate", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  if (error && !config) return <AdminError message={error} />;
  if (!config || !taxForm) return <p className="text-sm text-muted-foreground">Loading shipping &amp; VAT…</p>;

  const zones = config.zones;

  return (
    <div className="space-y-6">
      {error && <AdminError message={error} />}

      {!config.taxSettings.sellerTrn.trim() && (
        <div className="border border-amber-500/40 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">Seller TRN is not configured</p>
          <p className="mt-1 text-xs">
            Tax invoices and credit notes will print “TRN: Not configured”. Add the 15-digit UAE
            Tax Registration Number below before issuing VAT documents.
          </p>
        </div>
      )}

      <Panel
        title="UAE VAT & seller details"
        subtitle="VAT rate, price display and the supplier details printed on tax documents"
      >
        <form onSubmit={submitTax} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex items-start gap-3 border border-border p-3 text-sm">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={taxForm.vatEnabled}
                disabled={!canWrite}
                onChange={(e) => setTaxForm({ ...taxForm, vatEnabled: e.target.checked })}
              />
              <span>
                <span className="font-medium">Charge VAT</span>
                <span className="block text-xs text-muted-foreground">
                  Enable UAE VAT on merchandise and delivery.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-3 border border-border p-3 text-sm">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={taxForm.pricesIncludeVat}
                disabled={!canWrite || !taxForm.vatEnabled}
                onChange={(e) => setTaxForm({ ...taxForm, pricesIncludeVat: e.target.checked })}
              />
              <span>
                <span className="font-medium">Catalogue prices include VAT</span>
                <span className="block text-xs text-muted-foreground">
                  When unchecked, VAT is added on top of prices at checkout.
                </span>
              </span>
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block">
              <span className={fieldLabel}>VAT rate (%)</span>
              <input
                type="number"
                step="0.01"
                min="0"
                max="100"
                required
                disabled={!canWrite}
                className={inputClass}
                value={taxForm.vatRatePercent}
                onChange={(e) => setTaxForm({ ...taxForm, vatRatePercent: e.target.value })}
              />
            </label>
            <label className="block sm:col-span-2">
              <span className={fieldLabel}>Seller / legal name</span>
              <input
                required
                disabled={!canWrite}
                className={inputClass}
                value={taxForm.sellerName}
                onChange={(e) => setTaxForm({ ...taxForm, sellerName: e.target.value })}
              />
            </label>
            <label className="block">
              <span className={fieldLabel}>Seller TRN (15 digits)</span>
              <input
                inputMode="numeric"
                maxLength={15}
                disabled={!canWrite}
                className={inputClass}
                placeholder="100000000000003"
                value={taxForm.sellerTrn}
                onChange={(e) => setTaxForm({ ...taxForm, sellerTrn: e.target.value })}
              />
            </label>
            <label className="block">
              <span className={fieldLabel}>Seller email</span>
              <input
                type="email"
                disabled={!canWrite}
                className={inputClass}
                value={taxForm.sellerEmail}
                onChange={(e) => setTaxForm({ ...taxForm, sellerEmail: e.target.value })}
              />
            </label>
            <label className="block">
              <span className={fieldLabel}>Seller phone</span>
              <input
                disabled={!canWrite}
                className={inputClass}
                value={taxForm.sellerPhone}
                onChange={(e) => setTaxForm({ ...taxForm, sellerPhone: e.target.value })}
              />
            </label>
          </div>

          <label className="block">
            <span className={fieldLabel}>Seller address</span>
            <textarea
              rows={2}
              required
              disabled={!canWrite}
              className={inputClass}
              value={taxForm.sellerAddress}
              onChange={(e) => setTaxForm({ ...taxForm, sellerAddress: e.target.value })}
            />
          </label>

          {canWrite && (
            <button type="submit" disabled={busy} className="btn-brand">
              Save tax settings
            </button>
          )}
        </form>
      </Panel>

      <Panel
        title="Shipping zones & rates"
        subtitle="Zones are matched by highest priority first; the first active rate is the default option"
        actions={
          canWrite ? (
            <button
              type="button"
              onClick={() => setZoneForm(emptyZone())}
              className="btn-ghost text-xs"
            >
              <Plus size={14} /> Add zone
            </button>
          ) : undefined
        }
      >
        {zoneForm && canWrite && (
          <form onSubmit={submitZone} className="mb-6 space-y-4 border border-primary/40 bg-secondary/40 p-4">
            <h3 className="font-semibold text-navy">
              {zoneForm.id ? "Edit shipping zone" : "New shipping zone"}
            </h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className={fieldLabel}>Zone name</span>
                <input
                  required
                  minLength={2}
                  className={inputClass}
                  value={zoneForm.name}
                  onChange={(e) => setZoneForm({ ...zoneForm, name: e.target.value })}
                />
              </label>
              <label className="block">
                <span className={fieldLabel}>Priority (higher wins)</span>
                <input
                  type="number"
                  className={inputClass}
                  value={zoneForm.priority}
                  onChange={(e) => setZoneForm({ ...zoneForm, priority: e.target.value })}
                />
              </label>
              <label className="block sm:col-span-2">
                <span className={fieldLabel}>Countries (ISO codes, comma separated; * = rest of world)</span>
                <input
                  required
                  placeholder="AE, SA, KW"
                  className={inputClass}
                  value={zoneForm.countries}
                  onChange={(e) => setZoneForm({ ...zoneForm, countries: e.target.value })}
                />
                <span className="mt-1 block text-xs text-muted-foreground">
                  Use AE (or United Arab Emirates) for the UAE and * as a wildcard fallback.
                </span>
              </label>
            </div>
            <fieldset>
              <legend className={fieldLabel}>
                UAE emirates (leave all unchecked to cover every emirate in the selected countries)
              </legend>
              <div className="flex flex-wrap gap-3">
                {UAE_EMIRATES.map((emirate) => (
                  <label key={emirate} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={zoneForm.emirates.includes(emirate)}
                      onChange={(e) =>
                        setZoneForm({
                          ...zoneForm,
                          emirates: e.target.checked
                            ? [...zoneForm.emirates, emirate]
                            : zoneForm.emirates.filter((item) => item !== emirate),
                        })
                      }
                    />
                    {emirate}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={zoneForm.active}
                onChange={(e) => setZoneForm({ ...zoneForm, active: e.target.checked })}
              />
              Zone is active
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={busy} className="btn-brand text-xs">
                {zoneForm.id ? "Save zone" : "Create zone"}
              </button>
              <button
                type="button"
                onClick={() => setZoneForm(null)}
                className="btn-ghost text-xs"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <div className="space-y-4">
          {zones.map((zone) => (
            <article key={zone.id} className="border border-border">
              <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border bg-secondary/40 px-4 py-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-lg font-semibold uppercase text-navy">
                      {zone.name}
                    </h3>
                    <StatusPill status={zone.active ? "active" : "inactive"} />
                    <span className="text-xs text-muted-foreground">Priority {zone.priority}</span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Countries: {zone.countries.join(", ")}
                    {zone.emirates.length > 0
                      ? ` · Emirates: ${zone.emirates.join(", ")}`
                      : zone.countries.includes("AE")
                        ? " · All UAE emirates"
                        : ""}
                  </p>
                </div>
                {canWrite && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setZoneForm(toZoneForm(zone))}
                      className="border border-border px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:border-primary"
                    >
                      <Pencil size={12} className="mr-1 inline" /> Edit
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (
                          !window.confirm(
                            `Delete shipping zone "${zone.name}" and its rates? Orders already placed keep their shipping snapshot.`,
                          )
                        ) {
                          return;
                        }
                        void run(async () => {
                          await deleteAdminShippingZone({ data: { id: zone.id } });
                          if (zoneForm?.id === zone.id) setZoneForm(null);
                          if (rateForm?.zoneId === zone.id) setRateForm(null);
                        }, "Shipping zone deleted");
                      }}
                      className="border border-border px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:border-destructive hover:text-destructive"
                    >
                      <Trash2 size={12} className="mr-1 inline" /> Delete
                    </button>
                  </div>
                )}
              </header>

              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th className={thClass}>Rate</th>
                      <th className={thClass}>Charge</th>
                      <th className={thClass}>Free over</th>
                      <th className={thClass}>Delivery</th>
                      <th className={thClass}>Status</th>
                      {canWrite && <th className={thClass}>Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {zone.rates.map((rate) => (
                      <tr key={rate.id}>
                        <td className={tdClass}>
                          <span className="font-medium text-navy">{rate.name}</span>
                          {rate.description && (
                            <span className="block text-xs text-muted-foreground">
                              {rate.description}
                            </span>
                          )}
                        </td>
                        <td className={tdClass}>
                          {formatAed(rate.amountMinor)}
                          {rate.perItem && (
                            <span className="block text-xs text-muted-foreground">per item</span>
                          )}
                        </td>
                        <td className={tdClass}>
                          {rate.freeThresholdMinor === null
                            ? "—"
                            : `≥ ${formatAed(rate.freeThresholdMinor)}`}
                        </td>
                        <td className={tdClass}>
                          {rate.minDays === null && rate.maxDays === null
                            ? "—"
                            : (() => {
                                const min = rate.minDays ?? rate.maxDays;
                                const max = rate.maxDays ?? rate.minDays;
                                return min === max
                                  ? `${min} day${min === 1 ? "" : "s"}`
                                  : `${min}–${max} days`;
                              })()}
                        </td>
                        <td className={tdClass}>
                          <StatusPill status={rate.active ? "active" : "inactive"} />
                        </td>
                        {canWrite && (
                          <td className={tdClass}>
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => setRateForm(toRateForm(rate))}
                                className="border border-border px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:border-primary"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  if (!window.confirm(`Delete shipping rate "${rate.name}"?`)) {
                                    return;
                                  }
                                  void run(async () => {
                                    await deleteAdminShippingRate({ data: { id: rate.id } });
                                    if (rateForm?.id === rate.id) setRateForm(null);
                                  }, "Shipping rate deleted");
                                }}
                                className="border border-border px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:border-destructive hover:text-destructive"
                              >
                                Delete
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {zone.rates.length === 0 && (
                  <p className="px-3 py-3 text-sm text-muted-foreground">
                    No delivery rates in this zone yet. Customers cannot check out to this zone
                    until at least one active rate exists.
                  </p>
                )}
              </div>

              {canWrite && rateForm?.zoneId === zone.id && (
                <form onSubmit={submitRate} className="space-y-4 border-t border-border bg-secondary/30 p-4">
                  <h4 className="font-semibold text-navy">
                    {rateForm.id ? "Edit shipping rate" : `Add rate to ${zone.name}`}
                  </h4>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <label className="block">
                      <span className={fieldLabel}>Rate name</span>
                      <input
                        required
                        minLength={2}
                        placeholder="Standard delivery"
                        className={inputClass}
                        value={rateForm.name}
                        onChange={(e) => setRateForm({ ...rateForm, name: e.target.value })}
                      />
                    </label>
                    <label className="block sm:col-span-2">
                      <span className={fieldLabel}>Description (optional)</span>
                      <input
                        placeholder="Delivered within Dubai in 1–2 business days"
                        className={inputClass}
                        value={rateForm.description}
                        onChange={(e) => setRateForm({ ...rateForm, description: e.target.value })}
                      />
                    </label>
                    <label className="block">
                      <span className={fieldLabel}>Amount (AED)</span>
                      <input
                        required
                        type="number"
                        step="0.01"
                        min="0"
                        className={inputClass}
                        value={rateForm.amount}
                        onChange={(e) => setRateForm({ ...rateForm, amount: e.target.value })}
                      />
                    </label>
                    <label className="block">
                      <span className={fieldLabel}>Free delivery over AED (optional)</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="250"
                        className={inputClass}
                        value={rateForm.freeThreshold}
                        onChange={(e) =>
                          setRateForm({ ...rateForm, freeThreshold: e.target.value })
                        }
                      />
                    </label>
                    <label className="block">
                      <span className={fieldLabel}>Sort order</span>
                      <input
                        type="number"
                        className={inputClass}
                        value={rateForm.sortOrder}
                        onChange={(e) => setRateForm({ ...rateForm, sortOrder: e.target.value })}
                      />
                    </label>
                    <label className="block">
                      <span className={fieldLabel}>Min delivery days (optional)</span>
                      <input
                        type="number"
                        min="0"
                        className={inputClass}
                        value={rateForm.minDays}
                        onChange={(e) => setRateForm({ ...rateForm, minDays: e.target.value })}
                      />
                    </label>
                    <label className="block">
                      <span className={fieldLabel}>Max delivery days (optional)</span>
                      <input
                        type="number"
                        min="0"
                        className={inputClass}
                        value={rateForm.maxDays}
                        onChange={(e) => setRateForm({ ...rateForm, maxDays: e.target.value })}
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-5 text-sm">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={rateForm.perItem}
                        onChange={(e) => setRateForm({ ...rateForm, perItem: e.target.checked })}
                      />
                      Charge per item
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={rateForm.active}
                        onChange={(e) => setRateForm({ ...rateForm, active: e.target.checked })}
                      />
                      Rate is active
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="submit" disabled={busy} className="btn-brand text-xs">
                      {rateForm.id ? "Save rate" : "Add rate"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRateForm(null)}
                      className="btn-ghost text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              {canWrite && !(rateForm?.zoneId === zone.id) && (
                <div className="border-t border-border px-4 py-3">
                  <button
                    type="button"
                    onClick={() => setRateForm(emptyRate(zone.id))}
                    className="btn-ghost text-xs"
                  >
                    <Plus size={14} /> Add rate
                  </button>
                </div>
              )}
            </article>
          ))}
          {zones.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No shipping zones yet. Add a zone and at least one rate so customers can check out.
            </p>
          )}
        </div>
      </Panel>
    </div>
  );
}
