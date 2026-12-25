import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { getAdminReports } from "@/lib/admin";
import type { ReportSummary } from "@/lib/admin.server";
import { AdminError, Panel, StatusPill, formatAed, tableClass, tdClass, thClass } from "@/components/admin/AdminUi";

export const Route = createFileRoute("/admin/reports")({
  component: AdminReports,
});

function AdminReports() {
  const [report, setReport] = useState<ReportSummary | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setReport(await getAdminReports());
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load reports.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const maxDayRevenue = Math.max(1, ...(report?.byDay.map((day) => day.revenue) ?? [0]));

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">Analytics</p>
        <h1 className="mt-1 text-3xl font-semibold text-navy">Reports & analytics</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Revenue, discounts, refunds and product performance across settled orders. Revenue is
          shown net of VAT; VAT collected is reported separately.
        </p>
      </div>

      {error && <AdminError message={error} />}

      {report && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Stat label="Net revenue (settled)" value={formatAed(report.revenue)} />
            <Stat label="VAT collected" value={formatAed(report.taxCollected)} />
            <Stat label="Orders (settled)" value={String(report.orderCount)} />
            <Stat label="Average order value" value={formatAed(report.averageOrderValue)} />
            <Stat label="Discounts given" value={formatAed(report.discounts)} />
            <Stat label="Refunds issued" value={formatAed(report.refunds)} />
          </div>

          <Panel title="Revenue by day" subtitle="Last 30 days with settled orders">
            {report.byDay.length === 0 ? (
              <p className="text-sm text-muted-foreground">No settled orders yet.</p>
            ) : (
              <div className="space-y-2">
                {report.byDay.map((day) => (
                  <div key={day.day} className="grid grid-cols-[7rem_1fr_auto] items-center gap-3 text-xs">
                    <span className="text-muted-foreground">{day.day}</span>
                    <div className="h-3 bg-secondary">
                      <div
                        className="h-full bg-primary"
                        style={{ width: `${Math.max(2, Math.round((day.revenue / maxDayRevenue) * 100))}%` }}
                      />
                    </div>
                    <span className="text-right tabular-nums">
                      {formatAed(day.revenue)} · {day.orders} orders
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Top products" subtitle="By units sold">
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th className={thClass}>Product</th>
                      <th className={thClass}>Units</th>
                      <th className={thClass}>Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.topProducts.map((product) => (
                      <tr key={product.productId}>
                        <td className={tdClass}>{product.name}</td>
                        <td className={tdClass}>{product.quantity}</td>
                        <td className={tdClass}>{formatAed(product.revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {report.topProducts.length === 0 && (
                  <p className="py-4 text-sm text-muted-foreground">No product sales yet.</p>
                )}
              </div>
            </Panel>

            <Panel title="Orders by status" subtitle="All time">
              <div className="space-y-2">
                {report.byStatus.map((entry) => (
                  <div key={entry.status} className="flex items-center justify-between border-b border-border pb-2 text-sm">
                    <StatusPill status={entry.status} />
                    <span className="tabular-nums text-navy">{entry.count}</span>
                  </div>
                ))}
                {report.byStatus.length === 0 && (
                  <p className="text-sm text-muted-foreground">No orders yet.</p>
                )}
              </div>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="border border-border bg-card p-4">
      <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-navy">{value}</p>
    </div>
  );
}
