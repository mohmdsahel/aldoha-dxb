import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowRight, Heart, ShoppingCart, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { FavouriteButton } from "@/components/site/FavouriteButton";
import { PageHeader, SiteLayout } from "@/components/site/SiteLayout";
import { SpotlightCard } from "@/components/react-bits/SpotlightCard";
import { useCart } from "@/lib/cart";
import { getPublicProductsByIds } from "@/lib/catalog";
import { formatPrice, type Product } from "@/lib/catalog-meta";
import { useFavourites } from "@/lib/favourites";
import { pageBanners } from "@/lib/site-data";

export const Route = createFileRoute("/favourites")({
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "Your Favourites | Saved 4x4 Accessories | Al Doha" },
      {
        name: "description",
        content:
          "Your saved 4x4 accessories, automotive lighting and interior products — ready to review and add to your cart.",
      },
      { property: "og:title", content: "Your Favourites | Al Doha General Trading" },
      { property: "og:description", content: "Review the accessories you saved for later." },
    ],
  }),
  component: Favourites,
});

function Favourites() {
  const { ids, clear, ready } = useFavourites();
  const { addItem } = useCart();
  const [saved, setSaved] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!ready) return;
    if (ids.length === 0) {
      setSaved([]);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    getPublicProductsByIds({ data: { ids: ids.slice(0, 100) } })
      .then((products) => {
        if (!active) return;
        setSaved(products);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setSaved([]);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [ids, ready]);

  const busy = !ready || loading;

  return (
    <SiteLayout>
      <PageHeader
        eyebrow="Favourites / 07"
        title={ready && !loading && ids.length === 0 ? "Nothing saved yet." : "Your shortlist."}
        image={pageBanners.products}
        imageAlt="Automotive lighting and 4x4 accessories on a workshop bench"
      >
        Save any product for later with the heart button — your list stays on this device, ready to
        add to a cart whenever you are.
      </PageHeader>

      {busy ? (
        <section className="container-site py-20">
          <p className="text-sm uppercase tracking-[0.12em] text-muted-foreground">
            Loading your favourites…
          </p>
        </section>
      ) : saved.length === 0 ? (
        <section className="container-site flex flex-col items-start gap-6 py-20">
          <Heart size={40} className="text-muted-foreground" />
          <p className="max-w-lg text-muted-foreground">
            Browse the range and tap the heart on anything you want to keep an eye on. Your
            favourites are stored on this device, no account needed.
          </p>
          <Link to="/products" className="btn-brand">
            Browse products <ArrowRight size={14} />
          </Link>
        </section>
      ) : (
        <section className="container-site py-16">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground">
              {saved.length} saved product{saved.length === 1 ? "" : "s"}
            </p>
            <button
              type="button"
              onClick={() => {
                clear();
                toast.success("Favourites cleared");
              }}
              className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground transition-colors hover:text-primary"
            >
              <Trash2 size={14} /> Clear all
            </button>
          </div>

          <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {saved.map((product) => (
              <SpotlightCard
                key={product.id}
                className="card-lift group flex flex-col border border-border bg-background"
              >
                <div className="relative aspect-[4/3] overflow-hidden bg-secondary">
                  <img
                    src={product.image}
                    alt={product.name}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                  <span className="absolute left-3 top-3 bg-navy/90 px-2 py-1 text-[0.6rem] font-semibold uppercase tracking-[0.12em] text-navy-foreground">
                    {product.category}
                  </span>
                  {!product.inStock && (
                    <span className="absolute bottom-3 left-3 bg-primary px-2.5 py-1 text-[0.6rem] font-semibold uppercase tracking-[0.12em] text-primary-foreground">
                      Sold out
                    </span>
                  )}
                  <FavouriteButton
                    id={product.id}
                    name={product.name}
                    className="absolute right-3 top-3"
                  />
                </div>

                <div className="flex flex-1 flex-col p-5">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    {product.reviews > 0 && (
                      <>
                        <Star size={13} className="fill-primary text-primary" />
                        <span className="font-semibold text-foreground">{product.rating}</span>
                        <span>· {product.reviews} reviews</span>
                      </>
                    )}
                    <span
                      className={`ml-auto text-[0.65rem] font-semibold uppercase tracking-[0.12em] ${
                        product.inStock ? "text-emerald-700" : "text-primary"
                      }`}
                    >
                      {product.inStock ? "In stock" : "Sold out"}
                    </span>
                  </div>
                  <h2
                    title={product.name}
                    className="mt-2 line-clamp-2 font-display text-xl font-semibold uppercase text-navy"
                  >
                    {product.name}
                  </h2>
                  <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">
                    {product.description}
                  </p>
                  {product.specs.length > 0 && (
                    <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-border pt-3 text-xs">
                      {product.specs.slice(0, 4).map((spec) => (
                        <div key={spec.label} className="min-w-0">
                          <dt className="text-[0.6rem] uppercase tracking-[0.12em] text-muted-foreground">
                            {spec.label}
                          </dt>
                          <dd className="truncate font-medium text-foreground" title={spec.value}>
                            {spec.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  <p className="mt-auto pt-4 font-display text-2xl font-semibold text-primary">
                    {formatPrice(product.price, product.currency)}
                  </p>
                  <button
                    type="button"
                    disabled={!product.inStock}
                    onClick={() => {
                      if (!product.inStock) return;
                      const options = Object.fromEntries(
                        product.options.map((option) => [option.name, option.values[0] ?? ""]),
                      );
                      addItem({ product, qty: 1, options });
                      toast.success(`${product.name} added to cart`, {
                        description: formatPrice(product.price, product.currency),
                      });
                    }}
                    className="btn-brand mt-4 w-full justify-center disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <ShoppingCart size={14} /> {product.inStock ? "Add to cart" : "Sold out"}
                  </button>
                  <Link
                    to="/products"
                    search={{ q: product.name }}
                    className="mt-3 text-center text-[0.65rem] uppercase tracking-[0.12em] text-muted-foreground transition-colors hover:text-primary"
                  >
                    View in catalogue
                  </Link>{" "}
                </div>
              </SpotlightCard>
            ))}
          </div>
        </section>
      )}
    </SiteLayout>
  );
}
