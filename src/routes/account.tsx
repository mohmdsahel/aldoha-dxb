import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  CreditCard,
  LogOut,
  MapPin,
  Package,
  Plus,
  RotateCcw,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import { toast } from "sonner";
import { SiteLayout } from "@/components/site/SiteLayout";
import {
  createAddress,
  getAccount,
  removeAddress,
  removePaymentMethod,
  saveProfile,
  startPaymentMethodSetup,
  submitReturnRequest,
  updatePassword,
} from "@/lib/account";
import { logoutAccount, resendVerificationEmail } from "@/lib/auth";
import type { AccountOverview } from "@/lib/account.server";
import { formatPrice } from "@/lib/catalog-meta";

const TABS = [
  { id: "profile", label: "Profile", icon: UserIcon },
  { id: "orders", label: "Orders", icon: Package },
  { id: "returns", label: "Returns", icon: RotateCcw },
  { id: "payment-methods", label: "Payment methods", icon: CreditCard },
  { id: "addresses", label: "Addresses", icon: MapPin },
] as const;

type TabId = (typeof TABS)[number]["id"];

export const Route = createFileRoute("/account")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { tab?: string | undefined; setup?: string | undefined } => ({
    tab: typeof search["tab"] === "string" ? search["tab"] : undefined,
    setup: typeof search["setup"] === "string" ? search["setup"] : undefined,
  }),
  head: () => ({
    meta: [{ title: "Your Account | Al Doha General Trading" }],
  }),
  component: Account,
});

const field =
  "w-full border border-input bg-background px-3 py-2 text-sm outline-none focus:border-primary";

const lineOptionsKey = (options?: Record<string, string>) => JSON.stringify(options ?? {});
const orderLineKey = (line: { productId: string; options?: Record<string, string> }) =>
  `${line.productId}:${lineOptionsKey(line.options)}`;

const statusClass = (status: string) => {
  if (["paid", "fulfilled"].includes(status)) return "bg-primary/15 text-navy";
  if (["failed", "expired", "cancelled", "rejected"].includes(status)) {
    return "bg-destructive/10 text-destructive";
  }
  if (["refunded", "partially_refunded", "disputed"].includes(status)) {
    return "bg-navy/10 text-navy";
  }
  return "bg-secondary text-muted-foreground";
};

function Account() {
  const search = Route.useSearch();
  const initialTab = TABS.find((tab) => tab.id === search.tab)?.id ?? "profile";
  const [tab, setTab] = useState<TabId>(initialTab);
  const [data, setData] = useState<AccountOverview | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "login" | "error">("loading");
  const [error, setError] = useState("");
  const [profile, setProfile] = useState({ name: "", phone: "" });
  const [passwords, setPasswords] = useState({ currentPassword: "", newPassword: "" });
  const [addressForm, setAddressForm] = useState({
    label: "Home",
    name: "",
    phone: "",
    address: "",
    city: "Dubai",
    country: "United Arab Emirates",
    isDefault: true,
  });
  const [returnOrderId, setReturnOrderId] = useState<string | null>(null);
  const [returnQtys, setReturnQtys] = useState<Record<string, number>>({});
  const [returnReason, setReturnReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const overview = await getAccount();
      setData(overview);
      setProfile({ name: overview.user.name, phone: overview.user.phone });
      setState("ready");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not load your account.";
      if (message.toLowerCase().includes("sign in")) {
        setState("login");
      } else {
        setError(message);
        setState("error");
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (search.setup === "success") {
      toast.message("Payment method setup", {
        description: "Your card will appear below once confirmed with our provider.",
      });
      const timer = setTimeout(() => void load(), 1500);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [search.setup, load]);

  if (state === "loading") {
    return (
      <SiteLayout>
        <section className="container-site py-20 text-sm text-muted-foreground">
          Loading your account…
        </section>
      </SiteLayout>
    );
  }

  if (state === "login") {
    return (
      <SiteLayout>
        <section className="container-site flex flex-col items-start gap-5 py-20">
          <p className="eyebrow">Account</p>
          <h1 className="text-5xl font-semibold text-navy">Sign in to view your account.</h1>
          <p className="max-w-lg text-muted-foreground">
            View order history, request returns, track refunds and manage saved payment methods.
          </p>
          <div className="flex gap-3">
            <Link to="/login" className="btn-brand">
              Sign in
            </Link>
            <Link to="/register" className="btn-ghost">
              Create account
            </Link>
          </div>
        </section>
      </SiteLayout>
    );
  }

  if (state === "error" || !data) {
    return (
      <SiteLayout>
        <section className="container-site py-20">
          <h1 className="text-3xl font-semibold text-navy">We could not load your account.</h1>
          <p className="mt-3 text-sm text-destructive">{error || "Please try again."}</p>
          <button type="button" onClick={() => void load()} className="btn-brand mt-6">
            Try again
          </button>
        </section>
      </SiteLayout>
    );
  }

  const save = async (fn: () => Promise<unknown>, success: string) => {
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

  const submitProfile = async (event: FormEvent) => {
    event.preventDefault();
    await save(() => saveProfile({ data: profile }), "Profile updated");
  };

  const submitPassword = async (event: FormEvent) => {
    event.preventDefault();
    await save(async () => {
      await updatePassword({ data: passwords });
      setPasswords({ currentPassword: "", newPassword: "" });
    }, "Password changed");
  };

  const submitAddress = async (event: FormEvent) => {
    event.preventDefault();
    await save(async () => {
      await createAddress({ data: addressForm });
      setAddressForm({
        label: "Home",
        name: "",
        phone: "",
        address: "",
        city: "Dubai",
        country: "United Arab Emirates",
        isDefault: false,
      });
    }, "Address saved");
  };

  const submitReturn = async (event: FormEvent) => {
    event.preventDefault();
    if (!returnOrderId) return;
    const activeOrder = data?.orders.find((order) => order.id === returnOrderId) ?? null;
    const items = (activeOrder?.lines ?? [])
      .map((line) => ({
        productId: line.productId,
        options: line.options,
        quantity: returnQtys[orderLineKey(line)] ?? 0,
      }))
      .filter((item) => item.quantity > 0);
    if (items.length === 0) {
      toast.error("Select at least one item quantity to return.");
      return;
    }
    await save(async () => {
      await submitReturnRequest({ data: { orderId: returnOrderId, items, reason: returnReason } });
      setReturnOrderId(null);
      setReturnQtys({});
      setReturnReason("");
      setTab("returns");
    }, "Return request submitted");
  };

  const setupPaymentMethod = async () => {
    try {
      const result = await startPaymentMethodSetup();
      window.location.assign(result.url);
    } catch (err) {
      toast.error("Saved payment methods unavailable", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    }
  };

  const signOut = async () => {
    await logoutAccount();
    window.location.assign("/");
  };

  const activeOrder = returnOrderId
    ? (data.orders.find((order) => order.id === returnOrderId) ?? null)
    : null;

  return (
    <SiteLayout>
      <section className="bg-navy py-14 text-navy-foreground">
        <div className="container-site flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="eyebrow">Account</p>
            <h1 className="mt-2 text-4xl font-semibold md:text-5xl">Hello, {data.user.name}.</h1>
            <p className="mt-2 text-sm opacity-75">{data.user.email}</p>
          </div>
          <div className="flex gap-3">
            {data.user.role !== "customer" && (
              <Link
                to="/admin"
                className="inline-flex items-center border border-navy-foreground/30 px-4 py-2 text-xs font-semibold uppercase tracking-[0.12em] hover:border-primary"
              >
                Admin panel
              </Link>
            )}
            <button
              type="button"
              onClick={() => void signOut()}
              className="inline-flex items-center gap-2 border border-navy-foreground/30 px-4 py-2 text-xs font-semibold uppercase tracking-[0.12em] hover:border-primary"
            >
              <LogOut size={14} /> Sign out
            </button>
          </div>
        </div>
      </section>

      {!data.user.emailVerified && (
        <div className="border-b border-amber-500/40 bg-amber-50">
          <div className="container-site flex flex-wrap items-center justify-between gap-3 py-3 text-sm text-amber-900">
            <span>
              Please verify <strong>{data.user.email}</strong> so order confirmations, shipping
              updates and refund notices reach your inbox.
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void save(() => resendVerificationEmail(), "Verification email sent")}
              className="border border-amber-700/40 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.12em] hover:bg-amber-100 disabled:opacity-50"
            >
              Resend verification email
            </button>
          </div>
        </div>
      )}

      <section className="container-site grid gap-8 py-12 lg:grid-cols-[220px_1fr]">
        <nav className="flex flex-wrap gap-2 lg:flex-col" aria-label="Account sections">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              aria-current={tab === item.id ? "page" : undefined}
              className={`flex items-center gap-2 border px-4 py-2.5 text-left text-sm font-medium transition-colors ${
                tab === item.id
                  ? "border-primary bg-primary/10 text-navy"
                  : "border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              <item.icon size={15} /> {item.label}
            </button>
          ))}
        </nav>

        <div className="min-w-0 space-y-8">
          {tab === "profile" && (
            <div className="grid gap-8 md:grid-cols-2">
              <form onSubmit={submitProfile} className="border border-border p-6">
                <h2 className="text-2xl font-semibold text-navy">Profile details</h2>
                <div className="mt-4 space-y-4">
                  <label className="block">
                    <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                      Name
                    </span>
                    <input
                      required
                      minLength={2}
                      className={field}
                      value={profile.name}
                      onChange={(e) => setProfile({ ...profile, name: e.target.value })}
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                      Phone
                    </span>
                    <input
                      className={field}
                      value={profile.phone}
                      onChange={(e) => setProfile({ ...profile, phone: e.target.value })}
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                      Email
                    </span>
                    <input disabled className={field} value={data.user.email} />
                  </label>
                </div>
                <button type="submit" disabled={busy} className="btn-brand mt-5">
                  Save changes
                </button>
              </form>

              <form onSubmit={submitPassword} className="border border-border p-6">
                <h2 className="text-2xl font-semibold text-navy">Change password</h2>
                <div className="mt-4 space-y-4">
                  <label className="block">
                    <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                      Current password
                    </span>
                    <input
                      required
                      type="password"
                      autoComplete="current-password"
                      className={field}
                      value={passwords.currentPassword}
                      onChange={(e) =>
                        setPasswords({ ...passwords, currentPassword: e.target.value })
                      }
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                      New password (8+ characters, letters and numbers)
                    </span>
                    <input
                      required
                      type="password"
                      minLength={8}
                      autoComplete="new-password"
                      className={field}
                      value={passwords.newPassword}
                      onChange={(e) => setPasswords({ ...passwords, newPassword: e.target.value })}
                    />
                  </label>
                </div>
                <button type="submit" disabled={busy} className="btn-brand mt-5">
                  Update password
                </button>
              </form>
            </div>
          )}

          {tab === "orders" && (
            <div className="space-y-4">
              <h2 className="text-3xl font-semibold text-navy">Order history</h2>
              {data.orders.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  No orders yet.{" "}
                  <Link to="/products" className="text-primary hover:underline">
                    Browse the range
                  </Link>
                  .
                </p>
              )}
              {data.orders.map((order) => {
                const returnable = ["paid", "fulfilled", "partially_refunded"].includes(
                  order.status,
                );
                return (
                  <article key={order.id} className="border border-border p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold text-navy">{order.reference}</p>
                        <p className="text-xs text-muted-foreground">
                          {new Date(order.createdAt).toLocaleString("en-AE")} ·{" "}
                          {order.lines.reduce((sum, line) => sum + line.quantity, 0)} items
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-1 text-[0.65rem] font-semibold uppercase tracking-[0.12em] ${statusClass(order.status)}`}
                        >
                          {order.status.replace(/_/g, " ")}
                        </span>
                        {order.fulfillmentStatus !== "unfulfilled" && (
                          <span
                            className={`px-2 py-1 text-[0.65rem] font-semibold uppercase tracking-[0.12em] ${statusClass(order.fulfillmentStatus === "fulfilled" ? "fulfilled" : "pending")}`}
                          >
                            {order.fulfillmentStatus.replace(/_/g, " ")}
                          </span>
                        )}
                      </div>
                      <span className="font-display text-xl font-semibold text-navy">
                        {formatPrice(order.total / 100)}
                      </span>
                    </div>
                    <ul className="mt-4 space-y-1 border-t border-border pt-3 text-sm">
                      {order.lines.map((line) => (
                        <li key={orderLineKey(line)} className="flex justify-between gap-4">
                          <span>
                            {line.quantity} × {line.name}
                            {Object.keys(line.options).length > 0 && (
                              <span className="text-xs text-muted-foreground">
                                {" "}
                                ({Object.values(line.options).join(", ")})
                              </span>
                            )}
                          </span>
                          <span>{formatPrice((line.unitAmount * line.quantity) / 100)}</span>
                        </li>
                      ))}
                    </ul>
                    {order.discount > 0 && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        Discount applied: −{formatPrice(order.discount / 100)}
                      </p>
                    )}
                    {order.shippingAmount > 0 && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        Delivery{order.shippingName ? ` (${order.shippingName})` : ""}:{" "}
                        {formatPrice(order.shippingAmount / 100)}
                      </p>
                    )}
                    {order.taxAmount > 0 && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        VAT ({Number((order.taxRateBp / 100).toFixed(2))}%{" "}
                        {order.taxInclusive ? "included" : "added"}):{" "}
                        {formatPrice(order.taxAmount / 100)}
                      </p>
                    )}
                    {order.shipments.length > 0 && (
                      <div className="mt-3 border-t border-border pt-3">
                        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                          Shipments
                        </p>
                        <ul className="mt-1 space-y-1.5 text-sm">
                          {order.shipments.map((shipment) => (
                            <li
                              key={shipment.id}
                              className="flex flex-wrap items-start justify-between gap-2"
                            >
                              <span>
                                <span className="font-medium">{shipment.reference}</span> ·{" "}
                                {shipment.carrier}
                                {shipment.service ? ` (${shipment.service})` : ""} ·{" "}
                                <span className="uppercase">{shipment.status}</span>
                                {shipment.trackingNumber && (
                                  <span className="block text-xs text-muted-foreground">
                                    Tracking: {shipment.trackingNumber}
                                  </span>
                                )}
                                {shipment.items.length > 0 && (
                                  <span className="block text-xs text-muted-foreground">
                                    {shipment.items
                                      .map((item) => `${item.quantity} × ${item.name}`)
                                      .join(", ")}
                                  </span>
                                )}
                              </span>
                              {shipment.trackingUrl &&
                                /^https?:\/\//i.test(shipment.trackingUrl) && (
                                  <a
                                    href={shipment.trackingUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-xs font-semibold text-primary hover:underline"
                                  >
                                    Track shipment
                                  </a>
                                )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {order.events.length > 0 && (
                      <details className="mt-3 border-t border-border pt-3">
                        <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                          Order timeline ({order.events.length})
                        </summary>
                        <ol className="mt-2 space-y-2">
                          {order.events.map((event) => (
                            <li
                              key={event.id}
                              className="border-l-2 border-primary/40 pl-2 text-xs"
                            >
                              <p className="font-medium text-navy">{event.title}</p>
                              {event.description && (
                                <p className="text-muted-foreground">{event.description}</p>
                              )}
                              <p className="text-[0.65rem] text-muted-foreground">
                                {new Date(event.createdAt).toLocaleString("en-AE")}
                              </p>
                            </li>
                          ))}
                        </ol>
                      </details>
                    )}
                    {data.documents.some((doc) => doc.orderId === order.id) && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {data.documents
                          .filter((doc) => doc.orderId === order.id)
                          .map((doc) => (
                            <Link
                              key={doc.id}
                              to="/documents/$documentId"
                              params={{ documentId: doc.id }}
                              className="btn-ghost !py-1.5 text-xs"
                            >
                              {doc.kind === "credit-note" ? "Credit note" : "Tax invoice"}{" "}
                              {doc.number}
                            </Link>
                          ))}
                      </div>
                    )}
                    {returnable && (
                      <button
                        type="button"
                        onClick={() => {
                          setReturnOrderId(order.id);
                          setReturnQtys({});
                          setReturnReason("");
                          setTab("returns");
                        }}
                        className="btn-ghost mt-4"
                      >
                        <RotateCcw size={13} /> Request a return
                      </button>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {tab === "returns" && (
            <div className="space-y-6">
              <h2 className="text-3xl font-semibold text-navy">Returns & refunds</h2>
              {activeOrder && (
                <form onSubmit={submitReturn} className="border border-primary/40 bg-secondary p-5">
                  <h3 className="text-xl font-semibold text-navy">
                    Return items from {activeOrder.reference}
                  </h3>
                  <div className="mt-4 space-y-2">
                    {activeOrder.lines.map((line) => {
                      const key = orderLineKey(line);
                      return (
                        <label
                          key={key}
                          className="flex items-center justify-between gap-4 text-sm"
                        >
                          <span>
                            {line.name}
                            {Object.keys(line.options ?? {}).length > 0 && (
                              <span className="text-xs text-muted-foreground">
                                {" "}
                                ({Object.values(line.options).join(", ")})
                              </span>
                            )}{" "}
                            <span className="text-xs text-muted-foreground">
                              (ordered {line.quantity})
                            </span>
                          </span>
                          <input
                            type="number"
                            min={0}
                            max={line.quantity}
                            className="w-24 border border-input bg-background px-2 py-1 text-sm"
                            value={returnQtys[key] ?? 0}
                            onChange={(e) =>
                              setReturnQtys({
                                ...returnQtys,
                                [key]: Math.max(
                                  0,
                                  Math.min(line.quantity, Number(e.target.value) || 0),
                                ),
                              })
                            }
                          />
                        </label>
                      );
                    })}
                  </div>
                  <label className="mt-4 block">
                    <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                      Reason for return
                    </span>
                    <input
                      required
                      minLength={3}
                      className={field}
                      value={returnReason}
                      onChange={(e) => setReturnReason(e.target.value)}
                    />
                  </label>
                  <div className="mt-4 flex gap-3">
                    <button type="submit" disabled={busy} className="btn-brand">
                      Submit request
                    </button>
                    <button
                      type="button"
                      onClick={() => setReturnOrderId(null)}
                      className="btn-ghost"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
              {data.returns.length === 0 && (
                <p className="text-sm text-muted-foreground">No return requests yet.</p>
              )}
              {data.returns.map((item) => (
                <article key={item.id} className="border border-border p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-navy">
                        {item.reference}{" "}
                        <span className="text-xs text-muted-foreground">
                          for order {item.orderReference}
                        </span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {new Date(item.createdAt).toLocaleString("en-AE")}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-1 text-[0.65rem] font-semibold uppercase tracking-[0.12em] ${statusClass(item.status)}`}
                    >
                      {item.status}
                    </span>
                  </div>
                  <p className="mt-3 text-sm text-muted-foreground">Reason: {item.reason}</p>
                  <ul className="mt-2 text-sm">
                    {item.items.map((line, index) => (
                      <li key={`${orderLineKey(line)}-${index}`}>
                        {line.quantity} × {line.name}
                        {Object.keys(line.options ?? {}).length > 0 && (
                          <span className="text-xs text-muted-foreground">
                            {" "}
                            ({Object.values(line.options ?? {}).join(", ")})
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                  {item.adminNote && (
                    <p className="mt-2 text-sm">Note from our team: {item.adminNote}</p>
                  )}
                  {data.refunds
                    .filter((refund) => refund.returnId === item.id)
                    .map((refund) => (
                      <p key={refund.id} className="mt-2 text-sm font-semibold text-navy">
                        Refund: {formatPrice(refund.amount / 100)} ({refund.status})
                      </p>
                    ))}
                </article>
              ))}
            </div>
          )}

          {tab === "payment-methods" && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-3xl font-semibold text-navy">Saved payment methods</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Cards are tokenised and stored securely by Stripe — no card numbers touch our
                    servers.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void setupPaymentMethod()}
                  className="btn-brand"
                >
                  <Plus size={14} /> Add card
                </button>
              </div>
              {data.paymentMethods.length === 0 ? (
                <p className="text-sm text-muted-foreground">No saved cards yet.</p>
              ) : (
                <ul className="space-y-3">
                  {data.paymentMethods.map((method) => (
                    <li
                      key={method.id}
                      className="flex items-center justify-between gap-4 border border-border p-4"
                    >
                      <div className="flex items-center gap-3">
                        <CreditCard size={18} className="text-primary" />
                        <div>
                          <p className="text-sm font-semibold capitalize text-navy">
                            {method.brand} •••• {method.last4}
                            {method.isDefault && (
                              <span className="ml-2 bg-primary/15 px-1.5 py-0.5 text-[0.6rem] uppercase tracking-wider">
                                Default
                              </span>
                            )}
                          </p>
                          {method.expMonth && method.expYear && (
                            <p className="text-xs text-muted-foreground">
                              Expires {String(method.expMonth).padStart(2, "0")}/{method.expYear}
                            </p>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label="Remove saved card"
                        disabled={busy}
                        onClick={() =>
                          void save(
                            () => removePaymentMethod({ data: { id: method.id } }),
                            "Payment method removed",
                          )
                        }
                        className="text-muted-foreground hover:text-primary"
                      >
                        <Trash2 size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {tab === "addresses" && (
            <div className="grid gap-8 md:grid-cols-2">
              <div className="space-y-3">
                <h2 className="text-2xl font-semibold text-navy">Saved addresses</h2>
                {data.addresses.length === 0 && (
                  <p className="text-sm text-muted-foreground">No addresses saved yet.</p>
                )}
                {data.addresses.map((address) => (
                  <div key={address.id} className="flex justify-between border border-border p-4">
                    <div className="text-sm">
                      <p className="font-semibold text-navy">
                        {address.label}{" "}
                        {address.isDefault && (
                          <span className="ml-1 bg-primary/15 px-1.5 py-0.5 text-[0.6rem] uppercase tracking-wider">
                            Default
                          </span>
                        )}
                      </p>
                      <p>
                        {address.name} · {address.phone}
                      </p>
                      <p className="text-muted-foreground">
                        {address.address}, {address.city}, {address.country}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Delete address"
                      onClick={() =>
                        void save(
                          () => removeAddress({ data: { id: address.id } }),
                          "Address removed",
                        )
                      }
                      className="text-muted-foreground hover:text-primary"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
              </div>
              <form onSubmit={submitAddress} className="border border-border p-6">
                <h2 className="text-2xl font-semibold text-navy">Add an address</h2>
                <div className="mt-4 space-y-3">
                  {(
                    [
                      ["label", "Label"],
                      ["name", "Recipient name"],
                      ["phone", "Phone"],
                      ["address", "Street address"],
                      ["city", "City"],
                      ["country", "Country"],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="block">
                      <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                        {label}
                      </span>
                      <input
                        required={key !== "phone"}
                        className={field}
                        value={addressForm[key]}
                        onChange={(e) => setAddressForm({ ...addressForm, [key]: e.target.value })}
                      />
                    </label>
                  ))}
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={addressForm.isDefault}
                      onChange={(e) =>
                        setAddressForm({ ...addressForm, isDefault: e.target.checked })
                      }
                    />
                    Set as default delivery address
                  </label>
                </div>
                <button type="submit" disabled={busy} className="btn-brand mt-5">
                  Save address
                </button>
              </form>
            </div>
          )}
        </div>
      </section>
    </SiteLayout>
  );
}
