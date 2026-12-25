import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { deleteAdminMedia, getAdminMedia, saveAdminMedia } from "@/lib/admin";
import type { MediaAsset } from "@/lib/catalogue-admin";
import { AdminError, Panel, inputClass } from "@/components/admin/AdminUi";

const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export function CatalogueMedia({ canWrite }: { canWrite: boolean }) {
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [altText, setAltText] = useState("");
  const [uploading, setUploading] = useState(false);
  const [editingId, setEditingId] = useState("");
  const [altDraft, setAltDraft] = useState("");
  const [busyId, setBusyId] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    getAdminMedia()
      .then((rows) => {
        if (!active) return;
        setAssets(rows);
        setError("");
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Could not load media.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadNonce]);

  const reload = () => setReloadNonce((value) => value + 1);

  const upload = async (event: FormEvent) => {
    event.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) {
      toast.error("Choose an image file first.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Images must be 5 MB or smaller.");
      return;
    }
    setUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("altText", altText);
      const response = await fetch("/api/admin/media", {
        method: "POST",
        body,
        credentials: "same-origin",
      });
      const payload = (await response.json().catch(() => null)) as
        | { error?: string; asset?: MediaAsset }
        | null;
      if (!response.ok) {
        throw new Error(payload?.error ?? `Upload failed (${response.status}).`);
      }
      toast.success(`Uploaded ${payload?.asset?.originalName ?? file.name}`);
      setAltText("");
      if (fileRef.current) fileRef.current.value = "";
      reload();
    } catch (err) {
      toast.error("Upload failed", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setUploading(false);
    }
  };

  const copyUrl = async (asset: MediaAsset) => {
    try {
      await navigator.clipboard.writeText(asset.url);
      toast.success("Image path copied");
    } catch {
      toast.error("Copy failed", { description: `Copy this path manually: ${asset.url}` });
    }
  };

  const saveAlt = async (asset: MediaAsset) => {
    setBusyId(asset.id);
    try {
      await saveAdminMedia({ data: { id: asset.id, altText: altDraft } });
      toast.success("Alt text updated");
      setEditingId("");
      reload();
    } catch (err) {
      toast.error("Could not update alt text", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusyId("");
    }
  };

  const remove = async (asset: MediaAsset) => {
    if (!window.confirm(`Delete "${asset.originalName}"? Images still used by products or categories cannot be deleted.`)) {
      return;
    }
    setBusyId(asset.id);
    try {
      await deleteAdminMedia({ data: { id: asset.id } });
      toast.success(`Deleted ${asset.originalName}`);
      reload();
    } catch (err) {
      toast.error("Could not delete image", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusyId("");
    }
  };

  return (
    <div className="space-y-5">
      {canWrite && (
        <Panel
          title="Upload image"
          subtitle="PNG, JPEG, WebP or GIF · up to 5 MB · stored locally under /uploads/catalogue"
        >
          <form onSubmit={upload} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
            <input
              ref={fileRef}
              type="file"
              required
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="w-full border border-input bg-background px-3 py-1.5 text-sm file:mr-3 file:border-0 file:bg-secondary file:px-3 file:py-1 file:text-xs file:font-semibold file:uppercase file:tracking-[0.08em]"
              aria-label="Image file"
            />
            <input
              className={inputClass}
              value={altText}
              maxLength={200}
              placeholder="Alt text (optional, for accessibility)"
              aria-label="Alt text"
              onChange={(event) => setAltText(event.target.value)}
            />
            <button type="submit" className="btn-brand justify-center" disabled={uploading}>
              {uploading ? "Uploading…" : "Upload"}
            </button>
          </form>
        </Panel>
      )}

      <Panel
        title="Media library"
        subtitle={`${assets.length} image${assets.length === 1 ? "" : "s"} · usage counts include products and categories`}
      >
        {error && <AdminError message={error} />}
        {loading && assets.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">Loading media…</p>
        ) : assets.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">
            No uploaded images yet. Upload one above, or use the built-in product and category images on
            products directly.
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {assets.map((asset) => (
              <article key={asset.id} className="flex flex-col border border-border bg-background">
                <div className="flex aspect-[4/3] items-center justify-center overflow-hidden bg-secondary">
                  <img
                    src={asset.url}
                    alt={asset.altText || asset.originalName}
                    loading="lazy"
                    className="h-full w-full object-contain"
                  />
                </div>
                <div className="flex flex-1 flex-col gap-2 p-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-navy" title={asset.originalName}>
                        {asset.originalName}
                      </p>
                      <p className="text-muted-foreground">
                        {asset.mimeType} · {formatBytes(asset.sizeBytes)}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 px-2 py-0.5 text-[0.62rem] font-semibold uppercase tracking-[0.08em] ${
                        asset.usageCount > 0 ? "bg-primary/15 text-navy" : "bg-secondary text-muted-foreground"
                      }`}
                    >
                      used {asset.usageCount}×
                    </span>
                  </div>
                  <code className="block truncate bg-secondary px-2 py-1 font-mono text-[0.68rem]" title={asset.url}>
                    {asset.url}
                  </code>
                  {editingId === asset.id ? (
                    <div className="flex gap-2">
                      <input
                        className={`${inputClass} py-1 text-xs`}
                        value={altDraft}
                        maxLength={200}
                        aria-label="Alt text"
                        onChange={(event) => setAltDraft(event.target.value)}
                      />
                      <button
                        type="button"
                        className="btn-brand px-2 py-1 text-xs"
                        disabled={busyId === asset.id}
                        onClick={() => void saveAlt(asset)}
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        className="btn-ghost px-2 py-1 text-xs"
                        onClick={() => setEditingId("")}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <p className="min-h-4 text-muted-foreground">
                      {asset.altText ? `Alt: ${asset.altText}` : "No alt text set."}
                    </p>
                  )}
                  <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
                    <button type="button" className="btn-ghost px-2 py-1 text-xs" onClick={() => void copyUrl(asset)}>
                      Copy path
                    </button>
                    {canWrite && (
                      <>
                        <button
                          type="button"
                          className="btn-ghost px-2 py-1 text-xs"
                          onClick={() => {
                            setEditingId(asset.id);
                            setAltDraft(asset.altText);
                          }}
                        >
                          Edit alt
                        </button>
                        <button
                          type="button"
                          className="btn-ghost px-2 py-1 text-xs text-destructive"
                          disabled={busyId === asset.id}
                          onClick={() => void remove(asset)}
                        >
                          {busyId === asset.id ? "Working…" : "Delete"}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
