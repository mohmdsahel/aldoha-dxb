import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Search, ShoppingCart, Star, X } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, SiteLayout } from "@/components/site/SiteLayout";
import { FavouriteButton } from "@/components/site/FavouriteButton";
import { useCart } from "@/lib/cart";
import { getCatalogue } from "@/lib/commerce";
import { formatPrice, shopCategories, type Product } from "@/lib/shop-data";
import { pageBanners } from "@/lib/site-data";

/** Optional `?cat=<category-slug>` so links elsewhere can deep-link a category. */
const categoryFromSlug = (slug?: string) =>
  shopCategories.find((category) => category.slug === slug)?.title ?? "all";

export const Route = createFileRoute("/products")({
  validateSearch: (search: Record<string, unknown>): { cat?: string; q?: string } => {
    const result: { cat?: string; q?: string } = {};
    if (typeof search["cat"] === "string") result.cat = search["cat"];
    if (typeof search["q"] === "string") result.q = search["q"];
    return result;
  },
  // Live stock and prices come from Focus6 when it is configured; otherwise the
  // built-in catalogue is used (see src/lib/focus6.server.ts).
  loader: async () => await getCatalogue(),
  head: () => ({
    meta: [
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { title: "4x4 Accessories & Automotive Lighting | Shop Online | Al Doha" },
      {
        name: "description",
        content:
          "Shop automotive lighting, 4x4 exterior upgrades, body kits, interior accessories, electronics and comfort systems. Trade-ready supply from Dubai with secure online checkout.",
      },
      { property: "og:title", content: "Shop the Al Doha Product Range" },
      {
        property: "og:description",
        content:
          "Browse and buy lighting, 4x4 upgrades, interior accessories and electronics — delivered from Dubai.",
      },
    ],
  }),
  component: Products,
});

function ProductCard({ product }: { product: Product }) {
  const { addItem } = useCart();
  const [qty, setQty] = useState(1);
  const [selected, setSelected] = useState<Record<string, string>>(() =>
    Object.fromEntries(product.options.map((option) => [option.name, option.values[0] ?? ""])),
  );

  const addToCart = () => {
    addItem({ product, qty, options: selected });
    toast.success(`${product.name} added to cart`, {
      description: `${qty} × ${formatPrice(product.price)}`,
    });
    setQty(1);
  };

  return (
    <article className="card-lift flex flex-col border border-border bg-background">
      {/* Image area — drop real product photography in here later. */}
      <div className="group relative aspect-[4/3] overflow-hidden bg-secondary">
        <img
          src={product.image}
          alt={product.name}
          loading="lazy"
          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
        />
        <span className="absolute left-3 top-3 bg-navy px-2.5 py-1 text-[0.6rem] font-semibold uppercase tracking-[0.12em] text-navy-foreground">
          {product.category}
        </span>
        {!product.inStock && (
          <span className="absolute right-3 top-3 bg-primary px-2.5 py-1 text-[0.6rem] font-semibold uppercase tracking-[0.12em] text-primary-foreground">
            Pre-order
          </span>
        )}
        <FavouriteButton
          id={product.id}
          name={product.name}
          className="absolute bottom-3 right-3"
        />
      </div>

      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Star size={13} className="fill-primary text-primary" />
          <span className="font-semibold text-foreground">{product.rating}</span>
          <span>· {product.reviews} reviews</span>
          <span className="ml-auto text-[0.65rem] uppercase tracking-[0.12em]">{product.sku}</span>
        </div>

        <h3 className="mt-2 text-2xl font-semibold text-navy">{product.name}</h3>
        <p className="mt-2 line-clamp-3 text-sm text-muted-foreground">{product.description}</p>

        {product.options.length > 0 && (
          <div className="mt-4 space-y-3">
            {product.options.map((option) => (
              <div key={option.name}>
                <p className="text-[0.65rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  {option.name}
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {option.values.map((value) => {
                    const active = selected[option.name] === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        onClick={() =>
                          setSelected((current) => ({ ...current, [option.name]: value }))
                        }
                        className={`border px-2.5 py-1 text-xs transition-colors ${
                          active
                            ? "border-navy bg-navy text-navy-foreground"
                            : "border-border text-muted-foreground hover:border-navy hover:text-foreground"
                        }`}
                      >
                        {value}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-auto pt-5">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-[0.65rem] uppercase tracking-[0.12em] text-muted-foreground">
                Price
              </p>
              <p className="font-display text-3xl font-semibold text-navy">
                {formatPrice(product.price)}
              </p>
            </div>
            <div className="flex items-center border border-border">
              <button
                type="button"
                aria-label="Decrease quantity"
                onClick={() => setQty((value) => Math.max(1, value - 1))}
                className="h-9 w-9 text-lg leading-none transition-colors hover:bg-secondary"
              >
                −
              </button>
              <span className="w-9 text-center text-sm font-semibold">{qty}</span>
              <button
                type="button"
                aria-label="Increase quantity"
                onClick={() => setQty((value) => Math.min(99, value + 1))}
                className="h-9 w-9 text-lg leading-none transition-colors hover:bg-secondary"
              >
                +
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={addToCart}
            className="btn-brand mt-3 w-full justify-center"
          >
            <ShoppingCart size={14} /> Add to cart
          </button>
        </div>
      </div>
    </article>
  );
}

function Products() {
  const { products, live } = Route.useLoaderData();
  const { cat, q } = Route.useSearch();
  const [active, setActive] = useState(() => categoryFromSlug(cat));
  const [query, setQuery] = useState(q ?? "");

  useEffect(() => setActive(categoryFromSlug(cat)), [cat]);
  useEffect(() => setQuery(q ?? ""), [q]);

  const filters = useMemo(() => {
    const counts = new Map<string, number>();
    for (const product of products) {
      counts.set(product.category, (counts.get(product.category) ?? 0) + 1);
    }
    return [
      { value: "all", label: "All products", count: products.length },
      ...shopCategories.map((category) => ({
        value: category.title,
        label: category.title,
        count: counts.get(category.title) ?? 0,
      })),
    ];
  }, [products]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return products.filter((product) => {
      const inCategory = active === "all" || product.category === active;
      const inQuery =
        needle === "" ||
        `${product.name} ${product.sku} ${product.category}`.toLowerCase().includes(needle);
      return inCategory && inQuery;
    });
  }, [active, products, query]);

  return (
    <SiteLayout>
      <PageHeader
        eyebrow="Products / 02"
        title="Shop every drive."
        image={pageBanners.products}
        imageAlt="Automotive lighting and 4x4 accessories on a workshop bench"
      >
        From automotive lighting to 4x4 exterior upgrades, interior trim and electronics — browse
        the range, pick your options and check out securely online.
      </PageHeader>

      <section className="container-site py-16">
        <div className="relative max-w-md">
          <Search
            size={16}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by part name, SKU or category…"
            aria-label="Search products"
            className="h-11 w-full border border-border bg-background pl-9 pr-10 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:border-primary"
          />
          {query !== "" && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-primary"
            >
              <X size={16} />
            </button>
          )}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap gap-2">
            {filters.map((filter) => (
              <button
                key={filter.value}
                type="button"
                onClick={() => setActive(filter.value)}
                className={`border px-4 py-2 text-xs font-semibold uppercase tracking-[0.1em] transition-colors ${
                  active === filter.value
                    ? "border-navy bg-navy text-navy-foreground"
                    : "border-border text-muted-foreground hover:border-navy hover:text-foreground"
                }`}
              >
                {filter.label}{" "}
                <span className="opacity-60">{String(filter.count).padStart(2, "0")}</span>
              </button>
            ))}
          </div>
          <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground">
            {visible.length} product{visible.length === 1 ? "" : "s"}
            {live && " · Live stock from Focus6"}
          </p>
        </div>

        <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>

        <p className="mt-8 text-xs uppercase tracking-[0.12em] text-muted-foreground">
          Fitment note: availability and compatibility depend on the exact vehicle model, model
          year, trim and product specification. Please confirm fitment before ordering.
        </p>
      </section>

      <section className="bg-navy py-20 text-navy-foreground">
        <div className="container-site flex flex-wrap items-center justify-between gap-6">
          <div>
            <p className="eyebrow">Need a specific fit?</p>
            <h2 className="mt-3 text-5xl font-semibold md:text-6xl">
              Tell us the make, model and accessory.
            </h2>
          </div>
          <Link to="/contact" className="btn-brand">
            Make an enquiry <ArrowUpRight size={14} />
          </Link>
        </div>
      </section>
    </SiteLayout>
  );
}
