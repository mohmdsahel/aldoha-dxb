import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearShopifyCatalogueCache,
  createShopifyCheckout,
  fetchShopifyProducts,
  mapShopifyProduct,
  matchShopifyVariant,
  ShopifyError,
  shopifyConfig,
  type ShopifyVariant,
} from "@/lib/shopify.server";

const jsonResponse = (payload: unknown, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  }) as Response;

const variants: ShopifyVariant[] = [
  {
    id: "gid://shopify/ProductVariant/1",
    availableForSale: true,
    sku: "LED-01-WARM-SINGLE",
    selectedOptions: [
      { name: "Light colour", value: "Warm white" },
      { name: "Pack", value: "Single" },
    ],
  },
  {
    id: "gid://shopify/ProductVariant/2",
    availableForSale: false,
    sku: "LED-01-COOL-PAIR",
    selectedOptions: [
      { name: "Light colour", value: "Cool white" },
      { name: "Pack", value: "Pair" },
    ],
  },
];

beforeEach(() => {
  vi.stubEnv("SHOPIFY_STORE_DOMAIN", "al-doha.myshopify.com");
  vi.stubEnv("SHOPIFY_STOREFRONT_API_TOKEN", "test-storefront-token");
  vi.stubEnv("SHOPIFY_API_VERSION", "2026-10");
  vi.stubEnv("SHOPIFY_CATALOG_TTL_MS", "30000");
  vi.stubEnv("SHOPIFY_TIMEOUT_MS", "5000");
  clearShopifyCatalogueCache();
});

afterEach(() => {
  clearShopifyCatalogueCache();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("shopifyConfig", () => {
  it("normalizes the store domain and defaults the API version", () => {
    vi.stubEnv("SHOPIFY_STORE_DOMAIN", "https://Al-Doha.myshopify.com/");
    vi.stubEnv("SHOPIFY_API_VERSION", "not-a-version");
    expect(shopifyConfig()).toEqual({
      domain: "al-doha.myshopify.com",
      token: "test-storefront-token",
      apiVersion: "2026-10",
    });
  });

  it("returns null when credentials are missing", () => {
    vi.stubEnv("SHOPIFY_STOREFRONT_API_TOKEN", "");
    expect(shopifyConfig()).toBeNull();
  });
});

describe("mapShopifyProduct", () => {
  it("maps a Shopify product into the storefront Product shape", () => {
    const product = mapShopifyProduct({
      handle: "led-headlight-kit",
      title: "LED Headlight Kit",
      description: "<p>Bright &amp; reliable   lighting.</p>",
      productType: "Automotive lighting",
      availableForSale: true,
      featuredImage: { url: "https://cdn.shopify.com/s/files/1/led.jpg" },
      priceRange: {
        minVariantPrice: { amount: "349.50", currencyCode: "AED" },
      },
      variants: {
        nodes: [
          {
            id: "1",
            availableForSale: true,
            sku: "LED-01",
            selectedOptions: [
              { name: "Light colour", value: "Warm white" },
              { name: "Pack", value: "Single" },
            ],
          },
          {
            id: "2",
            availableForSale: true,
            sku: "LED-02",
            selectedOptions: [
              { name: "Light colour", value: "Cool white" },
              { name: "Pack", value: "Single" },
            ],
          },
          {
            id: "3",
            availableForSale: false,
            sku: "LED-03",
            selectedOptions: [
              { name: "Light colour", value: "Warm white" },
              { name: "Pack", value: "Pair" },
            ],
          },
        ],
      },
    });

    expect(product).toEqual({
      id: "led-headlight-kit",
      slug: "led-headlight-kit",
      sku: "LED-01",
      name: "LED Headlight Kit",
      category: "Automotive lighting",
      description: "Bright & reliable lighting.",
      price: 349.5,
      currency: "AED",
      image: "https://cdn.shopify.com/s/files/1/led.jpg",
      options: [
        { name: "Light colour", values: ["Warm white", "Cool white"] },
        { name: "Pack", values: ["Single", "Pair"] },
      ],
      rating: 0,
      reviews: 0,
      specs: [],
      inStock: true,
    });
  });

  it("derives availability and defaults for sparse products", () => {
    const product = mapShopifyProduct({
      handle: "sparse",
      title: "Sparse Item",
      description: "",
      productType: "",
      availableForSale: false,
      images: { nodes: [{ url: "https://cdn.shopify.com/second.jpg" }] },
      priceRange: { minVariantPrice: { amount: "10", currencyCode: "AED" } },
      variants: { nodes: [] },
    });

    expect(product).not.toBeNull();
    expect(product).toMatchObject({
      id: "sparse",
      sku: "SPARSE",
      category: "Uncategorised",
      description: "Sparse Item",
      image: "https://cdn.shopify.com/second.jpg",
      options: [],
      inStock: false,
    });
  });

  it("rejects products without a handle or a usable price", () => {
    expect(mapShopifyProduct({ title: "No handle" })).toBeNull();
    expect(
      mapShopifyProduct({
        handle: "bad-price",
        title: "Bad price",
        priceRange: { minVariantPrice: { amount: "not-a-number", currencyCode: "AED" } },
      }),
    ).toBeNull();
  });
});

describe("matchShopifyVariant", () => {
  it("matches selected options case-insensitively", () => {
    expect(matchShopifyVariant(variants, { "light colour": "cool white", PACK: "pair" })?.id).toBe(
      "gid://shopify/ProductVariant/2",
    );
  });

  it("returns an available variant when no options are supplied", () => {
    expect(matchShopifyVariant(variants)?.id).toBe("gid://shopify/ProductVariant/1");
    expect(matchShopifyVariant([], { Pack: "Single" })).toBeNull();
  });

  it("returns null for unknown option combinations", () => {
    expect(
      matchShopifyVariant(variants, { "Light colour": "Warm white", Pack: "Pair" }),
    ).toBeNull();
    expect(matchShopifyVariant(variants, { Pack: "Set of 4" })).toBeNull();
  });
});

describe("fetchShopifyProducts", () => {
  it("paginates the Storefront API and caches the catalogue", async () => {
    const calls: Array<{
      url: string;
      headers: Record<string, string>;
      body: Record<string, unknown>;
    }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
        body,
      });
      const after = body["variables"] && (body["variables"] as Record<string, unknown>)["after"];
      return jsonResponse({
        data: {
          products: {
            nodes: [
              after
                ? {
                    handle: "second-product",
                    title: "Second Product",
                    description: "Second",
                    productType: "Interior",
                    availableForSale: true,
                    priceRange: { minVariantPrice: { amount: "95", currencyCode: "AED" } },
                    variants: { nodes: [] },
                  }
                : {
                    handle: "first-product",
                    title: "First Product",
                    description: "First",
                    productType: "Lighting",
                    availableForSale: true,
                    priceRange: { minVariantPrice: { amount: "150", currencyCode: "AED" } },
                    variants: { nodes: [] },
                  },
            ],
            pageInfo: after
              ? { hasNextPage: false, endCursor: null }
              : { hasNextPage: true, endCursor: "cursor-1" },
          },
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const products = await fetchShopifyProducts();
    expect(products.map((product) => product.id)).toEqual(["first-product", "second-product"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(calls[0]?.url).toBe("https://al-doha.myshopify.com/api/2026-10/graphql.json");
    expect(calls[0]?.headers["X-Shopify-Storefront-Access-Token"]).toBe("test-storefront-token");
    expect(calls[1]?.body["variables"]).toEqual({ first: 250, after: "cursor-1" });

    const cached = await fetchShopifyProducts();
    expect(cached).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("throws a ShopifyError on API errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ errors: [{ message: "Invalid API key" }] })),
    );

    await expect(fetchShopifyProducts()).rejects.toBeInstanceOf(ShopifyError);
  });
});

describe("createShopifyCheckout", () => {
  const variantResponse = {
    data: {
      product: {
        handle: "led-kit",
        title: "LED Kit",
        variants: {
          nodes: [
            {
              id: "gid://shopify/ProductVariant/1",
              availableForSale: true,
              sku: "LED-01",
              selectedOptions: [
                { name: "Light colour", value: "Warm white" },
                { name: "Pack", value: "Single" },
              ],
            },
            {
              id: "gid://shopify/ProductVariant/2",
              availableForSale: false,
              sku: "LED-02",
              selectedOptions: [
                { name: "Light colour", value: "Cool white" },
                { name: "Pack", value: "Pair" },
              ],
            },
          ],
        },
      },
    },
  };

  const cartResponse = {
    data: {
      cartCreate: {
        cart: {
          id: "gid://shopify/Cart/abc",
          checkoutUrl: "https://al-doha.myshopify.com/checkouts/abc",
        },
        userErrors: [],
      },
    },
  };

  it("merges duplicate lines and returns the hosted checkout URL", async () => {
    const mutations: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          query: string;
          variables: Record<string, unknown>;
        };
        if (body.query.includes("ProductVariants")) return jsonResponse(variantResponse);
        mutations.push(body.variables);
        return jsonResponse(cartResponse);
      }),
    );

    const result = await createShopifyCheckout({
      lines: [
        {
          productId: "led-kit",
          options: { "Light colour": "Warm white", Pack: "Single" },
          quantity: 1,
        },
        {
          productId: "led-kit",
          options: { "Light colour": "warm white", Pack: "single" },
          quantity: 2,
        },
      ],
      email: "buyer@example.com",
      note: "Fits 2020 Patrol",
    });

    expect(result).toEqual({
      cartId: "gid://shopify/Cart/abc",
      checkoutUrl: "https://al-doha.myshopify.com/checkouts/abc",
    });
    expect(mutations).toEqual([
      {
        input: {
          lines: [{ merchandiseId: "gid://shopify/ProductVariant/1", quantity: 3 }],
          buyerIdentity: { email: "buyer@example.com" },
          note: "Fits 2020 Patrol",
        },
      },
    ]);
  });

  it("rejects unknown products, missing variants and out-of-stock items", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { variables: { handle?: string } };
        if (body.variables.handle === "missing") {
          return jsonResponse({ data: { product: null } });
        }
        return jsonResponse(variantResponse);
      }),
    );

    await expect(
      createShopifyCheckout({
        lines: [{ productId: "missing", options: {}, quantity: 1 }],
      }),
    ).rejects.toMatchObject({ code: "cart" });

    await expect(
      createShopifyCheckout({
        lines: [
          {
            productId: "led-kit",
            options: { "Light colour": "Blue", Pack: "Single" },
            quantity: 1,
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "cart" });

    await expect(
      createShopifyCheckout({
        lines: [
          {
            productId: "led-kit",
            options: { "Light colour": "Cool white", Pack: "Pair" },
            quantity: 1,
          },
        ],
      }),
    ).rejects.toThrow(/out of stock/i);
  });

  it("surfaces cart user errors and config errors safely", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as { query: string };
        if (body.query.includes("ProductVariants")) return jsonResponse(variantResponse);
        return jsonResponse({
          data: {
            cartCreate: {
              cart: null,
              userErrors: [{ field: ["lines"], message: "Not enough inventory" }],
            },
          },
        });
      }),
    );

    await expect(
      createShopifyCheckout({
        lines: [
          {
            productId: "led-kit",
            options: { "Light colour": "Warm white", Pack: "Single" },
            quantity: 1,
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "cart" });

    vi.stubEnv("SHOPIFY_STORE_DOMAIN", "");
    await expect(createShopifyCheckout({ lines: [] })).rejects.toMatchObject({ code: "config" });
  });
});
