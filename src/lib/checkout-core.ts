import type { Product } from "./catalog-meta";

type CheckoutProduct = Product & { sku: string };

export type CheckoutItemInput = {
  productId: string;
  options?: Record<string, string> | undefined;
  quantity: number;
};

export type PricedLine = {
  productId: string;
  sku: string;
  name: string;
  options: Record<string, string>;
  unitAmount: number; // minor unit (fils)
  quantity: number;
};

export class CheckoutError extends Error {}

/**
 * Rebuilds cart lines from the authoritative catalogue. Any price, name or
 * stock information coming from the browser is ignored.
 */
export const buildCheckoutLines = (
  products: CheckoutProduct[],
  items: CheckoutItemInput[],
): PricedLine[] => {
  const byId = new Map(products.map((product) => [product.id, product]));
  const merged = new Map<string, PricedLine>();

  for (const item of items) {
    const product = byId.get(item.productId);
    if (!product) {
      throw new CheckoutError("One of the products in your cart is no longer available.");
    }
    if (!product.inStock) {
      throw new CheckoutError(`${product.name} is currently out of stock.`);
    }

    const quantity = Math.trunc(item.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      throw new CheckoutError("Invalid quantity.");
    }

    const provided = item.options ?? {};
    const knownNames = new Set(product.options.map((option) => option.name));
    for (const key of Object.keys(provided)) {
      if (!knownNames.has(key)) {
        throw new CheckoutError(`Unknown option for ${product.name}.`);
      }
    }

    const options: Record<string, string> = {};
    for (const option of product.options) {
      const value = Object.prototype.hasOwnProperty.call(provided, option.name)
        ? provided[option.name]
        : option.values[0];
      if (value === undefined || !option.values.includes(value)) {
        throw new CheckoutError(`Invalid ${option.name} for ${product.name}.`);
      }
      options[option.name] = value;
    }

    const signature = Object.keys(options)
      .sort()
      .map((name) => `${name}:${options[name]}`)
      .join("|");
    const key = signature ? `${product.id}__${signature}` : product.id;
    const existing = merged.get(key);

    if (existing) {
      const combined = existing.quantity + quantity;
      if (combined > 99) throw new CheckoutError("Maximum quantity per item is 99.");
      existing.quantity = combined;
    } else {
      merged.set(key, {
        productId: product.id,
        sku: product.sku,
        name: product.name,
        options,
        unitAmount: Math.round(product.price * 100),
        quantity,
      });
    }
  }

  if (merged.size === 0) throw new CheckoutError("Your cart is empty.");
  return [...merged.values()];
};

export const totalLines = (lines: PricedLine[]): number =>
  lines.reduce((sum, line) => sum + line.unitAmount * line.quantity, 0);
