import { useState } from "react";
import { toast } from "sonner";
import type { CatalogueImportResult } from "@/lib/catalogue-admin";
import {
  AdminError,
  Panel,
  StatusPill,
  formatAed,
  tableClass,
  tdClass,
  thClass,
} from "@/components/admin/AdminUi";

const csvEscape = (value: string) =>
  /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

const downloadTemplate = () => {
  const headers = [
    "sku",
    "name",
    "category",
    "price",
    "stock",
    "status",
    "slug",
    "description",
    "image",
    "options",
    "specs",
    "currency",
  ];
  const sample = [
    "ALDOHA-1001",
    "SAMPLE Headlamp Assembly",
    "Automotive lighting",
    "1250.00",
    "10",
    "active",
    "sample-headlamp-assembly",
    "Sample description — replace with real product details.",
    "/light1.png",
    '[{"name":"Fitment","values":["Universal","Left hand drive"]}]',
    '[{"label":"Warranty","value":"12 months"}]',
    "AED",
  ];
  const csv = `\ufeff${headers.map(csvEscape).join(",")}\r\n${sample.map(csvEscape).join(",")}\r\n`;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "catalogue-import-template.csv";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
};

const deltaLabel = (value: number) => (value > 0 ? `+${value}` : value < 0 ? `${value}` : "—");

export function CatalogueImport() {
  const [file, setFile] = useState<File | null>(null);
  const [createMissingCategories, setCreateMissingCategories] = useState(false);
  const [result, setResult] = useState<CatalogueImportResult | null>(null);
  const [error, setError] = useState("");
  const [busyMode, setBusyMode] = useState<"" | "validate" | "apply">("");

  const run = async (mode: "validate" | "apply") => {
    if (!file) {
      toast.error("Choose a CSV, TSV or XLSX file first.");
      return;
    }
    if (
      mode === "apply" &&
      !window.confirm(
        "Apply this import to the live catalogue? Valid rows will create or update products and adjust stock through the inventory ledger.",
      )
    ) {
      return;
    }
    setBusyMode(mode);
    setError("");
    try {
      const body = new FormData();
      body.append("file", file);
      body.append("mode", mode);
      body.append("createMissingCategories", String(createMissingCategories));
      const response = await fetch("/api/admin/catalogue/import", {
        method: "POST",
        body,
        credentials: "same-origin",
      });
      const payload = (await response.json().catch(() => null)) as
        | { error?: string; result?: CatalogueImportResult }
        | null;
      if (payload?.result) setResult(payload.result);
      if (!response.ok) {
        const message = payload?.error ?? `Import request failed (${response.status}).`;
        setError(message);
        toast.error(mode === "apply" ? "Import not applied" : "Validation failed", {
          description: message,
        });
        return;
      }
      if (!payload?.result) throw new Error("The server returned an empty import result.");
      const summary = payload.result;
      if (mode === "validate") {
        toast.success(
          summary.errorCount > 0
            ? `Validation finished with ${summary.errorCount} error${summary.errorCount === 1 ? "" : "s"}`
            : `Validation passed: ${summary.validRows} row${summary.validRows === 1 ? "" : "s"} ready`,
        );
      } else {
        toast.success(
          `Import applied: ${summary.createCount} created, ${summary.updateCount} updated`,
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Please try again.";
      setError(message);
      toast.error("Import request failed", { description: message });
    } finally {
      setBusyMode("");
    }
  };

  return (
    <div className="space-y-5">
      <Panel
        title="Import catalogue"
        subtitle="CSV, TSV or XLSX · validated dry-run first, applied atomically through the inventory ledger"
        actions={
          <button type="button" className="btn-ghost" onClick={downloadTemplate}>
            Download CSV template
          </button>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            <input
              type="file"
              accept=".csv,.tsv,.txt,.xlsx"
              aria-label="Catalogue import file"
              className="w-full border border-input bg-background px-3 py-1.5 text-sm file:mr-3 file:border-0 file:bg-secondary file:px-3 file:py-1 file:text-xs file:font-semibold file:uppercase file:tracking-[0.08em]"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={createMissingCategories}
                onChange={(event) => setCreateMissingCategories(event.target.checked)}
              />
              Create missing categories
            </label>
          </div>

          <div className="space-y-1 text-xs text-muted-foreground">
            <p>
              Required columns: <code className="font-mono">sku</code>,{" "}
              <code className="font-mono">name</code>, <code className="font-mono">category</code>,{" "}
              <code className="font-mono">price</code>. Optional:{" "}
              <code className="font-mono">stock</code>, <code className="font-mono">status</code>,{" "}
              <code className="font-mono">slug</code>, <code className="font-mono">description</code>,{" "}
              <code className="font-mono">image</code>, <code className="font-mono">options</code>,{" "}
              <code className="font-mono">specs</code>, <code className="font-mono">currency</code>.
            </p>
            <p>
              Rows match existing products by SKU. Blank optional fields keep the existing value. Stock is
              compared against current on-hand quantities and only changes when it differs; stock can never
              drop below reserved quantities. Options and specs are JSON arrays. Images must be local paths
              starting with <code className="font-mono">/</code>. Legacy <code className="font-mono">.xls</code>{" "}
              files must be re-saved as <code className="font-mono">.xlsx</code> or CSV.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-ghost"
              disabled={busyMode !== "" || !file}
              onClick={() => void run("validate")}
            >
              {busyMode === "validate" ? "Validating…" : "Validate preview"}
            </button>
            <button
              type="button"
              className="btn-brand"
              disabled={busyMode !== "" || !file}
              onClick={() => void run("apply")}
            >
              {busyMode === "apply" ? "Applying…" : "Apply import"}
            </button>
          </div>
          {error && <AdminError message={error} />}
        </div>
      </Panel>

      {result && (
        <>
          <Panel
            title={result.applied ? "Import applied" : result.mode === "validate" ? "Validation preview" : "Import result"}
            subtitle={`${result.filename} · ${result.mode === "validate" ? "dry run, no changes written" : result.applied ? "changes committed" : "not applied"}`}
          >
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {[
                { label: "Total rows", value: result.totalRows.toLocaleString("en-AE") },
                { label: "Valid rows", value: result.validRows.toLocaleString("en-AE") },
                { label: "Create", value: result.createCount.toLocaleString("en-AE") },
                { label: "Update", value: result.updateCount.toLocaleString("en-AE") },
                { label: "Stock changes", value: result.stockAdjustmentCount.toLocaleString("en-AE") },
                { label: "Errors", value: result.errorCount.toLocaleString("en-AE") },
              ].map((item) => (
                <div key={item.label} className="border border-border bg-secondary/50 p-3">
                  <p className="text-[0.62rem] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                    {item.label}
                  </p>
                  <p className="mt-1 font-display text-2xl font-semibold text-navy">{item.value}</p>
                </div>
              ))}
            </div>
            {result.unchangedCount > 0 && (
              <p className="mt-3 text-xs text-muted-foreground">
                {result.unchangedCount.toLocaleString("en-AE")} row
                {result.unchangedCount === 1 ? " is" : "s are"} unchanged.
              </p>
            )}
            {result.importId && (
              <p className="mt-1 text-xs text-muted-foreground">
                Import reference: <code className="font-mono">{result.importId}</code>
              </p>
            )}
            {result.categoriesToCreate.length > 0 && (
              <div className="mt-4">
                <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Categories to create
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {result.categoriesToCreate.map((category) => (
                    <span key={category.slug} className="border border-border bg-secondary px-2 py-1 text-xs">
                      {category.title}{" "}
                      <code className="font-mono text-[0.65rem] text-muted-foreground">/{category.slug}</code>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </Panel>

          {result.errors.length > 0 && (
            <Panel
              title="Validation errors"
              subtitle={`Showing ${result.errors.length} of ${result.errorCount} error${result.errorCount === 1 ? "" : "s"} · fix these rows and re-upload`}
            >
              <div className="max-h-80 overflow-auto">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th className={thClass}>Row</th>
                      <th className={thClass}>SKU</th>
                      <th className={thClass}>Field</th>
                      <th className={thClass}>Message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.errors.map((row, index) => (
                      <tr key={`${row.rowNumber}-${row.field}-${index}`}>
                        <td className={tdClass}>{row.rowNumber}</td>
                        <td className={`${tdClass} font-mono text-xs`}>{row.sku || "—"}</td>
                        <td className={tdClass}>{row.field}</td>
                        <td className={`${tdClass} text-destructive`}>{row.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}

          {result.preview.length > 0 && (
            <Panel
              title="Row preview"
              subtitle={`First ${result.preview.length} of ${result.totalRows} row${result.totalRows === 1 ? "" : "s"}`}
            >
              <div className="max-h-[32rem] overflow-auto">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th className={thClass}>Row</th>
                      <th className={thClass}>SKU</th>
                      <th className={thClass}>Name</th>
                      <th className={thClass}>Category</th>
                      <th className={thClass}>Price</th>
                      <th className={thClass}>Stock</th>
                      <th className={thClass}>Δ Stock</th>
                      <th className={thClass}>Status</th>
                      <th className={thClass}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.preview.map((row) => (
                      <tr key={`${row.rowNumber}-${row.sku}`}>
                        <td className={tdClass}>{row.rowNumber}</td>
                        <td className={`${tdClass} font-mono text-xs`}>{row.sku}</td>
                        <td className={tdClass}>{row.name}</td>
                        <td className={tdClass}>{row.categoryTitle}</td>
                        <td className={tdClass}>{formatAed(row.priceMinor)}</td>
                        <td className={tdClass}>{row.stock === null ? "keep" : row.stock}</td>
                        <td className={tdClass}>{deltaLabel(row.stockDelta)}</td>
                        <td className={tdClass}>
                          <StatusPill status={row.status} />
                        </td>
                        <td className={tdClass}>
                          <StatusPill status={row.action} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </>
      )}

      <Panel title="Import workflow" subtitle="How this protects the live catalogue">
        <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
          <li>Validate preview checks every row and shows exact errors without writing anything.</li>
          <li>Apply import re-validates in a single transaction; if any row has an error, nothing is written.</li>
          <li>New products receive a fresh opaque product ID; existing SKUs keep their ID and SKU.</li>
          <li>Stock changes post to the inventory ledger with idempotency keys, so retries cannot double-count.</li>
          <li>Every applied import writes a <code className="font-mono">catalogue.import.applied</code> audit entry.</li>
        </ol>
      </Panel>
    </div>
  );
}
