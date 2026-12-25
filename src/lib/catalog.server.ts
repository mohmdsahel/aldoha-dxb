import type { CategoryMeta, ServerProduct } from "./catalog-meta";
import { shopProducts } from "./shop-data";

export type CatalogueSource = "shopify" | "focus6" | "database" | "static";

export type CatalogueResult = {
  products: ServerProduct[];
  categories?: CategoryMeta[];
  live: boolean;
  source: CatalogueSource;
};

/**
 * Loads the storefront catalogue.
 *
 * Shopify is the commerce backend when configured. Otherwise the local SQLite
 * catalogue (seeded from the stock report and maintained by admin inventory)
 * is authoritative, with an optional Focus6 read overlay when configured.
 */
export const loadCatalogue = async (): Promise<CatalogueResult> => {
  const shopify = await import("./shopify.server");
  if (shopify.isShopifyConfigured()) {
    try {
      const products = await shopify.fetchShopifyProducts();
      return { products, live: true, source: "shopify" };
    } catch (error) {
      console.error("Shopify catalogue fetch failed", error);
      throw new Error("The online catalogue is temporarily unavailable. Please try again shortly.");
    }
  }

  let baseProducts: ServerProduct[];
  let baseCategories: CategoryMeta[] | undefined;
  let source: CatalogueSource = "database";
  try {
    const { loadStoreProducts, loadStoreCategories } = await import("./inventory.server");
    baseProducts = await loadStoreProducts();
    baseCategories = await loadStoreCategories();
    if (baseProducts.length === 0) {
      baseProducts = shopProducts;
      baseCategories = undefined;
      source = "static";
    }
  } catch (error) {
    console.error("Database catalogue load failed; using built-in catalogue", error);
    baseProducts = shopProducts;
    baseCategories = undefined;
    source = "static";
  }

  try {
    const { fetchFocus6Stock } = await import("./focus6.server");
    const stock = await fetchFocus6Stock();
    if (!stock || stock.length === 0) {
      return baseCategories
        ? { products: baseProducts, categories: baseCategories, live: false, source }
        : { products: baseProducts, live: false, source };
    }

    const bySku = new Map(stock.map((record) => [record.sku.toUpperCase(), record]));
    const products = baseProducts.map((product) => {
      const record = bySku.get(product.sku.toUpperCase());
      if (!record) return product;
      const livePrice =
        record.price !== null && Number.isFinite(record.price) && record.price > 0
          ? record.price
          : product.price;
      return {
        ...product,
        price: livePrice,
        inStock: record.stock === null ? product.inStock : record.stock > 0,
      };
    });

    return baseCategories
      ? { products, categories: baseCategories, live: true, source: "focus6" }
      : { products, live: true, source: "focus6" };
  } catch (error) {
    console.error("Focus6 stock fetch failed; using local catalogue", error);
    return baseCategories
      ? { products: baseProducts, categories: baseCategories, live: false, source }
      : { products: baseProducts, live: false, source };
  }
};
