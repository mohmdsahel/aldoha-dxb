import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, CheckCircle2, Lock, ShieldCheck, TicketPercent } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, SiteLayout } from "@/components/site/SiteLayout";
import { useCart } from "@/lib/cart";
import { getCurrentUser } from "@/lib/auth";
import { getAccount } from "@/lib/account";
import {
  getCheckoutQuote,
  getCheckoutStatus,
  getPaymentAvailability,
  startCheckout,
  startShopifyCheckout,
} from "@/lib/commerce";
import { formatPrice } from "@/lib/catalog-meta";
import {
  formatMoneyMinor,
  normalizeCountry,
  normalizeEmirate,
  UAE_EMIRATES,
  type CheckoutPricingQuote,
} from "@/lib/pricing";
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
  emirate: "Dubai",
  notes: "",
};

type ConfirmState =
  "checking" | "paid" | "pending" | "failed" | "expired" | "cancelled" | "not_found";
type PaymentMode = "checking" | "shopify" | "stripe" | "none";

function Checkout() {
  const { items, subtotal, clear, ready, count } = useCart();
  const search = Route.useSearch();
  const [form, setForm] = useState(emptyForm);
  const [promoCode, setPromoCode] = useState("");
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("checking");
  const [submitting, setSubmitting] = useState(false);
  const [confirmedRef, setConfirmedRef] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState>("checking");
  const [quote, setQuote] = useState<CheckoutPricingQuote | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [promoError, setPromoError] = useState("");
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [selectedRateId, setSelectedRateId] = useState<string | null>(null);

  // Prefill delivery details for signed-in customers.
  useEffect(() => {
    let active = true;
    getCurrentUser()
      .then((user) => {
        if (!active || !user) return;
        setForm((current) => ({
          ...current,
          name: current.name || user.name,
          email: current.email || user.email,
          phone: current.phone || user.phone,
        }));
        return getAccount()
          .then((overview) => {
            if (!active) return;
            const saved =
              overview.addresses.find((address) => address.isDefault) ?? overview.addresses[0];
            if (!saved) return;
            setForm((current) => ({
              ...current,
              name: current.name || saved.name,
              phone: current.phone || saved.phone,
              address: current.address || saved.address,
              city: current.address ? current.city : saved.city || current.city,
              country: current.address ? current.country : saved.country || current.country,
              emirate: normalizeEmirate(saved.city) ?? current.emirate,
            }));
          })
          .catch(() => undefined);
      })
      .catch(() => {
        // Guest checkout remains available if the session lookup fails.
      });
    getPaymentAvailability()
      .then((availability) => {
        if (!active) return;
        setPaymentMode(
          availability.shopifyReady ? "shopify" : availability.stripeReady ? "stripe" : "none",
        );
      })
      .catch(() => {
        // The server still validates payment availability on submit.
      });
    return () => {
      active = false;
    };
  }, []);

  const itemsKey = items.map((item) => `${item.key}:${item.qty}`).join("|");

  useEffect(() => {
    if (!ready || items.length === 0 || paymentMode !== "stripe") {
      setQuote(null);
      setQuoteError("");
      setPromoError("");
      setQuoteLoading(false);
      return;
    }
    let active = true;
    setQuoteLoading(true);
    const timer = setTimeout(() => {
      const checkoutItems = items.map((item) => ({
        productId: item.id,
        options: item.options,
        quantity: item.qty,
      }));
      getCheckoutQuote({
        data: {
          items: checkoutItems,
          location: {
            country: form.country.trim() || "United Arab Emirates",
            ...(form.emirate ? { emirate: form.emirate } : {}),
            ...(form.city.trim() ? { city: form.city.trim() } : {}),
          },
          ...(promoCode.trim() ? { promoCode: promoCode.trim() } : {}),
          ...(selectedRateId ? { shippingRateId: selectedRateId } : {}),
        },
      })
        .then((result) => {
          if (!active) return;
          setQuote(result.quote);
          setQuoteError(result.error ?? "");
          setPromoError(result.promoError ?? "");
        })
        .catch((error: unknown) => {
          if (!active) return;
          setQuote(null);
          setQuoteError(
            error instanceof Error ? error.message : "Could not calculate delivery and totals.",
          );
        })
        .finally(() => {
          if (active) setQuoteLoading(false);
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // itemsKey tracks cart line/quantity changes without refetching on identity-only changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, itemsKey, paymentMode, form.country, form.emirate, form.city, promoCode, selectedRateId]);

  const stripeSuccess = search.status === "success" && Boolean(search.session_id);
  const paid = stripeSuccess && confirmState === "paid";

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
        if (
          result.status === "failed" ||
          result.status === "expired" ||
          result.status === "cancelled"
        ) {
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
      confirmedRef,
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
            {confirmState === "pending"
              ? "Still confirming your payment."
              : "Confirming your payment…"}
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

  if (paymentMode === "checking") {
    return (
      <SiteLayout>
        <section className="container-site min-h-[50vh] py-24">
          <p className="text-sm uppercase tracking-[0.12em] text-muted-foreground">
            Checking checkout options…
          </p>
        </section>
      </SiteLayout>
    );
  }

  const isShopify = paymentMode === "shopify";
  const isUae = normalizeCountry(form.country) === "AE";
  const activeRateId = selectedRateId ?? quote?.selectedShippingRateId ?? null;
  const stripeQuoteReady = quote !== null && !quoteLoading && !quoteError;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (items.length === 0) return;
    if (!isShopify && !stripeQuoteReady) {
      toast.error("Check your delivery details", {
        description: quoteError || "Delivery and totals are still being calculated.",
      });
      return;
    }
    setSubmitting(true);
    try {
      const checkoutItems = items.map((item) => ({
        productId: item.id,
        options: item.options,
        quantity: item.qty,
      }));

      if (isShopify) {
        const result = await startShopifyCheckout({
          data: {
            items: checkoutItems,
            ...(form.email.trim() ? { email: form.email.trim() } : {}),
            ...(form.notes.trim() ? { note: form.notes.trim() } : {}),
          },
        });
        window.location.assign(result.url);
        return;
      }

      const result = await startCheckout({
        data: {
          items: checkoutItems,
          customer: form,
          ...(promoCode.trim() ? { promoCode: promoCode.trim() } : {}),
          ...(activeRateId ? { shippingRateId: activeRateId } : {}),
        },
      });

      window.location.assign(result.url);
    } catch (error) {
      toast.error("Checkout could not be started", {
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
        {isShopify
          ? "Review your order, then enter your delivery details and payment on Shopify's secure checkout."
          : "Enter your delivery details, then complete payment on our secure payment page."}
      </PageHeader>

      <section className="container-site grid gap-12 py-16 lg:grid-cols-[1.5fr_1fr]">
        <form onSubmit={submit} className="space-y-4 border border-border p-6 sm:p-8">
          <p className="eyebrow">{isShopify ? "Contact" : "Delivery details"}</p>
          <h2 className="text-3xl font-semibold text-navy">
            {isShopify ? "Continue to secure checkout." : "Where should we deliver?"}
          </h2>

          {isShopify ? (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Delivery address, shipping options and payment are completed on Shopify's secure
                checkout. Your order confirmation and tracking will come from Shopify.
              </p>
              <label className="block">
                <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                  Email (optional — to prefill Shopify checkout)
                </span>
                <input
                  type="email"
                  className={field}
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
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
          ) : (
            <>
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
                    onChange={(e) => {
                      setForm({ ...form, country: e.target.value });
                      setSelectedRateId(null);
                    }}
                  />
                </label>
                {isUae && (
                  <label className="block">
                    <span className="mb-1 block text-xs uppercase tracking-[0.12em] text-muted-foreground">
                      Emirate
                    </span>
                    <select
                      required
                      className={field}
                      value={form.emirate}
                      onChange={(e) => {
                        setForm({ ...form, emirate: e.target.value });
                        setSelectedRateId(null);
                      }}
                    >
                      <option value="" disabled>
                        Select emirate
                      </option>
                      {UAE_EMIRATES.map((emirate) => (
                        <option key={emirate} value={emirate}>
                          {emirate}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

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

              {quote && quote.shippingOptions.length > 0 && (
                <div className="border-t border-border pt-6">
                  <p className="eyebrow">Delivery method</p>
                  <div className="mt-3 space-y-2">
                    {quote.shippingOptions.map((option) => {
                      const selected = activeRateId === option.rateId;
                      return (
                        <label
                          key={option.rateId}
                          className={`flex cursor-pointer items-start gap-3 border p-4 text-sm transition-colors ${
                            selected ? "border-primary bg-primary/5" : "border-border"
                          }`}
                        >
                          <input
                            type="radio"
                            name="shippingRate"
                            className="mt-1"
                            checked={selected}
                            onChange={() => setSelectedRateId(option.rateId)}
                          />
                          <span className="flex-1">
                            <span className="flex items-start justify-between gap-3">
                              <span className="font-semibold text-navy">{option.name}</span>
                              <span className="font-semibold text-navy">
                                {option.isFree ? "Free" : formatMoneyMinor(option.amount)}
                              </span>
                            </span>
                            {(option.description || option.estimate) && (
                              <span className="mt-1 block text-xs text-muted-foreground">
                                {[option.description, option.estimate].filter(Boolean).join(" · ")}
                              </span>
                            )}
                            {!option.isFree &&
                              option.freeThresholdMinor !== null &&
                              option.freeThresholdMinor > 0 && (
                                <span className="mt-1 block text-xs text-muted-foreground">
                                  Free for merchandise orders of{" "}
                                  {formatMoneyMinor(option.freeThresholdMinor)} or more.
                                </span>
                              )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  {quoteLoading && (
                    <p className="mt-2 text-xs text-muted-foreground">Updating delivery options…</p>
                  )}
                </div>
              )}

              {quoteError && (
                <div
                  role="alert"
                  className="border border-destructive/40 bg-destructive/5 p-4 text-sm"
                >
                  <p className="font-semibold text-navy">Delivery unavailable</p>
                  <p className="mt-1 text-muted-foreground">{quoteError}</p>
                </div>
              )}

              <div className="border-t border-border pt-6">
                <p className="eyebrow flex items-center gap-2">
                  <TicketPercent size={15} className="text-primary" /> Offers & discounts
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
                {promoError && (
                  <p className="mt-2 text-xs font-medium text-destructive">{promoError}</p>
                )}
                <p className="mt-2 text-xs text-muted-foreground">
                  Automatic offers and eligible discounts are applied when you place the order.
                </p>
              </div>
            </>
          )}

          <div className="border-t border-border pt-6">
            <p className="eyebrow">Payment</p>
            {paymentMode === "none" ? (
              <div
                role="alert"
                className="mt-3 border border-destructive/40 bg-destructive/5 p-4 text-sm"
              >
                <p className="font-semibold text-navy">Online checkout isn't configured yet</p>
                <p className="mt-2 text-muted-foreground">
                  Configure Shopify (<span className="font-mono text-xs">SHOPIFY_STORE_DOMAIN</span>
                  , <span className="font-mono text-xs">SHOPIFY_STOREFRONT_API_TOKEN</span>) or
                  Stripe keys on the server, or contact us to place your order.
                </p>
              </div>
            ) : paymentMode === "shopify" ? (
              <>
                <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
                  <Lock size={15} className="text-primary" /> You'll be redirected to Shopify's
                  secure checkout to enter your delivery details and payment.
                </p>
                <div className="mt-3 flex items-center gap-2 text-xs uppercase tracking-[0.12em] text-muted-foreground">
                  <ShieldCheck size={15} className="text-primary" /> Secure checkout by Shopify ·
                  Discount codes applied on Shopify checkout
                </div>
              </>
            ) : paymentMode === "stripe" ? (
              <>
                <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
                  <Lock size={15} className="text-primary" /> You'll be redirected to our secure
                  payment provider to enter your card details.
                </p>
                <div className="mt-3 flex items-center gap-2 text-xs uppercase tracking-[0.12em] text-muted-foreground">
                  <ShieldCheck size={15} className="text-primary" /> Encrypted card processing · No
                  card details stored on this site
                </div>
              </>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">Checking payment options…</p>
            )}
          </div>

          <button
            type="submit"
            disabled={
              submitting ||
              (paymentMode !== "stripe" && paymentMode !== "shopify") ||
              (!isShopify && !stripeQuoteReady)
            }
            className="btn-brand w-full justify-center disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting
              ? "Processing…"
              : paymentMode === "none"
                ? "Checkout unavailable"
                : isShopify
                  ? "Continue to Shopify checkout"
                  : quoteLoading
                    ? "Updating total…"
                    : !quote
                      ? "Delivery unavailable"
                      : `Pay ${formatMoneyMinor(quote.total)} securely`}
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
              <dd className="font-semibold">
                {quote && !isShopify ? formatMoneyMinor(quote.subtotal) : formatPrice(subtotal)}
              </dd>
            </div>
            {quote && quote.discount > 0 && (
              <div className="flex items-center justify-between">
                <dt className="text-muted-foreground">Discount</dt>
                <dd className="font-semibold text-primary">
                  −{formatMoneyMinor(quote.discount)}
                </dd>
              </div>
            )}
            <div className="flex items-center justify-between gap-4">
              <dt className="text-muted-foreground">Delivery</dt>
              <dd className="text-right font-semibold">
                {isShopify
                  ? "Calculated at checkout"
                  : quote
                    ? quote.shipping === 0
                      ? `${quote.shippingName ?? "Delivery"} · Free`
                      : `${quote.shippingName ?? "Delivery"} · ${formatMoneyMinor(quote.shipping)}`
                    : quoteLoading
                      ? "Calculating…"
                      : "Unavailable"}
              </dd>
            </div>
            {quote && !isShopify && quote.taxRateBp > 0 && (
              <div className="flex items-center justify-between">
                <dt className="text-muted-foreground">
                  {quote.taxInclusive
                    ? `VAT (${quote.taxRateBp / 100}% included)`
                    : `VAT (${quote.taxRateBp / 100}%)`}
                </dt>
                <dd className="font-semibold">{formatMoneyMinor(quote.taxAmount)}</dd>
              </div>
            )}
            <div className="flex items-center justify-between border-t border-border pt-3 text-base">
              <dt className="font-semibold uppercase tracking-[0.1em]">Total</dt>
              <dd className="font-display text-2xl font-semibold text-navy">
                {quote && !isShopify ? formatMoneyMinor(quote.total) : formatPrice(subtotal)}
              </dd>
            </div>
          </dl>
          {quote?.shippingEstimate && !isShopify && (
            <p className="mt-3 text-xs text-muted-foreground">
              Estimated delivery: {quote.shippingEstimate}
              {quote.taxInclusive ? " · Prices include UAE VAT." : ""}
            </p>
          )}
          {isShopify && (
            <p className="mt-3 text-xs text-muted-foreground">
              Final pricing, delivery, taxes and any discounts are confirmed on Shopify checkout.
            </p>
          )}
          <Link to="/cart" className="btn-ghost mt-5">
            Back to cart
          </Link>
        </aside>
      </section>
    </SiteLayout>
  );
}
