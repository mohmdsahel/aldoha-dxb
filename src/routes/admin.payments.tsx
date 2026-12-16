import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { getAdminPayments, reconcileAdminPayment } from "@/lib/admin";
import type { Order, PaymentRow } from "@/lib/orders.server";
import {
  AdminError,
  Panel,
  StatusPill,
  formatAed,
  tableClass,
  tdClass,
  thClass,
} from "@/components/admin/AdminUi";

export const Route = createFileRoute("/admin/payments")({
  component: AdminPayments,
});

function AdminPayments() {
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [pending, setPending] = useState<Order[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await getAdminPayments();
      setPayments(result.payments);
      setPending(result.pending);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load payments.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const reconcile = async (orderId: string) => {
    setBusy(true);
    try {
      const updated = await reconcileAdminPayment({ data: { orderId } });
      toast.success(`Order ${updated.reference} is now ${updated.status}`);
      await load();
    } catch (err) {
      toast.error("Reconciliation failed", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">Finance</p>
        <h1 className="mt-1 text-3xl font-semibold text-navy">Payment reconciliation</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Review settled transactions and reconcile pending orders against the payment provider.
        </p>
      </div>

      {error && <AdminError message={error} />}

      <Panel title="Pending orders" subtitle="Check status with Stripe if the webhook is delayed">
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Reference</th>
                <th className={thClass}>Created</th>
                <th className={thClass}>Customer</th>
                <th className={thClass}>Total</th>
                <th className={thClass}>Session</th>
                <th className={thClass}>Action</th>
              </tr>
            </thead>
            <tbody>
              {pending.map((order) => (
                <tr key={order.id}>
                  <td className={tdClass}>{order.reference}</td>
                  <td className={tdClass}>{new Date(order.createdAt).toLocaleString("en-AE")}</td>
                  <td className={tdClass}>{order.customer.email}</td>
                  <td className={tdClass}>
                    {formatAed(Math.max(0, order.subtotal - order.discount))}
                  </td>
                  <td className={tdClass}>
                    <span className="text-xs text-muted-foreground">{order.paymentRef ?? "—"}</span>
                  </td>
                  <td className={tdClass}>
                    <button
                      type="button"
                      disabled={busy || !order.paymentRef}
                      onClick={() => void reconcile(order.id)}
                      className="border border-primary px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:bg-primary/10 disabled:opacity-50"
                    >
                      Reconcile
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pending.length === 0 && (
            <p className="py-4 text-sm text-muted-foreground">No pending orders to reconcile.</p>
          )}
        </div>
      </Panel>

      <Panel title="Payment ledger" subtitle={`${payments.length} transactions`}>
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Date</th>
                <th className={thClass}>Order</th>
                <th className={thClass}>Provider</th>
                <th className={thClass}>Provider ref</th>
                <th className={thClass}>Amount</th>
                <th className={thClass}>Status</th>
              </tr>
            </thead>
            <tbody>
              {payments.map((payment) => (
                <tr key={payment.id}>
                  <td className={tdClass}>{new Date(payment.createdAt).toLocaleString("en-AE")}</td>
                  <td className={tdClass}>
                    {payment.orderReference ?? "—"}
                    {payment.orderStatus && (
                      <span className="ml-2">
                        <StatusPill status={payment.orderStatus} />
                      </span>
                    )}
                  </td>
                  <td className={tdClass}>{payment.provider}</td>
                  <td className={tdClass}>
                    <span className="text-xs text-muted-foreground">{payment.providerRef}</span>
                  </td>
                  <td className={tdClass}>{formatAed(payment.amount)}</td>
                  <td className={tdClass}>
                    <StatusPill status={payment.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {payments.length === 0 && (
            <p className="py-4 text-sm text-muted-foreground">No payments recorded yet.</p>
          )}
        </div>
      </Panel>
    </div>
  );
}
