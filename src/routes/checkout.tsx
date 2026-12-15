import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, Lock, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, SiteLayout } from "@/components/site/SiteLayout";
import { useCart } from "@/lib/cart";
import { confirmOrder, placeOrder } from "@/lib/commerce";
import { createCheckoutSession } from "@/lib/payments";
import { formatPrice } from "@/lib/shop-data";
import { pageBanners } from "@/lib/site-data";

type CheckoutSearch = { status?: string | undefined; session_id?: string | undefined };

export const Route = createFileRoute("/checkout")({
  validateSearch: (search: Record<string, unknown>): CheckoutSearch => ({
    status: typeof search["status"] === "string" ? search["status"] : undefined,
    session_id: typeof search["session_id"] === "string" ? search["session_id"] : undefined,
  }),
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Secure Checkout | Al Doha General Trading" },
      {
        name: "description",
        content:
          "Complete your 4x4 accessories order with secure online payment and delivery across the UAE.",
      },
      { property: "og:title", content: "Secure Checkout | Al Doha General Trading" },
      { property: "og:description", content: "Secure payment and UAE delivery." },
    ],
  }),
  component: Checkout,
});

const field =
  "w-full border border-input bg-background px-4 py-3 text-sm outline-none focus:border-primary";

const emptyForm = {
  name: "",
  email: "",
  phone: "",
  address: "",
  city: "Dubai",
  country: "United Arab Emirates",
  notes: "",
};

function Checkout() {
  const { items, subtotal, clear, ready, count } = useCart();
  const search = Route.useSearch();
  const [form, setForm] = useState(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [demoOrder, setDemoOrder] = useState<{ reference: string; total: number } | null>(null);
  const [confirmedRef, setConfirmedRef] = useState<string | null>(null);

  const stripeSuccess = search.status === "success";
  const orderComplete = stripeSuccess || demoOrder !== null;

  useEffect(() => {
    if (orderComplete) clear();
  }, [orderComplete, clear]);

  // Back from the payment provider: mark the stored order as paid and show its reference.
  useEffect(() => {
    if (!stripeSuccess || !search.session_id) return;
    let active = true;
    confirmOrder({ data: { paymentRef: search.session_id } })
      .then((result) => {
        if (active && result) setConfirmedRef(result.reference);
      })
      .catch(() => {
        // The order is already saved; this only affects the reference we display.
      });
    return () => {
      active = false;
    };
  }, [stripeSuccess, search.session_id]);

  if (orderComplete) {
    const reference = confirmedRef ?? demoOrder?.reference ?? search.session_id ?? "";
    return (
      <SiteLayout>
        <section className="container-site flex flex-col items-center py-24 text-center">
          <CheckCircle2 size={52} className="text-primary" />
          <p className="eyebrow mt-6">Order confirmed</p>
          <h1 className="mt-3 text-5xl font-semibold text-navy md:text-6xl">Thank you.</h1>
          <p className="mt-4 max-w-lg text-muted-foreground">
            Your payment was received and your order is being prepared. Our team will contact you to
            confirm fitment, delivery and any trade requirements.
          </p>
          {reference && (
            <p className="mt-4 border border-border px-4 py-2 text-xs uppercase tracking-[0.12em] text-muted-foreground">
              Reference: {reference}
            </p>
          )}
          <div className="mt-8 flex flex-wrap justify-center gap-4">
            <Link to="/products" className="btn-brand">
              Continue shopping <ArrowRight size={14} />
            </Link>
            <Link to="/contact" className="btn-ghost">
              Contact our team
            </Link>
          </div>
        </section>
      </SiteLayout>
    );
  }

  if (!ready) {
    return (
      <SiteLayout>
        <section className="container-site min-h-[50vh] py-24">
          <p className="text-sm uppercase tracking-[0.12em] text-muted-foreground">
            Preparing checkout…
          </p>
        </section>
      </SiteLayout>
    );
  }

  if (items.length === 0) {
    return (
      <SiteLayout>
        <PageHeader
          eyebrow="Checkout / 07"
          title="Nothing to check out."
          image={pageBanners.checkout}
          imageAlt="Order being loaded for delivery in Dubai"
        >
          Add products to your cart to continue to secure payment.
        </PageHeader>
        <section className="container-site py-20">
          <Link to="/products" className="btn-brand">
            Browse products <ArrowRight size={14} />
          </Link>
        </section>
      </SiteLayout>
    );
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (items.length === 0) return;
    setSubmitting(true);
    try {
      const result = await createCheckoutSession({
        data: {
          origin: window.location.origin,
          currency: "aed",
          items: items.map((item) => ({
            name: item.name,
            description:
              Object.entries(item.options)
                .map(([name, value]) => `${name}: ${value}`)
                .join(" · ") || undefined,
            unitAmount: Math.round(item.unitPrice * 100),
            quantity: item.qty,
          })),
          customer: form,
        },
      });

      // Save the order before sending the customer to the payment provider, so a
      // record exists even if they close the payment page without paying.
      const order = await placeOrder({
        data: {
          currency: "aed",
          paymentMode: result.mode,
          paymentRef: result.mode === "stripe" ? result.sessionId : null,
          items: items.map((item) => ({
            productId: item.id,
            name: item.name,
            options: item.options,
            unitAmount: Math.round(item.unitPrice * 100),
            quantity: item.qty,
          })),
          customer: form,
        },
      });

      if (result.mode === "stripe") {
        window.location.href = result.url;
        return;
      }

      setDemoOrder({ reference: order.reference, total: order.subtotal / 100 });
    } catch (error) {
      toast.error("Payment could not be started", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SiteLayout>
      <PageHeader
        eyebrow="Checkout / 07"
        title="Secure checkout."
        image={pageBanners.checkout}
        imageAlt="Order being loaded for delivery in Dubai"
      >
        Enter your delivery details, then complete payment on our secure payment page.
      </PageHeader>

      <section className="container-site grid gap-12 py-16 lg:grid-cols-[1.5fr_1fr]">
        <form onSubmit={submit} className="space-y-4 border border-border p-6 sm:p-8">
          <p className="eyebrow">Delivery details</p>
          <h2 className="text-3xl font-semibold text-navy">Where should we deliver?</h2>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                Full name
              </span>
              <input
                required
                className={field}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                Email
              </span>
              <input
                required
                type="email"
                className={field}
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                Phone / WhatsApp
              </span>
              <input
                required
                className={field}
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                City
              </span>
              <input
                required
                className={field}
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
              />
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
              Delivery address
            </span>
            <input
              required
              className={field}
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                Country
              </span>
              <input
                required
                className={field}
                value={form.country}
                onChange={(e) => setForm({ ...form, country: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                Vehicle / fitment notes (optional)
              </span>
              <input
                className={field}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
              />
            </label>
          </div>

          <div className="border-t border-border pt-6">
            <p className="eyebrow">Payment</p>
            <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
              <Lock size={15} className="text-primary" /> You'll be redirected to our secure payment
              provider to enter your card details.
            </p>
            <div className="mt-3 flex items-center gap-2 text-xs uppercase tracking-[0.12em] text-muted-foreground">
              <ShieldCheck size={15} className="text-primary" /> Encrypted card processing · No card
              details stored on this site
            </div>
          </div>

          <button type="submit" disabled={submitting} className="btn-brand w-full justify-center">
            {submitting ? "Processing…" : `Pay ${formatPrice(subtotal)} securely`}
          </button>
          <p className="text-xs text-muted-foreground">
            By placing this order you agree to be contacted for fitment confirmation and delivery
            scheduling.
          </p>
        </form>

        <aside className="h-max border border-border bg-secondary p-6 lg:sticky lg:top-24">
          <p className="eyebrow">Order summary</p>
          <h2 className="mt-3 text-3xl font-semibold text-navy">
            {count} item{count === 1 ? "" : "s"}
          </h2>
          <ul className="mt-5 divide-y divide-border">
            {items.map((item) => (
              <li key={item.key} className="flex gap-3 py-3">
                <img
                  src={item.image}
                  alt={item.name}
                  className="h-16 w-16 flex-none object-cover"
                />
                <div className="flex-1 text-sm">
                  <p className="font-semibold text-navy">{item.name}</p>
                  {Object.keys(item.options).length > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {Object.values(item.options).join(" · ")}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {item.qty} × {formatPrice(item.unitPrice)}
                  </p>
                </div>
                <p className="text-sm font-semibold">{formatPrice(item.unitPrice * item.qty)}</p>
              </li>
            ))}
          </ul>
          <dl className="mt-5 space-y-3 border-t border-border pt-4 text-sm">
            <div className="flex items-center justify-between">
              <dt className="text-muted-foreground">Subtotal</dt>
              <dd className="font-semibold">{formatPrice(subtotal)}</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-muted-foreground">Delivery</dt>
              <dd className="font-semibold">Confirmed after order</dd>
            </div>
            <div className="flex items-center justify-between border-t border-border pt-3 text-base">
              <dt className="font-semibold uppercase tracking-[0.1em]">Total</dt>
              <dd className="font-display text-2xl font-semibold text-navy">
                {formatPrice(subtotal)}
              </dd>
            </div>
          </dl>
          <Link to="/cart" className="btn-ghost mt-5">
            Back to cart
          </Link>
        </aside>
      </section>
    </SiteLayout>
  );
}
