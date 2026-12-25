import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  createAdminRefund,
  getAdminOrders,
  getAdminReturns,
  updateAdminReturn,
} from "@/lib/admin";
import type { Order } from "@/lib/orders.server";
import { orderTotalAmount } from "@/lib/pricing";
import type { DisputeRecord, RefundRecord, ReturnRecord } from "@/lib/returns.server";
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

export const Route = createFileRoute("/admin/returns")({
  component: AdminReturns,
});

function AdminReturns() {
  const [returns, setReturns] = useState<ReturnRecord[]>([]);
  const [refunds, setRefunds] = useState<RefundRecord[]>([]);
  const [disputes, setDisputes] = useState<DisputeRecord[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [error, setError] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [refundAmounts, setRefundAmounts] = useState<Record<string, string>>({});
  const [standalone, setStandalone] = useState({ orderId: "", amount: "", reason: "" });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [returnsData, ordersData] = await Promise.all([
        getAdminReturns(),
        getAdminOrders({ data: {} }),
      ]);
      setReturns(returnsData.returns);
      setRefunds(returnsData.refunds);
      setDisputes(returnsData.disputes);
      setOrders(ordersData);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load returns.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(success);
      await load();
    } catch (err) {
      toast.error("Action failed", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  const setReturnStatus = (item: ReturnRecord, status: "approved" | "rejected" | "received") =>
    run(
      () =>
        updateAdminReturn({
          data: {
            id: item.id,
            status,
            adminNote: notes[item.id] ?? item.adminNote,
          },
        }),
      `Return ${status}`,
    );

  const refundForReturn = (item: ReturnRecord) => {
    const value = Number(refundAmounts[item.id] ?? "");
    if (!Number.isFinite(value) || value <= 0) {
      toast.error("Enter a refund amount in AED.");
      return;
    }
    return run(
      () =>
        createAdminRefund({
          data: {
            orderId: item.orderId,
            returnId: item.id,
            amount: Math.round(value * 100),
            reason: `Return ${item.reference}: ${item.reason}`,
          },
        }),
      "Refund issued",
    );
  };

  const submitStandaloneRefund = (event: FormEvent) => {
    event.preventDefault();
    const value = Number(standalone.amount);
    if (!standalone.orderId || !Number.isFinite(value) || value <= 0) {
      toast.error("Choose an order and enter an amount in AED.");
      return;
    }
    void run(
      () =>
        createAdminRefund({
          data: {
            orderId: standalone.orderId,
            amount: Math.round(value * 100),
            ...(standalone.reason ? { reason: standalone.reason } : {}),
          },
        }),
      "Refund issued",
    );
    setStandalone({ orderId: "", amount: "", reason: "" });
  };

  const refundableOrders = orders.filter((order) =>
    ["paid", "fulfilled", "partially_refunded", "disputed"].includes(order.status),
  );

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">After-sales</p>
        <h1 className="mt-1 text-3xl font-semibold text-navy">Returns, refunds & disputes</h1>
      </div>

      {error && <AdminError message={error} />}

      <Panel title="Return requests" subtitle="Approve, receive and refund customer returns">
        <div className="space-y-4">
          {returns.map((item) => (
            <article key={item.id} className="border border-border p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-semibold text-navy">
                    {item.reference}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      order {item.orderReference} · {item.customerEmail}
                    </span>
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">{item.reason}</p>
                  <ul className="mt-2 text-xs">
                    {item.items.map((line, index) => (
                      <li key={`${line.sku}-${JSON.stringify(line.options ?? {})}-${index}`}>
                        {line.quantity} × {line.name} ({formatAed(line.unitAmount * line.quantity)})
                      </li>
                    ))}
                  </ul>
                </div>
                <StatusPill status={item.status} />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  placeholder="Internal note"
                  aria-label={`Note for ${item.reference}`}
                  className={`${inputClass} w-56`}
                  value={notes[item.id] ?? item.adminNote}
                  onChange={(e) => setNotes({ ...notes, [item.id]: e.target.value })}
                />
                {item.status === "requested" && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void setReturnStatus(item, "approved")}
                      className="border border-primary px-2 py-1.5 text-xs font-semibold uppercase tracking-wider hover:bg-primary/10"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void setReturnStatus(item, "rejected")}
                      className="border border-border px-2 py-1.5 text-xs font-semibold uppercase tracking-wider hover:border-destructive hover:text-destructive"
                    >
                      Reject
                    </button>
                  </>
                )}
                {item.status === "approved" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void setReturnStatus(item, "received")}
                    className="border border-primary px-2 py-1.5 text-xs font-semibold uppercase tracking-wider hover:bg-primary/10"
                  >
                    Mark received
                  </button>
                )}
                {["approved", "received"].includes(item.status) && (
                  <>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="Refund AED"
                      aria-label={`Refund amount for ${item.reference}`}
                      className={`${inputClass} w-32`}
                      value={refundAmounts[item.id] ?? ""}
                      onChange={(e) =>
                        setRefundAmounts({ ...refundAmounts, [item.id]: e.target.value })
                      }
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void refundForReturn(item)}
                      className="btn-brand !py-1.5 text-xs"
                    >
                      Issue refund
                    </button>
                  </>
                )}
              </div>
            </article>
          ))}
          {returns.length === 0 && (
            <p className="text-sm text-muted-foreground">No return requests.</p>
          )}
        </div>
      </Panel>

      <Panel title="Issue a refund" subtitle="Full or partial refund against any paid order">
        <form onSubmit={submitStandaloneRefund} className="grid gap-3 sm:grid-cols-[2fr_1fr_2fr_auto]">
          <select
            required
            aria-label="Order"
            className={inputClass}
            value={standalone.orderId}
            onChange={(e) => setStandalone({ ...standalone, orderId: e.target.value })}
          >
            <option value="">Select an order…</option>
            {refundableOrders.map((order) => (
              <option key={order.id} value={order.id}>
                {order.reference} — {formatAed(orderTotalAmount(order))} (
                {order.status})
              </option>
            ))}
          </select>
          <input
            required
            type="number"
            step="0.01"
            min="0.01"
            aria-label="Refund amount in AED"
            placeholder="Amount AED"
            className={inputClass}
            value={standalone.amount}
            onChange={(e) => setStandalone({ ...standalone, amount: e.target.value })}
          />
          <input
            aria-label="Refund reason"
            placeholder="Reason (optional)"
            className={inputClass}
            value={standalone.reason}
            onChange={(e) => setStandalone({ ...standalone, reason: e.target.value })}
          />
          <button type="submit" disabled={busy} className="btn-brand justify-center">
            Refund
          </button>
        </form>
        <p className="mt-3 text-xs text-muted-foreground">
          Refunds are issued through Stripe against the original payment. Partial refunds are
          supported up to the remaining paid balance.
        </p>
      </Panel>

      <Panel title="Refund ledger" subtitle={`${refunds.length} refunds`}>
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Date</th>
                <th className={thClass}>Order</th>
                <th className={thClass}>Amount</th>
                <th className={thClass}>Reason</th>
                <th className={thClass}>Provider ref</th>
                <th className={thClass}>Status</th>
              </tr>
            </thead>
            <tbody>
              {refunds.map((refund) => (
                <tr key={refund.id}>
                  <td className={tdClass}>{new Date(refund.createdAt).toLocaleString("en-AE")}</td>
                  <td className={tdClass}>{refund.orderReference ?? refund.orderId}</td>
                  <td className={tdClass}>{formatAed(refund.amount)}</td>
                  <td className={tdClass}>{refund.reason}</td>
                  <td className={tdClass}>
                    <span className="text-xs text-muted-foreground">{refund.providerRef ?? "—"}</span>
                  </td>
                  <td className={tdClass}>
                    <StatusPill status={refund.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {refunds.length === 0 && (
            <p className="py-4 text-sm text-muted-foreground">No refunds issued yet.</p>
          )}
        </div>
      </Panel>

      <Panel title="Disputes" subtitle="Chargebacks opened with the payment provider">
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Opened</th>
                <th className={thClass}>Dispute ID</th>
                <th className={thClass}>Amount</th>
                <th className={thClass}>Reason</th>
                <th className={thClass}>Evidence due</th>
                <th className={thClass}>Status</th>
              </tr>
            </thead>
            <tbody>
              {disputes.map((dispute) => (
                <tr key={dispute.id}>
                  <td className={tdClass}>{new Date(dispute.openedAt).toLocaleString("en-AE")}</td>
                  <td className={tdClass}>
                    <span className="text-xs text-muted-foreground">{dispute.providerRef}</span>
                  </td>
                  <td className={tdClass}>{formatAed(dispute.amount)}</td>
                  <td className={tdClass}>{dispute.reason ?? "—"}</td>
                  <td className={tdClass}>
                    {dispute.evidenceDueBy
                      ? new Date(dispute.evidenceDueBy).toLocaleDateString("en-AE")
                      : "—"}
                  </td>
                  <td className={tdClass}>
                    <StatusPill status={dispute.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {disputes.length === 0 && (
            <p className="py-4 text-sm text-muted-foreground">No disputes recorded.</p>
          )}
        </div>
      </Panel>
    </div>
  );
}
