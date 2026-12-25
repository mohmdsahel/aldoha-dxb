import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { getAdminDashboard } from "@/lib/admin";
import type { DashboardStats } from "@/lib/admin.server";
import { orderTotalAmount } from "@/lib/pricing";
import {
  AdminError,
  Panel,
  StatusPill,
  formatAed,
  tableClass,
  tdClass,
  thClass,
} from "@/components/admin/AdminUi";

export const Route = createFileRoute("/admin/")({
  component: AdminDashboard,
});

function AdminDashboard() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    getAdminDashboard()
      .then(setStats)
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : "Could not load dashboard."),
      );
  }, []);

  if (error) return <AdminError message={error} />;
  if (!stats) return <p className="text-sm text-muted-foreground">Loading dashboard…</p>;

  const cards: Array<[string, string]> = [
    ["Net revenue (settled)", formatAed(stats.revenue)],
    ["VAT collected", formatAed(stats.taxCollected)],
    ["Paid orders", String(stats.ordersPaid)],
    ["Pending payment", String(stats.ordersPending)],
    ["Refunded", formatAed(stats.refunded)],
    ["Open returns", String(stats.returnsOpen)],
    ["Open disputes", String(stats.disputesOpen)],
    ["Customers & staff", String(stats.usersTotal)],
    ["Active promotions", String(stats.activePromotions)],
    ["Fraud flags", String(stats.fraudFlags)],
  ];

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">Overview</p>
        <h1 className="mt-1 text-3xl font-semibold text-navy">Dashboard</h1>
      </div>

      <div className="grid gap-px border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
        {cards.map(([label, value]) => (
          <div key={label} className="bg-background p-5">
            <p className="text-[0.65rem] uppercase tracking-[0.12em] text-muted-foreground">
              {label}
            </p>
            <p className="mt-2 font-display text-3xl font-semibold text-navy">{value}</p>
          </div>
        ))}
      </div>

      <Panel title="Integration status">
        <ul className="grid gap-3 text-sm sm:grid-cols-3">
          <li className="flex items-center justify-between border border-border px-4 py-3">
            <span>Shopify backend</span>
            <StatusPill status={stats.shopifyConfigured ? "active" : "pending"} />
          </li>
          <li className="flex items-center justify-between border border-border px-4 py-3">
            <span>Stripe payments</span>
            <StatusPill status={stats.stripeConfigured ? "active" : "pending"} />
          </li>
          <li className="flex items-center justify-between border border-border px-4 py-3">
            <span>Focus6 live stock</span>
            <StatusPill status={stats.focus6Configured ? "active" : "pending"} />
          </li>
        </ul>
      </Panel>

      <Panel title="Recent orders" subtitle="Latest activity across all channels">
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Reference</th>
                <th className={thClass}>Date</th>
                <th className={thClass}>Customer</th>
                <th className={thClass}>Status</th>
                <th className={thClass}>Total</th>
              </tr>
            </thead>
            <tbody>
              {stats.recentOrders.map((order) => (
                <tr key={order.id}>
                  <td className={tdClass}>{order.reference}</td>
                  <td className={tdClass}>{new Date(order.createdAt).toLocaleString("en-AE")}</td>
                  <td className={tdClass}>
                    {order.customer.name}
                    <span className="block text-xs text-muted-foreground">
                      {order.customer.email}
                    </span>
                  </td>
                  <td className={tdClass}>
                    <StatusPill status={order.status} />
                  </td>
                  <td className={tdClass}>
                    {formatAed(orderTotalAmount(order))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {stats.recentOrders.length === 0 && (
            <p className="py-4 text-sm text-muted-foreground">No orders yet.</p>
          )}
        </div>
      </Panel>
    </div>
  );
}
