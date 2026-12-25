import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import {
  deleteAdminCategory,
  getAdminCategories,
  getAdminMedia,
  saveAdminCategory,
} from "@/lib/admin";
import type { AdminCategory, MediaAsset } from "@/lib/catalogue-admin";
import {
  AdminError,
  Panel,
  inputClass,
  tableClass,
  tdClass,
  thClass,
} from "@/components/admin/AdminUi";

type CategoryFormState = {
  originalSlug: string;
  title: string;
  slug: string;
  blurb: string;
  image: string;
  sortOrder: string;
};

const blankForm = (): CategoryFormState => ({
  originalSlug: "",
  title: "",
  slug: "",
  blurb: "",
  image: "",
  sortOrder: "",
});

const toForm = (category: AdminCategory): CategoryFormState => ({
  originalSlug: category.slug,
  title: category.title,
  slug: category.slug,
  blurb: category.blurb,
  image: category.image,
  sortOrder: String(category.sortOrder),
});

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
      <span>{label}</span>
      {children}
      {hint && <span className="block text-[0.68rem] font-normal normal-case tracking-normal">{hint}</span>}
    </label>
  );
}

export function CatalogueCategories({ canWrite }: { canWrite: boolean }) {
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [form, setForm] = useState<CategoryFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingSlug, setDeletingSlug] = useState("");
  const [media, setMedia] = useState<MediaAsset[]>([]);
  const [showMedia, setShowMedia] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    getAdminCategories()
      .then((rows) => {
        if (!active) return;
        setCategories(rows);
        setError("");
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Could not load categories.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadNonce]);

  const reload = () => setReloadNonce((value) => value + 1);

  const toggleMedia = async () => {
    const next = !showMedia;
    setShowMedia(next);
    if (next && media.length === 0) {
      try {
        setMedia(await getAdminMedia());
      } catch (err) {
        toast.error("Could not load media library", {
          description: err instanceof Error ? err.message : "Please try again.",
        });
      }
    }
  };

  const updateForm = (patch: Partial<CategoryFormState>) => {
    setForm((current) => (current ? { ...current, ...patch } : current));
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!form) return;
    let sortOrder: number | undefined;
    if (form.sortOrder.trim()) {
      const parsed = Number(form.sortOrder);
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 100_000) {
        toast.error("Sort order must be a whole number between 0 and 100,000.");
        return;
      }
      sortOrder = parsed;
    }
    setSaving(true);
    try {
      const saved = await saveAdminCategory({
        data: {
          ...(form.originalSlug ? { originalSlug: form.originalSlug } : {}),
          ...(form.originalSlug ? {} : { slug: form.slug.trim() }),
          title: form.title.trim(),
          blurb: form.blurb,
          image: form.image.trim(),
          ...(sortOrder !== undefined ? { sortOrder } : {}),
        },
      });
      toast.success(form.originalSlug ? `Updated ${saved.title}` : `Created ${saved.title}`);
      setForm(null);
      setShowMedia(false);
      reload();
    } catch (err) {
      toast.error("Could not save category", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (category: AdminCategory) => {
    if (
      !window.confirm(
        `Delete the "${category.title}" category? Categories with products cannot be deleted.`,
      )
    ) {
      return;
    }
    setDeletingSlug(category.slug);
    try {
      await deleteAdminCategory({ data: { slug: category.slug } });
      toast.success(`Deleted ${category.title}`);
      if (form?.originalSlug === category.slug) setForm(null);
      reload();
    } catch (err) {
      toast.error("Could not delete category", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setDeletingSlug("");
    }
  };

  return (
    <div className="space-y-5">
      {form && (
        <Panel
          title={form.originalSlug ? "Edit category" : "New category"}
          subtitle={
            form.originalSlug
              ? "The URL slug is permanent because products and promotions reference it."
              : "New categories appear in storefront navigation, filters and the home page."
          }
          actions={
            <button type="button" className="btn-ghost" onClick={() => setForm(null)} disabled={saving}>
              Close
            </button>
          }
        >
          <form onSubmit={save} className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Category title">
                <input
                  required
                  className={inputClass}
                  maxLength={120}
                  value={form.title}
                  onChange={(event) => updateForm({ title: event.target.value })}
                />
              </Field>
              <Field
                label="URL slug"
                hint={
                  form.originalSlug
                    ? "Slug cannot be changed after creation."
                    : "Leave blank to generate from the title."
                }
              >
                <input
                  disabled={Boolean(form.originalSlug)}
                  className={`${inputClass} disabled:bg-secondary disabled:opacity-70`}
                  maxLength={100}
                  value={form.slug}
                  placeholder="auto-generated"
                  onChange={(event) => updateForm({ slug: event.target.value.toLowerCase() })}
                />
              </Field>
              <Field label="Sort order" hint="Lower numbers appear first. Leave blank to append at the end.">
                <input
                  inputMode="numeric"
                  className={inputClass}
                  value={form.sortOrder}
                  onChange={(event) => updateForm({ sortOrder: event.target.value })}
                  placeholder="e.g. 9"
                />
              </Field>
              <Field label="Image path" hint="Local path under public/, or pick an uploaded image.">
                <div className="flex flex-wrap gap-2">
                  <input
                    className={`${inputClass} flex-1`}
                    maxLength={300}
                    value={form.image}
                    placeholder="/images/categories/… or /uploads/catalogue/…"
                    onChange={(event) => updateForm({ image: event.target.value })}
                  />
                  <button type="button" className="btn-ghost" onClick={() => void toggleMedia()}>
                    {showMedia ? "Hide library" : "Choose from media"}
                  </button>
                </div>
              </Field>
            </div>
            {form.image && (
              <div className="h-28 w-44 overflow-hidden border border-border bg-secondary">
                <img
                  src={form.image}
                  alt="Category preview"
                  className="h-full w-full object-cover"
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
            <Field label="Blurb" hint="Short description shown on category cards. Up to 500 characters.">
              <textarea
                rows={3}
                className={inputClass}
                maxLength={500}
                value={form.blurb}
                onChange={(event) => updateForm({ blurb: event.target.value })}
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="btn-brand" disabled={saving}>
                {saving ? "Saving…" : form.originalSlug ? "Save changes" : "Create category"}
              </button>
              <button type="button" className="btn-ghost" onClick={() => setForm(null)} disabled={saving}>
                Cancel
              </button>
            </div>
          </form>
        </Panel>
      )}

      <Panel
        title="Categories"
        subtitle={`${categories.length} categor${categories.length === 1 ? "y" : "ies"} · displayed in sort order on the storefront`}
        actions={
          canWrite ? (
            <button
              type="button"
              className="btn-brand"
              onClick={() => {
                setForm(blankForm());
                setShowMedia(false);
              }}
            >
              New category
            </button>
          ) : undefined
        }
      >
        {error && <AdminError message={error} />}
        {loading && categories.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">Loading categories…</p>
        ) : categories.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">No categories yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Image</th>
                  <th className={thClass}>Title</th>
                  <th className={thClass}>Slug</th>
                  <th className={thClass}>Blurb</th>
                  <th className={thClass}>Order</th>
                  <th className={thClass}>Products</th>
                  {canWrite && <th className={thClass}>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {categories.map((category) => (
                  <tr key={category.slug}>
                    <td className={tdClass}>
                      <div className="h-10 w-16 overflow-hidden border border-border bg-secondary">
                        {category.image && (
                          <img src={category.image} alt="" className="h-full w-full object-cover" />
                        )}
                      </div>
                    </td>
                    <td className={`${tdClass} font-medium text-navy`}>{category.title}</td>
                    <td className={`${tdClass} font-mono text-xs`}>{category.slug}</td>
                    <td className={`${tdClass} max-w-sm text-xs text-muted-foreground`}>{category.blurb}</td>
                    <td className={tdClass}>{category.sortOrder}</td>
                    <td className={tdClass}>{category.productCount.toLocaleString("en-AE")}</td>
                    {canWrite && (
                      <td className={tdClass}>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            className="btn-ghost px-2 py-1 text-xs"
                            onClick={() => {
                              setForm(toForm(category));
                              setShowMedia(false);
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn-ghost px-2 py-1 text-xs text-destructive"
                            disabled={deletingSlug === category.slug}
                            onClick={() => void remove(category)}
                          >
                            {deletingSlug === category.slug ? "Deleting…" : "Delete"}
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
