import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Minus, Plus, ShoppingCart, Trash2 } from "lucide-react";
import { PageHeader, SiteLayout } from "@/components/site/SiteLayout";
import { useCart } from "@/lib/cart";
import { formatPrice } from "@/lib/catalog-meta";
import { pageBanners } from "@/lib/site-data";

export const Route = createFileRoute("/cart")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Your Cart | Al Doha General Trading" },
      {
        name: "description",
        content:
          "Review your selected 4x4 accessories and automotive products, adjust quantities and proceed to secure checkout.",
      },
      { property: "og:title", content: "Your Cart | Al Doha General Trading" },
      { property: "og:description", content: "Review your order and check out securely." },
    ],
  }),
  component: Cart,
});

function Cart() {
  const { items, subtotal, count, setQty, removeItem, clear, ready } = useCart();

  if (!ready) {
    return (
      <SiteLayout>
        <section className="container-site min-h-[50vh] py-24">
          <p className="text-sm uppercase tracking-[0.12em] text-muted-foreground">
            Loading your cart…
          </p>
        </section>
      </SiteLayout>
    );
  }

  if (items.length === 0) {
    return (
      <SiteLayout>
        <PageHeader
          eyebrow="Cart / 06"
          title="Your cart is empty."
          image={pageBanners.cart}
          imageAlt="Car accessories and boxed parts prepared for packing"
        >
          Browse the range and add the accessories you need — your cart is saved on this device.
        </PageHeader>
        <section className="container-site flex flex-col items-start gap-6 py-20">
          <ShoppingCart size={40} className="text-muted-foreground" />
          <Link to="/products" className="btn-brand">
            Browse products <ArrowRight size={14} />
          </Link>
        </section>
      </SiteLayout>
    );
  }

  return (
    <SiteLayout>
      <PageHeader
        eyebrow="Cart / 06"
        title="Your cart."
        image={pageBanners.cart}
        imageAlt="Car accessories and boxed parts prepared for packing"
      >
        {count} item{count === 1 ? "" : "s"} ready for checkout. Adjust quantities or continue
        shopping.
      </PageHeader>

      <section className="container-site grid gap-12 py-16 lg:grid-cols-[1.6fr_1fr]">
        <div className="border border-border">
          <ul className="divide-y divide-border">
            {items.map((item) => (
              <li key={item.key} className="flex gap-4 p-4 sm:gap-6 sm:p-5">
                <img
                  src={item.image}
                  alt={item.name}
                  className="h-24 w-24 flex-none object-cover sm:h-28 sm:w-28"
                />
                <div className="flex flex-1 flex-col">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h3 className="text-xl font-semibold text-navy">{item.name}</h3>
                      {Object.keys(item.options).length > 0 && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {Object.entries(item.options)
                            .map(([name, value]) => `${name}: ${value}`)
                            .join(" · ")}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove ${item.name}`}
                      onClick={() => removeItem(item.key)}
                      className="text-muted-foreground transition-colors hover:text-primary"
                    >
                      <Trash2 size={18} />
                    </button>
                  </div>

                  <div className="mt-auto flex flex-wrap items-end justify-between gap-4 pt-4">
                    <div className="flex items-center border border-border">
                      <button
                        type="button"
                        aria-label="Decrease quantity"
                        onClick={() => setQty(item.key, item.qty - 1)}
                        className="flex h-9 w-9 items-center justify-center transition-colors hover:bg-secondary"
                      >
                        <Minus size={14} />
                      </button>
                      <span className="w-9 text-center text-sm font-semibold">{item.qty}</span>
                      <button
                        type="button"
                        aria-label="Increase quantity"
                        onClick={() => setQty(item.key, item.qty + 1)}
                        className="flex h-9 w-9 items-center justify-center transition-colors hover:bg-secondary"
                      >
                        <Plus size={14} />
                      </button>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-muted-foreground">
                        {formatPrice(item.unitPrice)} each
                      </p>
                      <p className="font-display text-2xl font-semibold text-navy">
                        {formatPrice(item.unitPrice * item.qty)}
                      </p>
                    </div>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border p-4 sm:p-5">
            <Link to="/products" className="btn-ghost">
              Continue shopping
            </Link>
            <button
              type="button"
              onClick={clear}
              className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground transition-colors hover:text-primary"
            >
              Clear cart
            </button>
          </div>
        </div>

        <aside className="h-max border border-border bg-secondary p-6 lg:sticky lg:top-24">
          <p className="eyebrow">Order summary</p>
          <h2 className="mt-3 text-3xl font-semibold text-navy">Ready to checkout</h2>
          <dl className="mt-6 space-y-3 text-sm">
            <div className="flex items-center justify-between">
              <dt className="text-muted-foreground">Subtotal</dt>
              <dd className="font-semibold">{formatPrice(subtotal)}</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-muted-foreground">Delivery</dt>
              <dd className="font-semibold">Calculated at checkout</dd>
            </div>
            <div className="flex items-center justify-between border-t border-border pt-3 text-base">
              <dt className="font-semibold uppercase tracking-[0.1em]">Estimated total</dt>
              <dd className="font-display text-2xl font-semibold text-navy">
                {formatPrice(subtotal)}
              </dd>
            </div>
          </dl>
          <Link to="/checkout" className="btn-brand mt-6 w-full justify-center">
            Proceed to checkout <ArrowRight size={14} />
          </Link>
          <p className="mt-3 text-xs text-muted-foreground">
            Prices are shown in AED. VAT and delivery are confirmed at checkout.
          </p>
        </aside>
      </section>
    </SiteLayout>
  );
}
