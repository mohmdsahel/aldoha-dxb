import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowUpRight, Search, ShoppingCart, Star, X } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, SiteLayout } from "@/components/site/SiteLayout";
import { FavouriteButton } from "@/components/site/FavouriteButton";
import { useCart } from "@/lib/cart";
import { getProductsPage, type AvailabilityFilter } from "@/lib/catalog";
import { formatPrice, type Product } from "@/lib/catalog-meta";
import { pageBanners } from "@/lib/site-data";

type ProductsSearch = {
  cat?: string;
  q?: string;
  availability?: AvailabilityFilter;
  page?: number;
};

export const Route = createFileRoute("/products")({
  validateSearch: (search: Record<string, unknown>): ProductsSearch => {
    const result: ProductsSearch = {};
    if (typeof search["cat"] === "string" && search["cat"] !== "") result.cat = search["cat"];
    if (typeof search["q"] === "string" && search["q"] !== "") result.q = search["q"];
    if (search["availability"] === "in-stock" || search["availability"] === "sold-out") {
      result.availability = search["availability"];
    }
    const page = Number(search["page"]);
    if (Number.isInteger(page) && page > 1) result.page = page;
    return result;
  },
  loaderDeps: ({ search }) => ({
    cat: search.cat ?? "",
    q: search.q ?? "",
    availability: search.availability ?? ("all" as AvailabilityFilter),
    page: search.page ?? 1,
  }),
  // Shopify Storefront API when configured; otherwise Focus6 overlay + built-in
  // fallback (see src/lib/catalog.server.ts). Pagination, search and counts are
  // resolved on the server so the browser never receives the full catalogue.
  loader: async ({ deps }) => await getProductsPage({ data: deps }),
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
    if (!product.inStock) return;
    addItem({ product, qty, options: selected });
    toast.success(`${product.name} added to cart`, {
      description: `${qty} × ${formatPrice(product.price)}`,
    });
    setQty(1);
  };

  const specs = product.specs.slice(0, 4);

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
            Sold out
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

        <h3 title={product.name} className="mt-2 line-clamp-2 text-xl font-semibold text-navy">
          {product.name}
        </h3>
        <p className="mt-2 line-clamp-2 text-sm text-muted-foreground">{product.description}</p>

        {specs.length > 0 && (
          <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-border pt-4 text-xs">
            {specs.map((spec) => (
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
                {formatPrice(product.price, product.currency)}
              </p>
            </div>
            <div className="flex items-center border border-border">
              <button
                type="button"
                aria-label="Decrease quantity"
                disabled={!product.inStock}
                onClick={() => setQty((value) => Math.max(1, value - 1))}
                className="h-9 w-9 text-lg leading-none transition-colors hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-40"
              >
                −
              </button>
              <span className="w-9 text-center text-sm font-semibold">{qty}</span>
              <button
                type="button"
                aria-label="Increase quantity"
                disabled={!product.inStock}
                onClick={() => setQty((value) => Math.min(99, value + 1))}
                className="h-9 w-9 text-lg leading-none transition-colors hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-40"
              >
                +
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={addToCart}
            disabled={!product.inStock}
            className="btn-brand mt-3 w-full justify-center disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ShoppingCart size={14} /> {product.inStock ? "Add to cart" : "Sold out"}
          </button>
        </div>
      </div>
    </article>
  );
}

function Products() {
  const { items, total, page, totalPages, categories, availabilityCounts, live, source } =
    Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const [query, setQuery] = useState(search.q ?? "");

  const activeCategory = search.cat ?? "";
  const availability: AvailabilityFilter = search.availability ?? "all";

  useEffect(() => setQuery(search.q ?? ""), [search.q]);

  const commit = (next: {
    cat?: string | undefined;
    q?: string | undefined;
    availability?: AvailabilityFilter | undefined;
    page?: number | undefined;
  }) => {
    const clean: ProductsSearch = {};
    if (next.cat) clean.cat = next.cat;
    if (next.q?.trim()) clean.q = next.q.trim();
    if (next.availability && next.availability !== "all") {
      clean.availability = next.availability;
    }
    if (next.page && next.page > 1) clean.page = next.page;
    void navigate({ to: "/products", search: clean });
  };

  useEffect(() => {
    const current = (search.q ?? "").trim();
    const next = query.trim();
    if (next === current) return;
    const timer = window.setTimeout(() => {
      commit({
        cat: search.cat,
        q: next || undefined,
        availability: search.availability,
      });
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, search.q, search.cat, search.availability]);

  const categoryTotal = categories.reduce((sum, category) => sum + category.count, 0);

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
            placeholder="Search by product name or category…"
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

        <div className="mt-6 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-3">
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
              <button
                type="button"
                onClick={() =>
                  commit({
                    q: search.q,
                    availability: search.availability,
                  })
                }
                className={`flex-none whitespace-nowrap border px-4 py-2 text-xs font-semibold uppercase tracking-[0.1em] transition-colors ${
                  activeCategory === ""
                    ? "border-navy bg-navy text-navy-foreground"
                    : "border-border text-muted-foreground hover:border-navy hover:text-foreground"
                }`}
              >
                All products{" "}
                <span className="opacity-60">{categoryTotal.toLocaleString("en-AE")}</span>
              </button>
              {categories.map((category) => (
                <button
                  key={category.slug}
                  type="button"
                  onClick={() =>
                    commit({
                      cat: category.slug,
                      q: search.q,
                      availability: search.availability,
                    })
                  }
                  className={`flex-none whitespace-nowrap border px-4 py-2 text-xs font-semibold uppercase tracking-[0.1em] transition-colors ${
                    activeCategory === category.slug
                      ? "border-navy bg-navy text-navy-foreground"
                      : "border-border text-muted-foreground hover:border-navy hover:text-foreground"
                  }`}
                >
                  {category.title}{" "}
                  <span className="opacity-60">{category.count.toLocaleString("en-AE")}</span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[0.65rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                Availability
              </span>
              {(
                [
                  ["all", "All", availabilityCounts.all],
                  ["in-stock", "In stock", availabilityCounts.inStock],
                  ["sold-out", "Sold out", availabilityCounts.soldOut],
                ] as const
              ).map(([value, label, count]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={availability === value}
                  onClick={() =>
                    commit({
                      cat: search.cat,
                      q: search.q,
                      availability: value,
                    })
                  }
                  className={`border px-3 py-1.5 text-[0.65rem] font-semibold uppercase tracking-[0.1em] transition-colors ${
                    availability === value
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border text-muted-foreground hover:border-primary hover:text-foreground"
                  }`}
                >
                  {label} <span className="opacity-70">{count.toLocaleString("en-AE")}</span>
                </button>
              ))}
            </div>
          </div>
          <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground">
            {total.toLocaleString("en-AE")} product{total === 1 ? "" : "s"}
            {live &&
              (source === "shopify"
                ? " · Live catalogue from Shopify"
                : " · Live stock from Focus6")}
          </p>
        </div>

        <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>

        {total === 0 && (
          <p className="mt-10 text-sm text-muted-foreground">
            No products match your search or filters. Try a different product name, category or
            availability.
          </p>
        )}

        {totalPages > 1 && (
          <nav
            aria-label="Product pages"
            className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6"
          >
            <button
              type="button"
              onClick={() =>
                commit({
                  cat: search.cat,
                  q: search.q,
                  availability: search.availability,
                  page: page - 1,
                })
              }
              disabled={page === 1}
              className="border border-border px-4 py-2 text-xs font-semibold uppercase tracking-[0.1em] transition-colors hover:border-navy hover:text-navy disabled:cursor-not-allowed disabled:opacity-40"
            >
              Previous
            </button>
            <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground">
              Page {page} of {totalPages}
            </p>
            <button
              type="button"
              onClick={() =>
                commit({
                  cat: search.cat,
                  q: search.q,
                  availability: search.availability,
                  page: page + 1,
                })
              }
              disabled={page === totalPages}
              className="border border-border px-4 py-2 text-xs font-semibold uppercase tracking-[0.1em] transition-colors hover:border-navy hover:text-navy disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next
            </button>
          </nav>
        )}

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
