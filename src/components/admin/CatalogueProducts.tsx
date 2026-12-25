import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import {
  deleteAdminProduct,
  getAdminMedia,
  getAdminProducts,
  saveAdminProduct,
} from "@/lib/admin";
import type {
  AdminCategory,
  AdminProduct,
  AdminProductListResult,
  MediaAsset,
  ProductStatus,
} from "@/lib/catalogue-admin";
import { PRODUCT_STATUSES } from "@/lib/catalogue-admin";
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

type OptionDraft = { name: string; values: string };
type SpecDraft = { label: string; value: string };

type ProductFormState = {
  id: string;
  sku: string;
  name: string;
  slug: string;
  categorySlug: string;
  description: string;
  price: string;
  currency: string;
  image: string;
  status: ProductStatus;
  initialStock: string;
  options: OptionDraft[];
  specs: SpecDraft[];
};

const blankForm = (categorySlug: string): ProductFormState => ({
  id: "",
  sku: "",
  name: "",
  slug: "",
  categorySlug,
  description: "",
  price: "",
  currency: "AED",
  image: "",
  status: "active",
  initialStock: "0",
  options: [],
  specs: [],
});

const toForm = (product: AdminProduct): ProductFormState => ({
  id: product.id,
  sku: product.sku,
  name: product.name,
  slug: product.slug,
  categorySlug: product.categorySlug,
  description: product.description,
  price: String(product.priceMinor / 100),
  currency: product.currency,
  image: product.image,
  status: product.status,
  initialStock: String(product.quantity),
  options: product.options.map((option) => ({ name: option.name, values: option.values.join(", ") })),
  specs: product.specs.map((spec) => ({ label: spec.label, value: spec.value })),
});

const parsePriceMinor = (raw: string): number | null => {
  const cleaned = raw.replace(/aed/gi, "").replace(/,/g, "").trim();
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const amount = Number(cleaned);
  if (!Number.isFinite(amount) || amount < 0 || amount > 10_000_000) return null;
  return Math.round(amount * 100);
};

const toOptionPayload = (drafts: OptionDraft[]) =>
  drafts
    .map((draft) => ({
      name: draft.name.trim(),
      values: draft.values
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
    }))
    .filter((option) => option.name || option.values.length > 0);

const toSpecPayload = (drafts: SpecDraft[]) =>
  drafts
    .map((draft) => ({ label: draft.label.trim(), value: draft.value.trim() }))
    .filter((spec) => spec.label || spec.value);

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
      <span>{label}</span>
      {children}
      {hint && <span className="block text-[0.68rem] font-normal normal-case tracking-normal">{hint}</span>}
    </label>
  );
}

export function CatalogueProducts({ canWrite }: { canWrite: boolean }) {
  const [result, setResult] = useState<AdminProductListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [form, setForm] = useState<ProductFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState("");
  const [media, setMedia] = useState<MediaAsset[]>([]);
  const [showMedia, setShowMedia] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 220);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    getAdminProducts({
      data: {
        page,
        pageSize: 25,
        ...(debouncedSearch ? { query: debouncedSearch } : {}),
        ...(category ? { category } : {}),
        ...(status ? { status } : {}),
      },
    })
      .then((response) => {
        if (!active) return;
        setResult(response);
        setError("");
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Could not load products.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, debouncedSearch, category, status, reloadNonce]);

  const reload = () => setReloadNonce((value) => value + 1);
  const categories: AdminCategory[] = result?.categories ?? [];

  const openCreate = () => {
    setForm(blankForm(categories[0]?.slug ?? ""));
    setShowMedia(false);
  };

  const openEdit = (product: AdminProduct) => {
    setForm(toForm(product));
    setShowMedia(false);
  };

  const loadMedia = async () => {
    if (media.length > 0) return;
    try {
      setMedia(await getAdminMedia());
    } catch (err) {
      toast.error("Could not load media library", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    }
  };

  const toggleMedia = async () => {
    const next = !showMedia;
    setShowMedia(next);
    if (next) await loadMedia();
  };

  const updateForm = (patch: Partial<ProductFormState>) => {
    setForm((current) => (current ? { ...current, ...patch } : current));
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!form) return;
    const priceMinor = parsePriceMinor(form.price);
    if (priceMinor === null) {
      toast.error("Enter a valid price in AED (up to 2 decimal places).");
      return;
    }
    let initialStock: number | undefined;
    if (!form.id) {
      const rawStock = form.initialStock.trim() || "0";
      if (!/^\d+$/.test(rawStock) || Number(rawStock) > 10_000_000) {
        toast.error("Initial stock must be a whole number between 0 and 10,000,000.");
        return;
      }
      initialStock = Number(rawStock);
    }
    if (!form.categorySlug) {
      toast.error("Choose a category. Create one in the Categories tab if none exist.");
      return;
    }
    setSaving(true);
    try {
      const saved = await saveAdminProduct({
        data: {
          ...(form.id ? { id: form.id } : {}),
          sku: form.sku.trim(),
          name: form.name.trim(),
          slug: form.slug.trim(),
          categorySlug: form.categorySlug,
          description: form.description,
          priceMinor,
          currency: form.currency.trim().toUpperCase() || "AED",
          image: form.image.trim(),
          status: form.status,
          options: toOptionPayload(form.options),
          specs: toSpecPayload(form.specs),
          ...(initialStock !== undefined ? { initialStock } : {}),
        },
      });
      toast.success(form.id ? `Updated ${saved.name}` : `Created ${saved.name}`);
      setForm(null);
      setShowMedia(false);
      reload();
    } catch (err) {
      toast.error("Could not save product", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (product: AdminProduct) => {
    if (!window.confirm(`Delete "${product.name}" (${product.sku})? This cannot be undone.`)) return;
    setDeletingId(product.id);
    try {
      await deleteAdminProduct({ data: { id: product.id } });
      toast.success(`Deleted ${product.name}`);
      if (form?.id === product.id) setForm(null);
      reload();
    } catch (err) {
      toast.error("Could not delete product", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setDeletingId("");
    }
  };

  return (
    <div className="space-y-5">
      {form && (
        <Panel
          title={form.id ? "Edit product" : "New product"}
          subtitle={
            form.id
              ? "SKU is permanent once created. Stock adjustments stay in the Inventory ledger."
              : "Creates the product and its inventory level. Initial stock is recorded in the ledger."
          }
          actions={
            <button type="button" className="btn-ghost" onClick={() => setForm(null)} disabled={saving}>
              Close
            </button>
          }
        >
          <form onSubmit={save} className="space-y-5">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Product name">
                <input
                  required
                  className={inputClass}
                  value={form.name}
                  onChange={(event) => updateForm({ name: event.target.value })}
                  maxLength={200}
                />
              </Field>
              <Field label="SKU" hint={form.id ? "SKU cannot be changed after creation." : "Letters, numbers, dots, dashes, underscores."}>
                <input
                  required
                  disabled={Boolean(form.id)}
                  className={`${inputClass} disabled:bg-secondary disabled:opacity-70`}
                  value={form.sku}
                  onChange={(event) => updateForm({ sku: event.target.value.toUpperCase() })}
                  maxLength={64}
                />
              </Field>
              <Field label="URL slug" hint={form.id ? "Changing this changes the public product URL." : "Leave blank to generate from the name."}>
                <input
                  className={inputClass}
                  value={form.slug}
                  onChange={(event) => updateForm({ slug: event.target.value.toLowerCase() })}
                  maxLength={160}
                  placeholder="auto-generated"
                />
              </Field>
              <Field label="Category">
                <select
                  required
                  className={inputClass}
                  value={form.categorySlug}
                  onChange={(event) => updateForm({ categorySlug: event.target.value })}
                >
                  <option value="">Select a category…</option>
                  {categories.map((item) => (
                    <option key={item.slug} value={item.slug}>
                      {item.title}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Price (AED)">
                <input
                  required
                  inputMode="decimal"
                  className={inputClass}
                  value={form.price}
                  onChange={(event) => updateForm({ price: event.target.value })}
                  placeholder="e.g. 1250.00"
                />
              </Field>
              <Field label="Status">
                <select
                  className={inputClass}
                  value={form.status}
                  onChange={(event) => updateForm({ status: event.target.value as ProductStatus })}
                >
                  {PRODUCT_STATUSES.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Currency">
                <input
                  required
                  className={inputClass}
                  value={form.currency}
                  onChange={(event) => updateForm({ currency: event.target.value.toUpperCase() })}
                  maxLength={3}
                />
              </Field>
              {form.id ? (
                <Field label="Stock on hand" hint="Adjust stock from the Inventory module so every movement is ledgered.">
                  <input
                    disabled
                    className={`${inputClass} bg-secondary opacity-70`}
                    value={form.initialStock}
                  />
                </Field>
              ) : (
                <Field label="Initial stock" hint="Recorded in the inventory ledger.">
                  <input
                    inputMode="numeric"
                    className={inputClass}
                    value={form.initialStock}
                    onChange={(event) => updateForm({ initialStock: event.target.value })}
                  />
                </Field>
              )}
            </div>

            <div className="space-y-2">
              <Field label="Image path" hint="Local path only, e.g. /uploads/catalogue/photo.jpg or /light1.png.">
                <div className="flex flex-wrap gap-2">
                  <input
                    className={`${inputClass} flex-1`}
                    value={form.image}
                    onChange={(event) => updateForm({ image: event.target.value })}
                    placeholder="/uploads/catalogue/…"
                    maxLength={300}
                  />
                  <button type="button" className="btn-ghost" onClick={() => void toggleMedia()}>
                    {showMedia ? "Hide library" : "Choose from media"}
                  </button>
                </div>
              </Field>
              {form.image && (
                <div className="h-28 w-40 overflow-hidden border border-border bg-secondary">
                  <img
                    src={form.image}
                    alt="Product preview"
                    className="h-full w-full object-contain"
                    onError={(event) => {
                      event.currentTarget.style.visibility = "hidden";
                    }}
                  />
                </div>
              )}
              {showMedia && (
                <div className="grid max-h-56 grid-cols-3 gap-2 overflow-y-auto border border-border p-2 sm:grid-cols-5 lg:grid-cols-8">
                  {media.length === 0 && (
                    <p className="col-span-full p-2 text-xs text-muted-foreground">
                      No media uploaded yet. Upload images in the Media tab.
                    </p>
                  )}
                  {media.map((asset) => (
                    <button
                      key={asset.id}
                      type="button"
                      title={`${asset.originalName} (used ${asset.usageCount}×)`}
                      onClick={() => updateForm({ image: asset.url })}
                      className={`aspect-square overflow-hidden border bg-secondary ${
                        form.image === asset.url ? "border-primary ring-2 ring-primary" : "border-border"
                      }`}
                    >
                      <img src={asset.url} alt={asset.altText || asset.originalName} className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <Field label="Description" hint="Shown on the product detail page. Up to 4,000 characters.">
              <textarea
                rows={4}
                className={inputClass}
                value={form.description}
                onChange={(event) => updateForm({ description: event.target.value })}
                maxLength={4000}
              />
            </Field>

            <div className="grid gap-5 lg:grid-cols-2">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Options (variants)
                  </span>
                  <button
                    type="button"
                    className="btn-ghost px-2 py-1 text-xs"
                    onClick={() => updateForm({ options: [...form.options, { name: "", values: "" }] })}
                  >
                    Add option
                  </button>
                </div>
                {form.options.length === 0 && (
                  <p className="text-xs text-muted-foreground">No option groups. Leave empty for a single variant.</p>
                )}
                {form.options.map((option, index) => (
                  <div key={index} className="flex gap-2">
                    <input
                      className={`${inputClass} w-2/5`}
                      placeholder="Option name"
                      aria-label={`Option ${index + 1} name`}
                      value={option.name}
                      onChange={(event) => {
                        const next = [...form.options];
                        next[index] = { ...option, name: event.target.value };
                        updateForm({ options: next });
                      }}
                    />
                    <input
                      className={`${inputClass} flex-1`}
                      placeholder="Values, comma separated"
                      aria-label={`Option ${index + 1} values`}
                      value={option.values}
                      onChange={(event) => {
                        const next = [...form.options];
                        next[index] = { ...option, values: event.target.value };
                        updateForm({ options: next });
                      }}
                    />
                    <button
                      type="button"
                      className="btn-ghost px-2 py-1 text-xs"
                      onClick={() => updateForm({ options: form.options.filter((_, i) => i !== index) })}
                      aria-label={`Remove option ${index + 1}`}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Specifications
                  </span>
                  <button
                    type="button"
                    className="btn-ghost px-2 py-1 text-xs"
                    onClick={() => updateForm({ specs: [...form.specs, { label: "", value: "" }] })}
                  >
                    Add spec
                  </button>
                </div>
                {form.specs.length === 0 && (
                  <p className="text-xs text-muted-foreground">No specification rows yet.</p>
                )}
                {form.specs.map((spec, index) => (
                  <div key={index} className="flex gap-2">
                    <input
                      className={`${inputClass} w-2/5`}
                      placeholder="Label"
                      aria-label={`Spec ${index + 1} label`}
                      value={spec.label}
                      onChange={(event) => {
                        const next = [...form.specs];
                        next[index] = { ...spec, label: event.target.value };
                        updateForm({ specs: next });
                      }}
                    />
                    <input
                      className={`${inputClass} flex-1`}
                      placeholder="Value"
                      aria-label={`Spec ${index + 1} value`}
                      value={spec.value}
                      onChange={(event) => {
                        const next = [...form.specs];
                        next[index] = { ...spec, value: event.target.value };
                        updateForm({ specs: next });
                      }}
                    />
                    <button
                      type="button"
                      className="btn-ghost px-2 py-1 text-xs"
                      onClick={() => updateForm({ specs: form.specs.filter((_, i) => i !== index) })}
                      aria-label={`Remove spec ${index + 1}`}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button type="submit" className="btn-brand" disabled={saving}>
                {saving ? "Saving…" : form.id ? "Save changes" : "Create product"}
              </button>
              <button type="button" className="btn-ghost" onClick={() => setForm(null)} disabled={saving}>
                Cancel
              </button>
            </div>
          </form>
        </Panel>
      )}

      <Panel
        title="Products"
        subtitle={
          result
            ? `${result.total.toLocaleString("en-AE")} product${result.total === 1 ? "" : "s"} · page ${result.page} of ${result.totalPages}`
            : "Loading products…"
        }
        actions={
          canWrite ? (
            <button type="button" className="btn-brand" onClick={openCreate}>
              New product
            </button>
          ) : undefined
        }
      >
        {result?.shopifyConfigured && (
          <p className="mb-4 border border-border bg-secondary p-3 text-xs text-muted-foreground">
            Shopify is configured as the storefront backend. Changes made here are stored locally and will not
            appear on the storefront until Shopify is disconnected.
          </p>
        )}
        {error && <AdminError message={error} />}
        <div className="mb-4 grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
          <input
            className={inputClass}
            placeholder="Search name or SKU…"
            aria-label="Search products"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
          <select
            className={inputClass}
            aria-label="Filter by category"
            value={category}
            onChange={(event) => {
              setCategory(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All categories</option>
            {categories.map((item) => (
              <option key={item.slug} value={item.slug}>
                {item.title}
              </option>
            ))}
          </select>
          <select
            className={inputClass}
            aria-label="Filter by status"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            {PRODUCT_STATUSES.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>

        {loading && !result ? (
          <p className="py-6 text-sm text-muted-foreground">Loading products…</p>
        ) : result && result.items.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">No products match these filters.</p>
        ) : result ? (
          <>
            <div className="overflow-x-auto">
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th className={thClass}>Image</th>
                    <th className={thClass}>SKU</th>
                    <th className={thClass}>Product</th>
                    <th className={thClass}>Category</th>
                    <th className={thClass}>Price</th>
                    <th className={thClass}>Stock</th>
                    <th className={thClass}>Status</th>
                    <th className={thClass}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {result.items.map((product) => (
                    <tr key={product.id}>
                      <td className={tdClass}>
                        <div className="h-11 w-11 overflow-hidden border border-border bg-secondary">
                          {product.image && (
                            <img
                              src={product.image}
                              alt=""
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          )}
                        </div>
                      </td>
                      <td className={`${tdClass} font-mono text-xs`}>{product.sku}</td>
                      <td className={tdClass}>
                        <div className="font-medium text-navy">{product.name}</div>
                        <div className="text-xs text-muted-foreground">/{product.slug}</div>
                      </td>
                      <td className={tdClass}>{product.categoryTitle}</td>
                      <td className={tdClass}>{formatAed(product.priceMinor)}</td>
                      <td className={tdClass}>
                        <div>{product.available} available</div>
                        <div className="text-xs text-muted-foreground">
                          {product.quantity} on hand · {product.reserved} reserved
                        </div>
                      </td>
                      <td className={tdClass}>
                        <StatusPill status={product.status} />
                      </td>
                      <td className={tdClass}>
                        {canWrite && (
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              className="btn-ghost px-2 py-1 text-xs"
                              onClick={() => openEdit(product)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="btn-ghost px-2 py-1 text-xs text-destructive"
                              disabled={deletingId === product.id}
                              onClick={() => void remove(product)}
                            >
                              {deletingId === product.id ? "Deleting…" : "Delete"}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex items-center justify-between text-xs text-muted-foreground">
              <span>
                Showing {(result.page - 1) * result.pageSize + 1}–
                {Math.min(result.total, result.page * result.pageSize)} of {result.total.toLocaleString("en-AE")}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn-ghost px-3 py-1 text-xs"
                  disabled={result.page <= 1 || loading}
                  onClick={() => setPage(Math.max(1, result.page - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn-ghost px-3 py-1 text-xs"
                  disabled={result.page >= result.totalPages || loading}
                  onClick={() => setPage(result.page + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          </>
        ) : null}
      </Panel>
    </div>
  );
}
