import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { getAdminInvoices, getAdminOrders, setAdminOrderStatus } from "@/lib/admin";
import type { DocumentSummary } from "@/lib/invoicing";
import type { Order } from "@/lib/orders.server";
import { orderTotalAmount } from "@/lib/pricing";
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

export const Route = createFileRoute("/admin/orders")({
  component: AdminOrders,
});

const STATUSES = [
  "",
  "pending",
  "paid",
  "fulfilled",
  "partially_refunded",
  "refunded",
  "disputed",
  "cancelled",
  "failed",
  "expired",
];

function AdminOrders() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [status, setStatus] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [result, docs] = await Promise.all([
        getAdminOrders({
          data: { status: status || undefined, email: email || undefined },
        }),
        getAdminInvoices(),
      ]);
      setOrders(result);
      setDocuments([...docs.invoices, ...docs.creditNotes]);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load orders.");
    }
  }, [status, email]);

  useEffect(() => {
    void load();
  }, [load]);

  const changeStatus = async (order: Order, next: "fulfilled" | "cancelled" | "paid") => {
    setBusy(true);
    try {
      await setAdminOrderStatus({ data: { orderId: order.id, status: next } });
      toast.success(`Order ${order.reference} marked ${next}`);
      await load();
    } catch (err) {
      toast.error("Could not update order", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">Operations</p>
        <h1 className="mt-1 text-3xl font-semibold text-navy">Orders</h1>
      </div>

      <Panel
        title="Filter"
        actions={
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void load();
            }}
          >
            <select
              aria-label="Filter by status"
              className={`${inputClass} w-40`}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              {STATUSES.map((item) => (
                <option key={item} value={item}>
                  {item === "" ? "All statuses" : item.replace(/_/g, " ")}
                </option>
              ))}
            </select>
            <input
              aria-label="Filter by email"
              placeholder="Customer email"
              className={`${inputClass} w-56`}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button type="submit" className="btn-brand">
              Apply
            </button>
          </form>
        }
      >
        <p className="text-sm text-muted-foreground">
          {orders.length} order{orders.length === 1 ? "" : "s"} shown. Paid orders can be marked
          fulfilled once dispatched; pending orders can be cancelled.
        </p>
      </Panel>

      {error && <AdminError message={error} />}

      <Panel title="Order processing">
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Reference</th>
                <th className={thClass}>Date</th>
                <th className={thClass}>Customer</th>
                <th className={thClass}>Items</th>
                <th className={thClass}>Status</th>
                <th className={thClass}>Total</th>
                <th className={thClass}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((order) => {
                const total = orderTotalAmount(order);
                const orderDocs = documents.filter((doc) => doc.orderId === order.id);
                return (
                  <tr key={order.id}>
                    <td className={tdClass}>
                      <span className="font-semibold">{order.reference}</span>
                      <span className="block text-xs text-muted-foreground">
                        {order.paymentMode}
                        {order.promoCode ? ` · ${order.promoCode}` : ""}
                      </span>
                    </td>
                    <td className={tdClass}>{new Date(order.createdAt).toLocaleString("en-AE")}</td>
                    <td className={tdClass}>
                      {order.customer.name}
                      <span className="block text-xs text-muted-foreground">
                        {order.customer.email} · {order.customer.phone}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {order.customer.address}, {order.customer.city}
                      </span>
                    </td>
                    <td className={tdClass}>
                      <ul className="space-y-0.5 text-xs">
                        {order.lines.map((line) => (
                          <li key={`${line.sku}-${JSON.stringify(line.options)}`}>
                            {line.quantity} × {line.name}
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className={tdClass}>
                      <StatusPill status={order.status} />
                      {order.promoName && (
                        <span className="mt-1 block text-xs text-muted-foreground">
                          {order.promoName}
                        </span>
                      )}
                    </td>
                    <td className={tdClass}>
                      {formatAed(total)}
                      {order.discount > 0 && (
                        <span className="block text-xs text-muted-foreground">
                          Discount −{formatAed(order.discount)}
                        </span>
                      )}
                      {order.shippingAmount > 0 && (
                        <span className="block text-xs text-muted-foreground">
                          Delivery {formatAed(order.shippingAmount)}
                          {order.shippingName ? ` · ${order.shippingName}` : ""}
                        </span>
                      )}
                      {order.taxAmount > 0 && (
                        <span className="block text-xs text-muted-foreground">
                          VAT {formatAed(order.taxAmount)} (
                          {Number((order.taxRateBp / 100).toFixed(2))}%{" "}
                          {order.taxInclusive ? "incl." : "excl."})
                        </span>
                      )}
                      {orderDocs.length > 0 && (
                        <span className="mt-1 flex flex-col gap-0.5">
                          {orderDocs.map((doc) => (
                            <Link
                              key={doc.id}
                              to="/admin/documents/$documentId"
                              params={{ documentId: doc.id }}
                              className="text-xs font-semibold text-primary hover:underline"
                            >
                              {doc.kind === "credit-note" ? "Credit note" : "Invoice"} {doc.number}
                            </Link>
                          ))}
                        </span>
                      )}
                    </td>
                    <td className={tdClass}>
                      <div className="flex flex-col gap-1.5">
                        {order.status === "paid" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void changeStatus(order, "fulfilled")}
                            className="border border-primary px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:bg-primary/10"
                          >
                            Mark fulfilled
                          </button>
                        )}
                        {order.status === "pending" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void changeStatus(order, "cancelled")}
                            className="border border-border px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:border-destructive hover:text-destructive"
                          >
                            Cancel order
                          </button>
                        )}
                        {["paid", "fulfilled", "partially_refunded"].includes(order.status) && (
                          <>
                            <Link
                              to="/admin/shipments"
                              className="border border-border px-2 py-1 text-center text-xs font-semibold uppercase tracking-wider hover:border-primary"
                            >
                              Fulfill / ship
                            </Link>
                            <Link
                              to="/admin/packing-slips/$orderId"
                              params={{ orderId: order.id }}
                              className="border border-border px-2 py-1 text-center text-xs font-semibold uppercase tracking-wider hover:border-primary"
                            >
                              Packing slip
                            </Link>
                          </>
                        )}
                        {order.status === "fulfilled" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void changeStatus(order, "paid")}
                            className="border border-border px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:border-primary"
                          >
                            Reopen as paid
                          </button>
                        )}
                        <Link
                          to="/admin/packing-slips/$orderId"
                          params={{ orderId: order.id }}
                          className="text-center text-xs font-semibold text-primary hover:underline"
                        >
                          View packing slip
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {orders.length === 0 && (
            <p className="py-4 text-sm text-muted-foreground">No orders match these filters.</p>
          )}
        </div>
      </Panel>
    </div>
  );
}
