import { useNavigate } from "@tanstack/react-router";
import { CornerDownLeft, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { getCategorySummary, searchCatalogue } from "@/lib/catalog";
import { formatPrice, type CategorySummary, type Product } from "@/lib/catalog-meta";
import { DialogTitle } from "@/components/ui/dialog";

/** Static top-level destinations offered by the palette. */
type PageLink = {
  label: string;
  description: string;
  to: "/" | "/about" | "/products" | "/trade" | "/branches" | "/contact" | "/favourites" | "/cart";
};

const pages: PageLink[] = [
  { label: "Home", description: "Start here", to: "/" },
  { label: "Products", description: "Browse the full catalogue", to: "/products" },
  { label: "Trade & wholesale", description: "Trade pricing and bulk supply", to: "/trade" },
  { label: "Favourites", description: "Your saved products", to: "/favourites" },
  { label: "About", description: "Trading from Dubai since 1994", to: "/about" },
  { label: "Branches", description: "UAE locations and trade counters", to: "/branches" },
  { label: "Contact", description: "Call, email or WhatsApp us", to: "/contact" },
  { label: "Cart", description: "Review your order", to: "/cart" },
];

const matchTokens = (haystack: string, tokens: string[]) =>
  tokens.length === 0 || tokens.every((token) => haystack.includes(token));

/**
 * Site-wide search. The visible bar (a compact pill on desktop, an icon on
 * small screens) opens a command palette that queries the catalogue on the
 * server by product name and category, plus quick links to the main pages.
 */
export function SearchBar({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Product[]>([]);
  const [categories, setCategories] = useState<CategorySummary[]>([]);
  const [searching, setSearching] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) {
      setQuery("");
      setResults([]);
      setSearching(false);
    }
  }, [open]);

  useEffect(() => {
    let active = true;
    getCategorySummary()
      .then((result) => {
        if (active) setCategories(result.categories);
      })
      .catch(() => {
        if (active) setCategories([]);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const term = query.trim();
    setSearching(true);
    const timer = window.setTimeout(() => {
      searchCatalogue({ data: { q: term } })
        .then((result) => {
          if (!active) return;
          setResults(result.products);
          setSearching(false);
        })
        .catch(() => {
          if (!active) return;
          setResults([]);
          setSearching(false);
        });
    }, 150);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const tokens = useMemo(() => query.trim().toLowerCase().split(/\s+/).filter(Boolean), [query]);

  const matchingCategories = useMemo(
    () =>
      categories.filter((category) =>
        matchTokens(`${category.title} ${category.blurb}`.toLowerCase(), tokens),
      ),
    [categories, tokens],
  );

  const matchingProducts = results;
  const matchingPages = useMemo(
    () =>
      pages.filter((page) =>
        matchTokens(`${page.label} ${page.description}`.toLowerCase(), tokens),
      ),
    [tokens],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const run = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  const openProduct = (product: Product) =>
    run(() => navigate({ to: "/products", search: { q: product.name } }));

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="hidden h-9 items-center gap-2 border border-border bg-secondary/70 px-3 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground transition-colors hover:border-primary hover:text-foreground lg:inline-flex"
      >
        <Search size={15} />
        Search
        <kbd className="ml-1 border border-border bg-background px-1.5 py-0.5 text-[0.6rem] tracking-normal">
          ⌘K
        </kbd>
      </button>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Search products"
        className="inline-flex h-9 w-9 items-center justify-center text-foreground transition-colors hover:text-primary lg:hidden"
      >
        <Search size={20} />
      </button>

      <CommandDialog open={open} onOpenChange={setOpen} shouldFilter={false}>
        <DialogTitle className="sr-only">Search the catalogue</DialogTitle>
        <CommandInput
          value={query}
          onValueChange={setQuery}
          placeholder="Search products, categories or pages…"
        />
        <CommandList>
          <CommandEmpty>
            {searching ? "Searching…" : "No matches. Try a product name or category."}
          </CommandEmpty>

          {matchingCategories.length > 0 && (
            <CommandGroup heading="Categories">
              {matchingCategories.map((category) => (
                <CommandItem
                  key={category.slug}
                  value={`${category.title} ${category.blurb}`}
                  onSelect={run(() =>
                    navigate({ to: "/products", search: { cat: category.slug } }),
                  )}
                >
                  <span className="flex-1 truncate">{category.title}</span>
                  <span className="text-xs text-muted-foreground">
                    {category.count.toLocaleString("en-AE")} products
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {matchingCategories.length > 0 && matchingProducts.length > 0 && <CommandSeparator />}

          {matchingProducts.length > 0 && (
            <CommandGroup heading="Products">
              {matchingProducts.map((product) => (
                <CommandItem
                  key={product.id}
                  value={`${product.name} ${product.category}`}
                  onSelect={openProduct(product)}
                >
                  <img
                    src={product.image}
                    alt=""
                    loading="lazy"
                    className="h-7 w-7 flex-none object-cover"
                  />
                  <span className="flex-1 truncate">{product.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {formatPrice(product.price, product.currency)}
                    {!product.inStock ? " · Sold out" : ""}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}

          {matchingProducts.length > 0 && matchingPages.length > 0 && <CommandSeparator />}

          {matchingPages.length > 0 && (
            <CommandGroup heading="Pages">
              {matchingPages.map((page) => (
                <CommandItem
                  key={page.to}
                  value={`${page.label} ${page.description}`}
                  onSelect={run(() => navigate({ to: page.to }))}
                >
                  <span className="flex-1 truncate">{page.label}</span>
                  <span className="text-xs text-muted-foreground">{page.description}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
        <div className="flex items-center gap-2 border-t border-border px-3 py-2 text-[0.65rem] uppercase tracking-[0.12em] text-muted-foreground">
          <CornerDownLeft size={12} /> Open
          <span className="ml-auto">Esc to close</span>
        </div>
      </CommandDialog>
    </div>
  );
}
