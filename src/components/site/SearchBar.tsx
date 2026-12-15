import { useNavigate } from "@tanstack/react-router";
import { CornerDownLeft, Search } from "lucide-react";
import { useEffect, useState } from "react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { shopCategories, shopProducts } from "@/lib/shop-data";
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

/**
 * Site-wide search. The visible bar (a compact pill on desktop, an icon on
 * small screens) opens a command palette that searches the catalogue by name,
 * SKU and category, plus quick links to the main pages.
 *
 * The catalogue below comes from the built-in product list so search is instant
 * and offline-safe; live Focus6 stock is what the products page itself renders.
 */
export function SearchBar({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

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

      <CommandDialog open={open} onOpenChange={setOpen}>
        <DialogTitle className="sr-only">Search the catalogue</DialogTitle>
        <CommandInput placeholder="Search products, categories or pages…" />
        <CommandList>
          <CommandEmpty>No matches. Try a part name, SKU or category.</CommandEmpty>

          <CommandGroup heading="Categories">
            {shopCategories.map((category) => (
              <CommandItem
                key={category.slug}
                value={`${category.title} ${category.blurb}`}
                onSelect={run(() => navigate({ to: "/products", search: { cat: category.slug } }))}
              >
                <span className="flex-1 truncate">{category.title}</span>
                <span className="text-xs text-muted-foreground">{category.count} products</span>
              </CommandItem>
            ))}
          </CommandGroup>

          <CommandSeparator />

          <CommandGroup heading="Products">
            {shopProducts.map((product) => (
              <CommandItem
                key={product.id}
                value={`${product.name} ${product.sku} ${product.category}`}
                onSelect={run(() => navigate({ to: "/products", search: { q: product.name } }))}
              >
                <img
                  src={product.image}
                  alt=""
                  loading="lazy"
                  className="h-7 w-7 flex-none object-cover"
                />
                <span className="flex-1 truncate">{product.name}</span>
                <span className="text-xs text-muted-foreground">{product.sku}</span>
              </CommandItem>
            ))}
          </CommandGroup>

          <CommandSeparator />

          <CommandGroup heading="Pages">
            {pages.map((page) => (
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
        </CommandList>
        <div className="flex items-center gap-2 border-t border-border px-3 py-2 text-[0.65rem] uppercase tracking-[0.12em] text-muted-foreground">
          <CornerDownLeft size={12} /> Open
          <span className="ml-auto">Esc to close</span>
        </div>
      </CommandDialog>
    </div>
  );
}
