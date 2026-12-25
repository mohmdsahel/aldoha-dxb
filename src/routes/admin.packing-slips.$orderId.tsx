import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { getAdminPackingSlip } from "@/lib/admin";
import type { AdminPackingSlip } from "@/lib/admin.server";
import { AdminError, StatusPill, tdClass, thClass } from "@/components/admin/AdminUi";

export const Route = createFileRoute("/admin/packing-slips/$orderId")({
  component: PackingSlipPage,
});

function PackingSlipPage() {
  const { orderId } = Route.useParams();
  const [slip, setSlip] = useState<AdminPackingSlip | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setSlip(await getAdminPackingSlip({ data: { orderId } }));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load packing slip.");
    }
  }, [orderId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <div className="space-y-4">
        <AdminError message={error} />
        <Link to="/admin/shipments" className="btn-ghost">
          Back to fulfillment
        </Link>
      </div>
    );
  }

  if (!slip) {
    return <p className="text-sm text-muted-foreground">Loading packing slip…</p>;
  }

  const { order, fulfillment, shipments, seller } = slip;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link to="/admin/shipments" className="btn-ghost">
          Back to fulfillment
        </Link>
        <button type="button" className="btn-brand" onClick={() => window.print()}>
          Print packing slip
        </button>
      </div>

      <article className="border border-border bg-white p-8 text-sm text-black print:border-0 print:p-0">
        <header className="flex flex-wrap items-start justify-between gap-6 border-b-2 border-black pb-4">
          <div>
            <p className="text-xl font-semibold uppercase tracking-wide">{seller.sellerName}</p>
            <p className="mt-1 whitespace-pre-line text-xs">{seller.sellerAddress}</p>
            {seller.sellerTrn ? <p className="text-xs">TRN: {seller.sellerTrn}</p> : null}
            <p className="text-xs">
              {[seller.sellerEmail, seller.sellerPhone].filter(Boolean).join(" · ")}
            </p>
          </div>
          <div className="text-right">
            <p className="text-2xl font-semibold uppercase tracking-[0.2em]">Packing slip</p>
            <p className="mt-1 font-mono text-sm">{order.reference}</p>
            <p className="text-xs">
              Order date: {new Date(order.createdAt).toLocaleString("en-AE")}
            </p>
            <p className="text-xs">
              Generated: {new Date(slip.generatedAt).toLocaleString("en-AE")}
            </p>
            <p className="mt-1 inline-flex gap-1">
              <StatusPill status={order.status} />
              <StatusPill status={fulfillment.status} />
            </p>
          </div>
        </header>

        <section className="mt-5 grid gap-5 sm:grid-cols-2">
          <div>
            <p className="text-[0.65rem] font-semibold uppercase tracking-[0.15em] text-neutral-500">
              Ship to
            </p>
            <p className="mt-1 font-semibold">{order.customer.name}</p>
            <p>{order.customer.phone}</p>
            <p className="text-xs">{order.customer.email}</p>
            <p className="mt-1 whitespace-pre-line">
              {order.customer.address}
              {"\n"}
              {order.customer.city}
              {order.customer.emirate ? `, ${order.customer.emirate}` : ""}
              {"\n"}
              {order.customer.country}
            </p>
          </div>
          <div>
            <p className="text-[0.65rem] font-semibold uppercase tracking-[0.15em] text-neutral-500">
              Fulfillment details
            </p>
            <dl className="mt-1 space-y-0.5 text-xs">
              <div className="flex justify-between gap-4">
                <dt>Items ordered</dt>
                <dd>{fulfillment.totalOrdered}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Items shipped</dt>
                <dd>{fulfillment.totalShipped}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Remaining to ship</dt>
                <dd>{fulfillment.totalRemaining}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Delivery method</dt>
                <dd>{order.shippingName ?? "Standard"}</dd>
              </div>
            </dl>
            {order.customer.notes ? (
              <p className="mt-2 text-xs">
                <span className="font-semibold">Customer note:</span> {order.customer.notes}
              </p>
            ) : null}
          </div>
        </section>

        <section className="mt-6">
          <p className="text-[0.65rem] font-semibold uppercase tracking-[0.15em] text-neutral-500">
            Items to pack
          </p>
          <table className="mt-2 w-full border-collapse text-left text-xs">
            <thead>
              <tr>
                <th className={`${thClass} text-neutral-500`}>Item</th>
                <th className={`${thClass} text-neutral-500`}>SKU</th>
                <th className={`${thClass} text-neutral-500`}>Ordered</th>
                <th className={`${thClass} text-neutral-500`}>Shipped</th>
                <th className={`${thClass} text-neutral-500`}>Remaining</th>
              </tr>
            </thead>
            <tbody>
              {fulfillment.lines.map((line) => (
                <tr key={line.lineKey}>
                  <td className={tdClass}>
                    {line.name}
                    {Object.keys(line.options).length > 0 ? (
                      <span className="block text-neutral-500">
                        {Object.entries(line.options)
                          .map(([key, value]) => `${key}: ${value}`)
                          .join(" · ")}
                      </span>
                    ) : null}
                  </td>
                  <td className={`${tdClass} font-mono`}>{line.sku}</td>
                  <td className={tdClass}>{line.ordered}</td>
                  <td className={tdClass}>{line.shipped}</td>
                  <td className={`${tdClass} font-semibold`}>{line.remaining}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="mt-6">
          <p className="text-[0.65rem] font-semibold uppercase tracking-[0.15em] text-neutral-500">
            Shipments
          </p>
          {shipments.length === 0 ? (
            <p className="mt-1 text-xs">No shipments created yet.</p>
          ) : (
            <div className="mt-2 space-y-3">
              {shipments.map((shipment) => (
                <div key={shipment.id} className="border border-neutral-300 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold">
                      {shipment.reference}{" "}
                      <span className="ml-1 font-normal uppercase">{shipment.status}</span>
                    </p>
                    <p className="text-xs">
                      {shipment.carrier}
                      {shipment.service ? ` · ${shipment.service}` : ""}
                      {shipment.trackingNumber ? ` · Tracking ${shipment.trackingNumber}` : ""}
                    </p>
                  </div>
                  <ul className="mt-1 text-xs">
                    {shipment.items.map((item) => (
                      <li key={item.id}>
                        {item.quantity} × {item.name}
                        {Object.keys(item.options).length > 0
                          ? ` (${Object.entries(item.options)
                              .map(([key, value]) => `${key}: ${value}`)
                              .join(", ")})`
                          : ""}
                      </li>
                    ))}
                  </ul>
                  {shipment.notes ? (
                    <p className="mt-1 text-xs text-neutral-600">Notes: {shipment.notes}</p>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>

        <footer className="mt-8 grid gap-8 border-t border-black pt-4 text-xs sm:grid-cols-2">
          <p>Packed by: ____________________________</p>
          <p>Checked by: ____________________________</p>
        </footer>
      </article>
    </div>
  );
}
