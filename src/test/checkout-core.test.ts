import { describe, expect, it } from "vitest";
import { buildCheckoutLines, CheckoutError, totalLines } from "@/lib/checkout-core";
import { shopProducts } from "@/lib/shop-data";
import type { ServerProduct } from "@/lib/catalog-meta";

const product: ServerProduct = {
  id: "demo-lamp",
  slug: "demo-lamp",
  sku: "AD-12345",
  name: "Demo Lamp",
  category: "Automotive lighting",
  description: "Test product",
  price: 250,
  currency: "AED",
  image: "/light1.png",
  options: [
    { name: "Light colour", values: ["Warm white", "Cool white"] },
    { name: "Pack", values: ["Single", "Pair"] },
  ],
  specs: [],
  rating: 4.5,
  reviews: 10,
  inStock: true,
};

describe("buildCheckoutLines", () => {
  it("computes price from the catalogue and ignores browser data", () => {
    const lines = buildCheckoutLines(
      [product],
      [
        {
          productId: product.id,
          options: { "Light colour": "Cool white", Pack: "Pair" },
          quantity: 2,
        },
      ],
    );

    expect(lines).toEqual([
      {
        productId: "demo-lamp",
        sku: "AD-12345",
        name: "Demo Lamp",
        options: { "Light colour": "Cool white", Pack: "Pair" },
        unitAmount: 25000,
        quantity: 2,
      },
    ]);
    expect(totalLines(lines)).toBe(50000);
  });

  it("defaults omitted options to their first value", () => {
    const [line] = buildCheckoutLines([product], [{ productId: product.id, quantity: 1 }]);
    expect(line?.options).toEqual({ "Light colour": "Warm white", Pack: "Single" });
  });

  it("rejects products that are not in the catalogue", () => {
    expect(() => buildCheckoutLines([product], [{ productId: "nope", quantity: 1 }])).toThrow(
      CheckoutError,
    );
  });

  it("rejects invalid option names and values", () => {
    expect(() =>
      buildCheckoutLines(
        [product],
        [{ productId: product.id, options: { Colour: "Red" }, quantity: 1 }],
      ),
    ).toThrow(CheckoutError);
    expect(() =>
      buildCheckoutLines(
        [product],
        [{ productId: product.id, options: { Pack: "Box of 10" }, quantity: 1 }],
      ),
    ).toThrow(CheckoutError);
  });

  it("rejects out-of-stock products", () => {
    const outOfStock: ServerProduct = { ...product, inStock: false };
    expect(() =>
      buildCheckoutLines([outOfStock], [{ productId: product.id, quantity: 1 }]),
    ).toThrow(CheckoutError);
  });

  it("merges duplicate lines and caps quantity at 99", () => {
    const lines = buildCheckoutLines(
      [product],
      [
        { productId: product.id, options: { Pack: "Single" }, quantity: 60 },
        { productId: product.id, options: { Pack: "Single" }, quantity: 39 },
      ],
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]?.quantity).toBe(99);

    expect(() =>
      buildCheckoutLines(
        [product],
        [
          { productId: product.id, quantity: 60 },
          { productId: product.id, quantity: 60 },
        ],
      ),
    ).toThrow(CheckoutError);
  });

  it("rejects empty carts and invalid quantities", () => {
    expect(() => buildCheckoutLines([product], [])).toThrow(CheckoutError);
    expect(() => buildCheckoutLines([product], [{ productId: product.id, quantity: 0 }])).toThrow(
      CheckoutError,
    );
  });

  it("every in-stock seeded catalogue product can be priced", () => {
    const available = shopProducts.filter((item) => item.inStock);
    const items = available.map((item) => ({
      productId: item.id,
      options: Object.fromEntries(item.options.map((option) => [option.name, option.values[0]!])),
      quantity: 1,
    }));
    expect(available.length).toBeGreaterThan(0);
    expect(() => buildCheckoutLines(shopProducts, items)).not.toThrow();
  });
});
