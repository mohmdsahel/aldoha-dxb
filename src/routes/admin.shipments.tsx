import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  cancelAdminOrder,
  cancelAdminShipment,
  createAdminShipment,
  getAdminFulfillmentWorkspace,
  getAdminOrderDetail,
  markAdminShipmentDelivered,
  markAdminShipmentShipped,
} from "@/lib/admin";
import type {
  AdminFulfillmentQueueItem,
  AdminFulfillmentWorkspace,
  AdminOrderDetail,
} from "@/lib/admin.server";
import type { Shipment } from "@/lib/fulfillment.server";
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

export const Route = createFileRoute("/admin/shipments")({
  component: AdminShipments,
});

function AdminShipments() {
  const [data, setData] = useState<AdminFulfillmentWorkspace | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await getAdminFulfillmentWorkspace());
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load fulfillment workspace.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Operations</p>
          <h1 className="mt-1 text-3xl font-semibold text-navy">Fulfillment & shipments</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Create partial or full shipments, track dispatch and delivery, and cancel orders with
            refund and restock.
          </p>
        </div>
        <button type="button" className="btn-ghost" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      {error && <AdminError message={error} />}

      <Panel title="Awaiting fulfillment" subtitle="Paid orders with remaining items to ship">
        {!data ? (
          <p className="text-sm text-muted-foreground">Loading fulfillment queue…</p>
        ) : data.queue.length === 0 ? (
          <p className="text-sm text-muted-foreground">No paid orders are waiting to be shipped.</p>
        ) : (
          <div className="space-y-5">
            {data.queue.map((item) => (
              <OrderFulfillmentCard
                key={`${item.order.id}:${item.fulfillment.totalAllocated}:${item.fulfillment.totalShipped}:${item.shipments.length}`}
                item={item}
                onChanged={load}
              />
            ))}
          </div>
        )}
      </Panel>

      <Panel title="Recent shipments" subtitle="Most recent 100 shipments across all orders">
        {!data ? (
          <p className="text-sm text-muted-foreground">Loading shipments…</p>
        ) : (
          <div className="overflow-x-auto">
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Shipment</th>
                  <th className={thClass}>Order</th>
                  <th className={thClass}>Items</th>
                  <th className={thClass}>Carrier / tracking</th>
                  <th className={thClass}>Status</th>
                  <th className={thClass}>Dates</th>
                  <th className={thClass}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.recentShipments.map((shipment) => (
                  <ShipmentRow key={shipment.id} shipment={shipment} onChanged={load} />
                ))}
              </tbody>
            </table>
            {data.recentShipments.length === 0 && (
              <p className="py-4 text-sm text-muted-foreground">No shipments created yet.</p>
            )}
          </div>
        )}
      </Panel>
    </div>
  );
}

function OrderFulfillmentCard({
  item,
  onChanged,
}: {
  item: AdminFulfillmentQueueItem;
  onChanged: () => Promise<void>;
}) {
  const { order, fulfillment, shipments } = item;
  const [quantities, setQuantities] = useState<Record<number, string>>(() =>
    Object.fromEntries(fulfillment.lines.map((line) => [line.lineIndex, String(line.remaining)])),
  );
  const [carrier, setCarrier] = useState("");
  const [service, setService] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [trackingUrl, setTrackingUrl] = useState("");
  const [notes, setNotes] = useState("");
  const [shipNow, setShipNow] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showCancel, setShowCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [restock, setRestock] = useState(true);
  const [detail, setDetail] = useState<AdminOrderDetail | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);

  const submitShipment = async (event: FormEvent) => {
    event.preventDefault();
    const items = fulfillment.lines.flatMap((line) => {
      const quantity = Number.parseInt(quantities[line.lineIndex] ?? "0", 10);
      return Number.isFinite(quantity) && quantity > 0
        ? [{ lineIndex: line.lineIndex, quantity }]
        : [];
    });
    if (items.length === 0) {
      toast.error("Enter a quantity for at least one item.");
      return;
    }
    setBusy(true);
    try {
      const shipment = await createAdminShipment({
        data: {
          orderId: order.id,
          items,
          carrier,
          ...(service.trim() ? { service: service.trim() } : {}),
          trackingNumber: trackingNumber.trim() || null,
          trackingUrl: trackingUrl.trim() || null,
          notes: notes.trim(),
          status: shipNow ? "shipped" : "pending",
        },
      });
      toast.success(
        shipNow
          ? `Shipment ${shipment.reference} dispatched`
          : `Shipment ${shipment.reference} prepared`,
      );
      await onChanged();
    } catch (err) {
      toast.error("Could not create shipment", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  const submitCancel = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await cancelAdminOrder({
        data: { orderId: order.id, reason: cancelReason, restock },
      });
      toast.success(
        `Order ${order.reference} cancelled${result.refund ? ` · refunded ${formatAed(result.refund.amount)}` : ""}`,
        {
          description: `${result.restockedQuantity} item(s) restocked · ${result.cancelledShipments} shipment(s) cancelled`,
        },
      );
      setShowCancel(false);
      await onChanged();
    } catch (err) {
      toast.error("Could not cancel order", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  const loadDetail = async () => {
    if (detail) {
      setDetail(null);
      return;
    }
    setDetailBusy(true);
    try {
      setDetail(await getAdminOrderDetail({ data: { orderId: order.id } }));
    } catch (err) {
      toast.error("Could not load order timeline", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setDetailBusy(false);
    }
  };

  const paidLike = ["paid", "fulfilled", "partially_refunded"].includes(order.status);

  return (
    <div className="border border-border bg-secondary/30 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-semibold text-navy">
            {order.reference}{" "}
            <span className="ml-1 inline-flex items-center gap-1">
              <StatusPill status={order.status} />
              <StatusPill status={fulfillment.status} />
            </span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {order.customer.name} · {order.customer.email} · {order.customer.phone}
          </p>
          <p className="text-xs text-muted-foreground">
            Ship to: {order.customer.address}, {order.customer.city}
            {order.customer.emirate ? `, ${order.customer.emirate}` : ""}, {order.customer.country}
          </p>
          {order.customer.notes ? (
            <p className="mt-1 text-xs text-muted-foreground">
              Customer note: {order.customer.notes}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/admin/packing-slips/$orderId"
            params={{ orderId: order.id }}
            className="border border-border px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:border-primary"
          >
            Packing slip
          </Link>
          <button
            type="button"
            className="border border-border px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:border-primary"
            onClick={() => void loadDetail()}
            disabled={detailBusy}
          >
            {detail ? "Hide timeline" : detailBusy ? "Loading…" : "Timeline"}
          </button>
        </div>
      </div>

      <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
        <p>
          <span className="text-muted-foreground">Shipped:</span> {fulfillment.totalShipped} /{" "}
          {fulfillment.totalOrdered}
        </p>
        <p>
          <span className="text-muted-foreground">Pending dispatch:</span>{" "}
          {fulfillment.totalPending}
        </p>
        <p>
          <span className="text-muted-foreground">Remaining:</span> {fulfillment.totalRemaining}
        </p>
        <p>
          <span className="text-muted-foreground">Shipments:</span> {shipments.length}
        </p>
      </div>

      {detail && (
        <div className="mt-4 border border-border bg-background p-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Order timeline
          </p>
          <ol className="mt-2 space-y-2">
            {detail.events.map((event) => (
              <li key={event.id} className="border-l-2 border-primary/40 pl-2 text-xs">
                <p className="font-medium text-navy">{event.title}</p>
                {event.description ? (
                  <p className="text-muted-foreground">{event.description}</p>
                ) : null}
                <p className="text-[0.65rem] text-muted-foreground">
                  {new Date(event.createdAt).toLocaleString("en-AE")} · {event.actor}
                </p>
              </li>
            ))}
          </ol>
          {detail.events.length === 0 && (
            <p className="mt-2 text-xs text-muted-foreground">No timeline events yet.</p>
          )}
          {detail.returns.length > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">
              Returns: {detail.returns.length} · Refunds: {detail.refunds.length}
            </p>
          )}
        </div>
      )}

      <form className="mt-4 space-y-3" onSubmit={(e) => void submitShipment(e)}>
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Item</th>
                <th className={thClass}>Ordered</th>
                <th className={thClass}>Shipped</th>
                <th className={thClass}>Pending</th>
                <th className={thClass}>Remaining</th>
                <th className={thClass}>Ship now</th>
              </tr>
            </thead>
            <tbody>
              {fulfillment.lines.map((line) => (
                <tr key={line.lineKey}>
                  <td className={tdClass}>
                    {line.name}
                    {Object.keys(line.options).length > 0 && (
                      <span className="block text-xs text-muted-foreground">
                        {Object.entries(line.options)
                          .map(([key, value]) => `${key}: ${value}`)
                          .join(" · ")}
                      </span>
                    )}
                  </td>
                  <td className={tdClass}>{line.ordered}</td>
                  <td className={tdClass}>{line.shipped}</td>
                  <td className={tdClass}>{line.pending}</td>
                  <td className={tdClass}>{line.remaining}</td>
                  <td className={tdClass}>
                    {line.remaining > 0 ? (
                      <input
                        aria-label={`Quantity to ship for ${line.name}`}
                        type="number"
                        min={0}
                        max={line.remaining}
                        className={`${inputClass} w-24`}
                        value={quantities[line.lineIndex] ?? "0"}
                        onChange={(e) =>
                          setQuantities((prev) => ({
                            ...prev,
                            [line.lineIndex]: e.target.value,
                          }))
                        }
                      />
                    ) : (
                      <span className="text-xs text-muted-foreground">Allocated</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {fulfillment.totalRemaining === 0 && (
          <p className="text-xs text-muted-foreground">
            All items are already allocated to pending shipments. Mark those shipments shipped or
            cancel them to continue.
          </p>
        )}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Carrier *</span>
            <input
              className={inputClass}
              value={carrier}
              onChange={(e) => setCarrier(e.target.value)}
              placeholder="e.g. Aramex, DHL, Emirates Post"
              maxLength={120}
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Service</span>
            <input
              className={inputClass}
              value={service}
              onChange={(e) => setService(e.target.value)}
              placeholder="e.g. Express, Same day"
              maxLength={120}
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Tracking number</span>
            <input
              className={inputClass}
              value={trackingNumber}
              onChange={(e) => setTrackingNumber(e.target.value)}
              maxLength={200}
            />
          </label>
          <label className="space-y-1 text-xs">
            <span className="font-medium text-muted-foreground">Tracking URL</span>
            <input
              className={inputClass}
              value={trackingUrl}
              onChange={(e) => setTrackingUrl(e.target.value)}
              placeholder="https://"
              maxLength={500}
            />
          </label>
        </div>
        <label className="block space-y-1 text-xs">
          <span className="font-medium text-muted-foreground">Internal notes</span>
          <input
            className={inputClass}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={500}
          />
        </label>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={shipNow}
              onChange={(e) => setShipNow(e.target.checked)}
            />
            Mark as shipped immediately (sends tracking email)
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={busy || fulfillment.totalRemaining === 0}
              className="btn-brand"
            >
              {shipNow ? "Create & ship" : "Create pending shipment"}
            </button>
            {paidLike && !showCancel && (
              <button
                type="button"
                className="border border-border px-3 py-2 text-xs font-semibold uppercase tracking-wider hover:border-destructive hover:text-destructive"
                onClick={() => setShowCancel(true)}
                disabled={busy}
              >
                Cancel order & refund
              </button>
            )}
          </div>
        </div>
      </form>

      {showCancel && (
        <form
          className="mt-3 space-y-2 border border-destructive/40 bg-destructive/5 p-3"
          onSubmit={(e) => void submitCancel(e)}
        >
          <p className="text-xs text-destructive">
            Cancelling a paid order refunds the remaining refundable balance through Stripe, cancels
            open shipments and restocks items. This cannot be undone.
          </p>
          <label className="block space-y-1 text-xs">
            <span className="font-medium">Cancellation reason *</span>
            <input
              className={inputClass}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              minLength={3}
              maxLength={300}
              required
              placeholder="e.g. Customer requested cancellation"
            />
          </label>
          <label className="inline-flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={restock}
              onChange={(e) => setRestock(e.target.checked)}
            />
            Return unshipped / unreturned quantities to inventory
          </label>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="border border-destructive bg-destructive px-3 py-2 text-xs font-semibold uppercase tracking-wider text-white hover:opacity-90"
            >
              Confirm cancellation
            </button>
            <button
              type="button"
              onClick={() => setShowCancel(false)}
              className="btn-ghost"
              disabled={busy}
            >
              Keep order
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function ShipmentRow({
  shipment,
  onChanged,
}: {
  shipment: Shipment;
  onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [showCancel, setShowCancel] = useState(false);
  const [reason, setReason] = useState("");

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      setShowCancel(false);
      setReason("");
      await onChanged();
    } catch (err) {
      toast.error("Action failed", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr>
      <td className={tdClass}>
        <span className="font-semibold">{shipment.reference}</span>
        {shipment.notes ? (
          <span className="block text-xs text-muted-foreground">{shipment.notes}</span>
        ) : null}
        {shipment.cancelReason ? (
          <span className="block text-xs text-destructive">Cancelled: {shipment.cancelReason}</span>
        ) : null}
      </td>
      <td className={tdClass}>
        <Link
          to="/admin/packing-slips/$orderId"
          params={{ orderId: shipment.orderId }}
          className="font-medium text-primary hover:underline"
        >
          {shipment.orderReference ?? shipment.orderId.slice(0, 8)}
        </Link>
      </td>
      <td className={tdClass}>
        <ul className="space-y-0.5 text-xs">
          {shipment.items.map((item) => (
            <li key={item.id}>
              {item.quantity} × {item.name}
            </li>
          ))}
        </ul>
      </td>
      <td className={tdClass}>
        {shipment.carrier}
        {shipment.service ? ` · ${shipment.service}` : ""}
        {shipment.trackingNumber ? (
          <span className="block text-xs text-muted-foreground">
            {shipment.trackingNumber}
            {shipment.trackingUrl ? (
              <>
                {" · "}
                <a
                  href={shipment.trackingUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-primary hover:underline"
                >
                  Track
                </a>
              </>
            ) : null}
          </span>
        ) : null}
      </td>
      <td className={tdClass}>
        <StatusPill status={shipment.status} />
      </td>
      <td className={tdClass}>
        <span className="block text-xs text-muted-foreground">
          Created {new Date(shipment.createdAt).toLocaleString("en-AE")}
        </span>
        {shipment.shippedAt && (
          <span className="block text-xs text-muted-foreground">
            Shipped {new Date(shipment.shippedAt).toLocaleString("en-AE")}
          </span>
        )}
        {shipment.deliveredAt && (
          <span className="block text-xs text-muted-foreground">
            Delivered {new Date(shipment.deliveredAt).toLocaleString("en-AE")}
          </span>
        )}
      </td>
      <td className={tdClass}>
        <div className="flex flex-col gap-1.5">
          {shipment.status === "pending" && (
            <button
              type="button"
              disabled={busy}
              className="border border-primary px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:bg-primary/10"
              onClick={() =>
                void run(
                  () => markAdminShipmentShipped({ data: { shipmentId: shipment.id } }),
                  `Shipment ${shipment.reference} marked shipped`,
                )
              }
            >
              Mark shipped
            </button>
          )}
          {shipment.status === "shipped" && (
            <button
              type="button"
              disabled={busy}
              className="border border-primary px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:bg-primary/10"
              onClick={() =>
                void run(
                  () => markAdminShipmentDelivered({ data: { shipmentId: shipment.id } }),
                  `Shipment ${shipment.reference} marked delivered`,
                )
              }
            >
              Mark delivered
            </button>
          )}
          {(shipment.status === "pending" || shipment.status === "shipped") && !showCancel && (
            <button
              type="button"
              disabled={busy}
              className="border border-border px-2 py-1 text-xs font-semibold uppercase tracking-wider hover:border-destructive hover:text-destructive"
              onClick={() => setShowCancel(true)}
            >
              Cancel shipment
            </button>
          )}
          {showCancel && (
            <form
              className="space-y-1"
              onSubmit={(e) => {
                e.preventDefault();
                void run(
                  () =>
                    cancelAdminShipment({
                      data: { shipmentId: shipment.id, reason },
                    }),
                  `Shipment ${shipment.reference} cancelled`,
                );
              }}
            >
              <input
                className={inputClass}
                placeholder="Reason"
                minLength={3}
                maxLength={300}
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <div className="flex gap-1">
                <button
                  type="submit"
                  disabled={busy}
                  className="border border-destructive px-2 py-1 text-xs font-semibold uppercase tracking-wider text-destructive"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  className="px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => setShowCancel(false)}
                >
                  Back
                </button>
              </div>
            </form>
          )}
        </div>
      </td>
    </tr>
  );
}
