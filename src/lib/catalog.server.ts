import { shopProducts, type Product } from "./shop-data";

export type CatalogueResult = { products: Product[]; live: boolean };

/**
 * The product catalogue with live stock and prices from Focus6 applied.
 * Falls back to the built-in catalogue when Focus6 is not configured or
 * temporarily unreachable, so the shop always renders.
 */
export const loadCatalogue = async (): Promise<CatalogueResult> => {
  try {
    const { fetchFocus6Stock } = await import("./focus6.server");
    const stock = await fetchFocus6Stock();
    if (!stock || stock.length === 0) return { products: shopProducts, live: false };

    const bySku = new Map(stock.map((record) => [record.sku.toUpperCase(), record]));
    const products = shopProducts.map((product) => {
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

    return { products, live: true };
  } catch (error) {
    console.error("Focus6 stock fetch failed; using built-in catalogue", error);
    return { products: shopProducts, live: false };
  }
};
