import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, Lock, ShieldCheck, TicketPercent } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, SiteLayout } from "@/components/site/SiteLayout";
import { useCart } from "@/lib/cart";
import { getCurrentUser } from "@/lib/auth";
import { getAccount } from "@/lib/account";
import { getCheckoutStatus, startCheckout } from "@/lib/commerce";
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

type ConfirmState = "checking" | "paid" | "pending" | "failed" | "expired" | "cancelled" | "not_found";

function Checkout() {
  const { items, subtotal, clear, ready, count } = useCart();
  const search = Route.useSearch();
  const [form, setForm] = useState(emptyForm);
  const [promoCode, setPromoCode] = useState("");
  const [redeemPoints, setRedeemPoints] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [loyaltyPoints, setLoyaltyPoints] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [demoOrder, setDemoOrder] = useState<{
    reference: string;
    total: number;
    discount: number;
    promotions: string[];
  } | null>(null);
  const [confirmedRef, setConfirmedRef] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState>("checking");

  // Prefill delivery details and loyalty balance for signed-in customers.
  useEffect(() => {
    let active = true;
    getCurrentUser()
      .then((user) => {
        if (!active || !user) return;
        setSignedIn(true);
        setForm((current) => ({
          ...current,
          name: current.name || user.name,
          email: current.email || user.email,
          phone: current.phone || user.phone,
        }));
        return getAccount().then((overview) => {
          if (active) setLoyaltyPoints(overview.loyaltyPoints);
        });
      })
      .catch(() => {
        // Guest checkout remains available if the session lookup fails.
      });
    return () => {
      active = false;
    };
  }, []);

  const stripeSuccess = search.status === "success" && Boolean(search.session_id);
  const paid = demoOrder !== null || (stripeSuccess && confirmState === "paid");

  // Only empty the cart once the order is actually settled.
  useEffect(() => {
    if (paid) clear();
  }, [paid, clear]);

  // Back from the payment provider: ask the server for the stored order status.
  // The server reconciles with Stripe if the webhook has not arrived yet.
  useEffect(() => {
    if (!stripeSuccess || !search.session_id) return;
    const sessionId = search.session_id;
    let active = true;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const check = async () => {
      attempts += 1;
      try {
        const result = await getCheckoutStatus({ data: { sessionId } });
        if (!active) return;
        if (!result) {
          setConfirmState("not_found");
          return;
        }
        setConfirmedRef(result.reference);
        if (result.paid) {
          setConfirmState("paid");
          return;
        }
        if (result.status === "failed" || result.status === "expired" || result.status === "cancelled") {
          setConfirmState(result.status);
          return;
        }
        if (attempts >= 10) {
          setConfirmState("pending");
          return;
        }
      } catch {
        if (!active) return;
        if (attempts >= 10) {
          setConfirmState("pending");
          return;
        }
      }
      timer = setTimeout(check, 2000);
    };

    timer = setTimeout(check, 300);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [stripeSuccess, search.session_id]);

  const confirmation = (title: string, message: string, reference: string | null) => (
    <SiteLayout>
      <section className="container-site flex flex-col items-center py-24 text-center">
        <CheckCircle2 size={52} className="text-primary" />
        <p className="eyebrow mt-6">Order confirmed</p>
        <h1 className="mt-3 text-5xl font-semibold text-navy md:text-6xl">{title}</h1>
        <p className="mt-4 max-w-lg text-muted-foreground">{message}</p>
        {reference && (
          <p className="mt-4 border border-border px-4 py-2 text-xs uppercase tracking-[0.12em] text-muted-foreground">
            Reference: {reference}
          </p>
        )}
        {demoOrder && demoOrder.discount > 0 && (
          <p className="mt-3 text-sm text-primary">
            Savings applied: {formatPrice(demoOrder.discount)}
            {demoOrder.promotions.length > 0 ? ` (${demoOrder.promotions.join(", ")})` : ""}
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

  if (paid) {
    return confirmation(
      "Thank you.",
      "Your payment was received and your order is being prepared. Our team will contact you to confirm fitment, delivery and any trade requirements.",
      confirmedRef ?? demoOrder?.reference ?? null,
    );
  }

  if (stripeSuccess) {
    if (
      confirmState === "failed" ||
      confirmState === "expired" ||
      confirmState === "cancelled" ||
      confirmState === "not_found"
    ) {
      return (
        <SiteLayout>
          <section className="container-site flex flex-col items-center py-24 text-center">
            <p className="eyebrow">Payment not completed</p>
            <h1 className="mt-3 text-5xl font-semibold text-navy md:text-6xl">
              We could not confirm that payment.
            </h1>
            <p className="mt-4 max-w-lg text-muted-foreground">
              You have not been charged for this attempt. Your cart is still saved, so you can try
              again or contact our team if you need help.
            </p>
            {confirmedRef && (
              <p className="mt-4 border border-border px-4 py-2 text-xs uppercase tracking-[0.12em] text-muted-foreground">
                Reference: {confirmedRef}
              </p>
            )}
            <div className="mt-8 flex flex-wrap justify-center gap-4">
              <Link to="/cart" className="btn-brand">
                Back to cart <ArrowRight size={14} />
              </Link>
              <Link to="/contact" className="btn-ghost">
                Contact our team
              </Link>
            </div>
          </section>
        </SiteLayout>
      );
    }

    return (
      <SiteLayout>
        <section className="container-site flex flex-col items-center py-24 text-center">
          <p className="eyebrow">Payment processing</p>
          <h1 className="mt-3 text-5xl font-semibold text-navy md:text-6xl">
            {confirmState === "pending" ? "Still confirming your payment." : "Confirming your payment…"}
          </h1>
          <p className="mt-4 max-w-lg text-muted-foreground">
            {confirmState === "pending"
              ? "Your payment is being confirmed with our provider. We will email you as soon as it clears — no need to pay again."
              : "Please wait a moment while we confirm your payment with our provider."}
          </p>
          {confirmedRef && (
            <p className="mt-4 border border-border px-4 py-2 text-xs uppercase tracking-[0.12em] text-muted-foreground">
              Reference: {confirmedRef}
            </p>
          )}
          <div className="mt-8 flex flex-wrap justify-center gap-4">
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
      const result = await startCheckout({
        data: {
          items: items.map((item) => ({
            productId: item.id,
            options: item.options,
            quantity: item.qty,
          })),
          customer: form,
          ...(promoCode.trim() ? { promoCode: promoCode.trim() } : {}),
          ...(signedIn && redeemPoints ? { redeemPoints: true } : {}),
        },
      });

      if (result.mode === "stripe") {
        window.location.assign(result.url);
        return;
      }

      setDemoOrder({
        reference: result.reference,
        total: result.total / 100,
        discount: result.discount / 100,
        promotions: result.promotions,
      });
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
            <p className="eyebrow flex items-center gap-2">
              <TicketPercent size={15} className="text-primary" /> Offers & rewards
            </p>
            <label className="mt-3 block">
              <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                Promo code (optional)
              </span>
              <input
                className={field}
                maxLength={40}
                placeholder="Enter discount code"
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value)}
              />
            </label>
            {signedIn && loyaltyPoints > 0 && (
              <label className="mt-3 flex items-start gap-2 text-sm text-muted-foreground">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={redeemPoints}
                  onChange={(e) => setRedeemPoints(e.target.checked)}
                />
                <span>
                  Redeem my loyalty points ({loyaltyPoints.toLocaleString("en-AE")} points ≈{" "}
                  {formatPrice(loyaltyPoints / 100)})
                </span>
              </label>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              Automatic offers and eligible discounts are applied when you place the order.
            </p>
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
