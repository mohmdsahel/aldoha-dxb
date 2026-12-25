import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  slugify,
  stockCategories,
  toPublicProduct,
  type CategoryMeta,
  type CategorySummary,
  type Product,
} from "./catalog-meta";

export type CatalogueSource = "shopify" | "focus6" | "database" | "static";

export const PRODUCTS_PAGE_SIZE = 24;

export type AvailabilityFilter = "all" | "in-stock" | "sold-out";

type LoadedCatalogue = {
  products: Product[];
  categories?: CategoryMeta[] | undefined;
  live: boolean;
  source: CatalogueSource;
};

const loadPublicCatalogue = async (): Promise<LoadedCatalogue> => {
  const { loadCatalogue } = await import("./catalog.server");
  const result = await loadCatalogue();
  return {
    products: result.products.map(toPublicProduct),
    ...(result.categories ? { categories: result.categories } : {}),
    live: result.live,
    source: result.source,
  };
};

const categoryMetaFor = (
  title: string,
  products: Product[],
  categories?: CategoryMeta[],
): { title: string; slug: string; blurb: string; image: string } => {
  const configured =
    categories?.find((category) => category.title === title) ??
    categories?.find((category) => category.title.toLowerCase() === title.toLowerCase());
  if (configured) {
    return {
      title: configured.title,
      slug: configured.slug,
      blurb: configured.blurb || `Shop ${configured.title.toLowerCase()} accessories.`,
      image:
        configured.image ||
        products.find((product) => product.category === title)?.image ||
        "/images/categories/exterior-styling-protection.svg",
    };
  }
  const builtIn = stockCategories.find((category) => category.title === title);
  if (builtIn) return builtIn;
  return {
    title,
    slug: slugify(title) || "products",
    blurb: `Shop ${title.toLowerCase()} accessories.`,
    image:
      products.find((product) => product.category === title)?.image ??
      "/images/categories/exterior-styling-protection.svg",
  };
};

const orderedCategories = (products: Product[], categories?: CategoryMeta[]) => {
  if (categories && categories.length > 0) {
    const configured = categories.map((category) => categoryMetaFor(category.title, products, categories));
    const titles = new Set(configured.map((category) => category.title));
    const extra = [...new Set(products.map((product) => product.category))]
      .filter((title) => !titles.has(title))
      .sort((a, b) => a.localeCompare(b))
      .map((title) => categoryMetaFor(title, products));
    return [...configured, ...extra];
  }
  const titles = new Set(products.map((product) => product.category));
  const builtInTitles: string[] = stockCategories.map((category) => category.title);
  const extraTitles = [...titles]
    .filter((title) => !builtInTitles.includes(title))
    .sort((a, b) => a.localeCompare(b));
  return [...builtInTitles, ...extraTitles].map((title) => categoryMetaFor(title, products));
};

const buildCategories = (
  products: Product[],
  counts: Map<string, number>,
  categories?: CategoryMeta[],
): CategorySummary[] =>
  orderedCategories(products, categories).map((category) => ({
    ...category,
    count: counts.get(category.title) ?? 0,
  }));

const queryTokens = (query: string): string[] =>
  query.trim().toLowerCase().split(/\s+/).filter(Boolean);

const matchesQuery = (product: Product, tokens: string[], categoryTitle: string): boolean => {
  if (tokens.length === 0) return true;
  const haystack = `${product.name} ${categoryTitle}`.toLowerCase();
  return tokens.every((token) => haystack.includes(token));
};

const sortProducts = (products: Product[]): Product[] =>
  [...products].sort(
    (left, right) =>
      Number(right.inStock) - Number(left.inStock) || left.name.localeCompare(right.name),
  );

export type HomeData = {
  featured: Product[];
  categories: CategorySummary[];
  totalProducts: number;
  inStockCount: number;
  live: boolean;
  source: CatalogueSource;
};

export const getHomeData = createServerFn({ method: "GET" }).handler(
  async (): Promise<HomeData> => {
    const { products, categories: categoryMeta, live, source } = await loadPublicCatalogue();
    const counts = new Map<string, number>();
    for (const product of products) {
      counts.set(product.category, (counts.get(product.category) ?? 0) + 1);
    }
    const categories = buildCategories(products, counts, categoryMeta);
    const featured: Product[] = [];
    for (const category of categories) {
      const firstInStock = products.find(
        (product) => product.category === category.title && product.inStock,
      );
      if (firstInStock) featured.push(firstInStock);
      if (featured.length >= 8) break;
    }
    if (featured.length === 0) {
      featured.push(...sortProducts(products).slice(0, 8));
    }
    return {
      featured,
      categories,
      totalProducts: products.length,
      inStockCount: products.filter((product) => product.inStock).length,
      live,
      source,
    };
  },
);

export type CategorySummaryResult = {
  categories: CategorySummary[];
  totalProducts: number;
  inStockCount: number;
  live: boolean;
  source: CatalogueSource;
};

export const getCategorySummary = createServerFn({ method: "GET" }).handler(
  async (): Promise<CategorySummaryResult> => {
    const { products, categories: categoryMeta, live, source } = await loadPublicCatalogue();
    const counts = new Map<string, number>();
    for (const product of products) {
      counts.set(product.category, (counts.get(product.category) ?? 0) + 1);
    }
    return {
      categories: buildCategories(products, counts, categoryMeta),
      totalProducts: products.length,
      inStockCount: products.filter((product) => product.inStock).length,
      live,
      source,
    };
  },
);

const productsPageSchema = z.object({
  cat: z.string().trim().max(100).optional(),
  q: z.string().trim().max(200).optional(),
  availability: z.enum(["all", "in-stock", "sold-out"]).optional(),
  page: z.number().int().min(1).max(5000).optional(),
});

export type ProductsPageInput = z.input<typeof productsPageSchema>;

export type ProductsPageResult = {
  items: Product[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  categories: CategorySummary[];
  availabilityCounts: { all: number; inStock: number; soldOut: number };
  live: boolean;
  source: CatalogueSource;
};

export const getProductsPage = createServerFn({ method: "GET" })
  .validator((data: unknown) => productsPageSchema.parse(data ?? {}))
  .handler(async ({ data }): Promise<ProductsPageResult> => {
    const { products, categories: categoryMeta, live, source } = await loadPublicCatalogue();
    const tokens = queryTokens(data.q ?? "");
    const availability: AvailabilityFilter = data.availability ?? "all";

    const categoryDefs = orderedCategories(products, categoryMeta);
    const activeCategory =
      categoryDefs.find((category) => category.slug === data.cat)?.title ?? null;

    const queryMatched = products.filter((product) =>
      matchesQuery(product, tokens, product.category),
    );

    const inAvailability = (product: Product) => {
      if (availability === "in-stock") return product.inStock;
      if (availability === "sold-out") return !product.inStock;
      return true;
    };

    const categoryCounts = new Map<string, number>();
    for (const product of queryMatched) {
      if (!inAvailability(product)) continue;
      categoryCounts.set(product.category, (categoryCounts.get(product.category) ?? 0) + 1);
    }

    const inCategory = (product: Product) =>
      activeCategory === null || product.category === activeCategory;

    const scoped = queryMatched.filter(inCategory);
    const availabilityCounts = {
      all: scoped.length,
      inStock: scoped.filter((product) => product.inStock).length,
      soldOut: scoped.filter((product) => !product.inStock).length,
    };

    const filtered = sortProducts(scoped.filter(inAvailability));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / PRODUCTS_PAGE_SIZE));
    const page = Math.min(data.page ?? 1, totalPages);
    const start = (page - 1) * PRODUCTS_PAGE_SIZE;

    return {
      items: filtered.slice(start, start + PRODUCTS_PAGE_SIZE),
      total,
      page,
      pageSize: PRODUCTS_PAGE_SIZE,
      totalPages,
      categories: buildCategories(products, categoryCounts, categoryMeta),
      availabilityCounts,
      live,
      source,
    };
  });

const searchSchema = z.object({
  q: z.string().trim().max(200).default(""),
});

export type SearchCatalogueInput = z.input<typeof searchSchema>;

export type SearchCatalogueResult = {
  products: Product[];
  total: number;
};

export const searchCatalogue = createServerFn({ method: "GET" })
  .validator((data: unknown) => searchSchema.parse(data ?? {}))
  .handler(async ({ data }): Promise<SearchCatalogueResult> => {
    const { products } = await loadPublicCatalogue();
    const tokens = queryTokens(data.q);
    const matched = sortProducts(
      products.filter((product) => matchesQuery(product, tokens, product.category)),
    );
    return {
      products: matched.slice(0, 40),
      total: matched.length,
    };
  });

const idsSchema = z.object({
  ids: z.array(z.string().min(1).max(160)).max(100),
});

export type ProductsByIdsInput = z.input<typeof idsSchema>;

export const getPublicProductsByIds = createServerFn({ method: "GET" })
  .validator((data: unknown) => idsSchema.parse(data ?? {}))
  .handler(async ({ data }): Promise<Product[]> => {
    const { products } = await loadPublicCatalogue();
    const byId = new Map(products.map((product) => [product.id, product]));
    return data.ids
      .map((id) => byId.get(id))
      .filter((product): product is Product => product !== undefined);
  });
