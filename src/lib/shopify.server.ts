/**
 * Shopify Storefront API integration — catalogue and hosted checkout.
 *
 * Shopify owns products, variants, stock and checkout. This module talks to the
 * Storefront GraphQL API from the server only using a public Storefront access
 * token; no Shopify credentials ever reach the browser.
 *
 * Environment (see .env.example):
 *   SHOPIFY_STORE_DOMAIN          e.g. your-store.myshopify.com   (required)
 *   SHOPIFY_STOREFRONT_API_TOKEN  public Storefront API token     (required)
 *   SHOPIFY_API_VERSION           Admin/Storefront API version, default "2026-10"
 *   SHOPIFY_CATALOG_TTL_MS        catalogue cache lifetime, default 30000
 *   SHOPIFY_TIMEOUT_MS            per-request timeout, default 8000 (max 30000)
 */

import type { ServerProduct, ProductOption } from "./catalog-meta";

export type ShopifyConfig = {
  domain: string;
  token: string;
  apiVersion: string;
};

export type ShopifyVariant = {
  id: string;
  availableForSale: boolean;
  sku: string | null;
  selectedOptions: Array<{ name: string; value: string }>;
};

export type ShopifyCheckoutLine = {
  productId: string;
  options?: Record<string, string> | undefined;
  quantity: number;
};

export type ShopifyCheckoutInput = {
  lines: ShopifyCheckoutLine[];
  email?: string | undefined;
  note?: string | undefined;
};

export type ShopifyCheckoutResult = {
  checkoutUrl: string;
  cartId: string;
};

export class ShopifyError extends Error {
  readonly code: "config" | "unavailable" | "cart";

  constructor(message: string, code: "config" | "unavailable" | "cart" = "unavailable") {
    super(message);
    this.name = "ShopifyError";
    this.code = code;
  }
}

const DEFAULT_API_VERSION = "2026-10";
const UNAVAILABLE_MESSAGE = "Shopify is temporarily unavailable. Please try again.";

const readInt = (name: string, fallback: number, min: number, max: number): number => {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) return fallback;
  return value;
};

const timeoutMs = () => readInt("SHOPIFY_TIMEOUT_MS", 8000, 1000, 30000);
const catalogueTtlMs = () => readInt("SHOPIFY_CATALOG_TTL_MS", 30000, 0, 300000);

const normalizeDomain = (value: string): string =>
  value
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "")
    .toLowerCase();

export const shopifyConfig = (): ShopifyConfig | null => {
  const domain = normalizeDomain(process.env["SHOPIFY_STORE_DOMAIN"] ?? "");
  const token = process.env["SHOPIFY_STOREFRONT_API_TOKEN"]?.trim();
  if (!domain || !token) return null;
  if (!/^[a-z0-9.-]+$/i.test(domain)) return null;
  const version = process.env["SHOPIFY_API_VERSION"]?.trim() || DEFAULT_API_VERSION;
  return {
    domain,
    token,
    apiVersion: /^\d{4}-\d{2}$/.test(version) ? version : DEFAULT_API_VERSION,
  };
};

export const isShopifyConfigured = (): boolean => shopifyConfig() !== null;

type GraphQlError = { message?: string };
type GraphQlPayload<T> = { data?: T; errors?: GraphQlError[] };

const shopifyGraphql = async <T>(
  config: ShopifyConfig,
  query: string,
  variables: Record<string, unknown>,
): Promise<T> => {
  const url = `https://${config.domain}/api/${config.apiVersion}/graphql.json`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Shopify-Storefront-Access-Token": config.token,
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(timeoutMs()),
    });
  } catch (error) {
    console.error("Shopify Storefront API request failed", error);
    throw new ShopifyError(UNAVAILABLE_MESSAGE, "unavailable");
  }

  if (!response.ok) {
    console.error(`Shopify Storefront API returned HTTP ${response.status}`);
    throw new ShopifyError(UNAVAILABLE_MESSAGE, "unavailable");
  }

  let payload: GraphQlPayload<T>;
  try {
    payload = (await response.json()) as GraphQlPayload<T>;
  } catch (error) {
    console.error("Shopify Storefront API returned invalid JSON", error);
    throw new ShopifyError(UNAVAILABLE_MESSAGE, "unavailable");
  }

  if (payload.errors?.length) {
    console.error(
      "Shopify Storefront API errors",
      payload.errors.map((entry) => entry.message ?? "Unknown error").join("; "),
    );
    throw new ShopifyError(UNAVAILABLE_MESSAGE, "unavailable");
  }
  if (!payload.data) {
    console.error("Shopify Storefront API returned no data");
    throw new ShopifyError(UNAVAILABLE_MESSAGE, "unavailable");
  }
  return payload.data;
};

type RawVariant = {
  id?: string | null;
  availableForSale?: boolean | null;
  sku?: string | null;
  selectedOptions?: Array<{ name?: string | null; value?: string | null }> | null;
};

type RawProduct = {
  handle?: string | null;
  title?: string | null;
  description?: string | null;
  productType?: string | null;
  availableForSale?: boolean | null;
  featuredImage?: { url?: string | null } | null;
  images?: { nodes?: Array<{ url?: string | null }> | null } | null;
  priceRange?: {
    minVariantPrice?: { amount?: string | null; currencyCode?: string | null } | null;
  } | null;
  variants?: { nodes?: RawVariant[] | null } | null;
};

type ProductsQueryData = {
  products?: {
    nodes?: RawProduct[] | null;
    pageInfo?: { hasNextPage?: boolean | null; endCursor?: string | null } | null;
  } | null;
};

type VariantsQueryData = {
  product?: {
    handle?: string | null;
    title?: string | null;
    variants?: { nodes?: RawVariant[] | null } | null;
  } | null;
};

type CartCreateData = {
  cartCreate?: {
    cart?: { id?: string | null; checkoutUrl?: string | null } | null;
    userErrors?: Array<{ field?: string[] | null; message?: string | null }> | null;
  } | null;
};

const PRODUCTS_QUERY = `
  query StorefrontProducts($first: Int!, $after: String) {
    products(first: $first, after: $after, sortKey: TITLE) {
      nodes {
        handle
        title
        description
        productType
        availableForSale
        featuredImage { url }
        images(first: 4) { nodes { url } }
        priceRange {
          minVariantPrice { amount currencyCode }
        }
        variants(first: 100) {
          nodes {
            id
            title
            availableForSale
            sku
            selectedOptions { name value }
            price { amount currencyCode }
          }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

const PRODUCT_VARIANTS_QUERY = `
  query ProductVariants($handle: String!) {
    product(handle: $handle) {
      handle
      title
      variants(first: 100) {
        nodes {
          id
          title
          availableForSale
          sku
          selectedOptions { name value }
          price { amount currencyCode }
        }
      }
    }
  }
`;

const CART_CREATE_MUTATION = `
  mutation CartCreate($input: CartInput!) {
    cartCreate(input: $input) {
      cart { id checkoutUrl }
      userErrors { field message }
    }
  }
`;

const stripHtml = (value: string): string =>
  value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();

const normalizeVariants = (raw: RawVariant[] | null | undefined): ShopifyVariant[] => {
  const variants: ShopifyVariant[] = [];
  for (const entry of raw ?? []) {
    const id = entry.id?.trim();
    if (!id) continue;
    const selectedOptions: Array<{ name: string; value: string }> = [];
    for (const option of entry.selectedOptions ?? []) {
      const name = option.name?.trim();
      const value = option.value?.trim();
      if (name && value) selectedOptions.push({ name, value });
    }
    variants.push({
      id,
      availableForSale: entry.availableForSale === true,
      sku: entry.sku?.trim() || null,
      selectedOptions,
    });
  }
  return variants;
};

export const mapShopifyProduct = (node: RawProduct): ServerProduct | null => {
  const handle = node.handle?.trim();
  const name = node.title?.trim();
  if (!handle || !name) return null;

  const variants = normalizeVariants(node.variants?.nodes);
  const priceAmount = node.priceRange?.minVariantPrice?.amount;
  const parsedPrice = priceAmount === null || priceAmount === undefined ? NaN : Number(priceAmount);
  if (!Number.isFinite(parsedPrice) || parsedPrice < 0) return null;

  const optionValues = new Map<string, string[]>();
  for (const variant of variants) {
    for (const option of variant.selectedOptions) {
      if (option.name === "Title" && option.value === "Default Title") continue;
      const values = optionValues.get(option.name) ?? [];
      if (!values.includes(option.value)) values.push(option.value);
      optionValues.set(option.name, values);
    }
  }
  const options: ProductOption[] = [...optionValues.entries()].map(([optionName, values]) => ({
    name: optionName,
    values,
  }));

  const firstImage =
    node.featuredImage?.url?.trim() ||
    node.images?.nodes?.find((image) => image?.url?.trim())?.url?.trim() ||
    "/light1.png";
  const sku = variants.find((variant) => variant.sku)?.sku ?? handle.toUpperCase();
  const currency = node.priceRange?.minVariantPrice?.currencyCode?.trim() || "AED";
  const inStock =
    node.availableForSale === true || variants.some((variant) => variant.availableForSale);

  return {
    id: handle,
    slug: handle,
    sku,
    name,
    category: node.productType?.trim() || "Uncategorised",
    description: stripHtml(node.description ?? "") || name,
    price: parsedPrice,
    currency,
    image: firstImage,
    options,
    specs: [],
    rating: 0,
    reviews: 0,
    inStock,
  };
};

let catalogueCache: { domain: string; at: number; products: ServerProduct[] } | null = null;

export const clearShopifyCatalogueCache = (): void => {
  catalogueCache = null;
};

/**
 * Loads every published product from the Shopify Storefront API. Results are
 * cached briefly because every storefront page reads the catalogue.
 */
export const fetchShopifyProducts = async (): Promise<ServerProduct[]> => {
  const config = shopifyConfig();
  if (!config) return [];
  if (
    catalogueCache &&
    catalogueCache.domain === config.domain &&
    Date.now() - catalogueCache.at < catalogueTtlMs()
  ) {
    return catalogueCache.products;
  }

  try {
    const products: ServerProduct[] = [];
    const seen = new Set<string>();
    let after: string | null = null;
    for (let page = 0; page < 20; page += 1) {
      const data: ProductsQueryData = await shopifyGraphql<ProductsQueryData>(
        config,
        PRODUCTS_QUERY,
        {
          first: 250,
          after,
        },
      );
      for (const node of data.products?.nodes ?? []) {
        const mapped = mapShopifyProduct(node);
        if (!mapped || seen.has(mapped.id)) continue;
        seen.add(mapped.id);
        products.push(mapped);
      }
      const pageInfo = data.products?.pageInfo;
      if (!pageInfo?.hasNextPage || !pageInfo.endCursor) break;
      after = pageInfo.endCursor;
    }
    catalogueCache = { domain: config.domain, at: Date.now(), products };
    return products;
  } catch (error) {
    if (
      catalogueCache &&
      catalogueCache.domain === config.domain &&
      catalogueCache.products.length > 0
    ) {
      console.error("Shopify catalogue refresh failed; using cached catalogue", error);
      return catalogueCache.products;
    }
    throw error;
  }
};

/**
 * Finds the variant matching the selected options. Option names and values are
 * compared case-insensitively because they originate from customer input.
 */
export const matchShopifyVariant = (
  variants: ShopifyVariant[],
  options?: Record<string, string> | null,
): ShopifyVariant | null => {
  if (variants.length === 0) return null;
  const requested = Object.entries(options ?? {})
    .map(([name, value]) => [name.trim().toLowerCase(), value.trim().toLowerCase()] as const)
    .filter(([name, value]) => name.length > 0 && value.length > 0);
  if (requested.length === 0) {
    return variants.find((variant) => variant.availableForSale) ?? variants[0] ?? null;
  }
  return (
    variants.find((variant) => {
      const selected = new Map(
        variant.selectedOptions.map((option) => [
          option.name.trim().toLowerCase(),
          option.value.trim().toLowerCase(),
        ]),
      );
      return requested.every(([name, value]) => selected.get(name) === value);
    }) ?? null
  );
};

const fetchProductVariants = async (
  config: ShopifyConfig,
  handle: string,
): Promise<{ title: string; variants: ShopifyVariant[] } | null> => {
  const data = await shopifyGraphql<VariantsQueryData>(config, PRODUCT_VARIANTS_QUERY, { handle });
  if (!data.product) return null;
  return {
    title: data.product.title?.trim() || handle,
    variants: normalizeVariants(data.product.variants?.nodes),
  };
};

const validEmail = (value: string | undefined): string | undefined => {
  const email = value?.trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return undefined;
  return email;
};

/**
 * Resolves the local cart against live Shopify variants and creates a Shopify
 * cart. The returned checkoutUrl is Shopify's hosted checkout, which collects
 * delivery details and payment and manages the order afterwards.
 */
export const createShopifyCheckout = async (
  input: ShopifyCheckoutInput,
): Promise<ShopifyCheckoutResult> => {
  const config = shopifyConfig();
  if (!config) throw new ShopifyError("Shopify checkout is not configured.", "config");
  if (input.lines.length === 0) throw new ShopifyError("Your cart is empty.", "cart");

  const handles = [...new Set(input.lines.map((line) => line.productId))];
  const productsByHandle = new Map<string, { title: string; variants: ShopifyVariant[] }>();
  for (let index = 0; index < handles.length; index += 5) {
    const batch = handles.slice(index, index + 5);
    const results = await Promise.all(
      batch.map(async (handle) => [handle, await fetchProductVariants(config, handle)] as const),
    );
    for (const [handle, product] of results) {
      if (product) productsByHandle.set(handle, product);
    }
  }

  const merged = new Map<string, { merchandiseId: string; quantity: number }>();
  for (const line of input.lines) {
    const product = productsByHandle.get(line.productId);
    if (!product) {
      throw new ShopifyError(
        "An item in your cart is no longer available. Please remove it and try again.",
        "cart",
      );
    }
    const variant = matchShopifyVariant(product.variants, line.options);
    if (!variant) {
      throw new ShopifyError(
        "One of your selected product options is no longer available. Please choose the options again.",
        "cart",
      );
    }
    if (!variant.availableForSale) {
      throw new ShopifyError(
        `"${product.title}" is currently out of stock. Please update your cart to continue.`,
        "cart",
      );
    }
    const existing = merged.get(variant.id);
    if (existing) {
      existing.quantity += line.quantity;
      if (existing.quantity > 99) {
        throw new ShopifyError("You can order up to 99 units of a single item.", "cart");
      }
    } else {
      merged.set(variant.id, { merchandiseId: variant.id, quantity: line.quantity });
    }
  }

  const cartInput: Record<string, unknown> = {
    lines: [...merged.values()],
  };
  const email = validEmail(input.email);
  if (email) cartInput["buyerIdentity"] = { email };
  const note = input.note?.trim();
  if (note) cartInput["note"] = note.slice(0, 500);

  const data = await shopifyGraphql<CartCreateData>(config, CART_CREATE_MUTATION, {
    input: cartInput,
  });
  const result = data.cartCreate;
  const userErrors = result?.userErrors ?? [];
  if (userErrors.length > 0) {
    console.error(
      "Shopify cartCreate user errors",
      userErrors.map((entry) => entry.message ?? "Unknown error").join("; "),
    );
    throw new ShopifyError(
      "We could not prepare your Shopify checkout. Please review your cart and try again.",
      "cart",
    );
  }
  const checkoutUrl = result?.cart?.checkoutUrl?.trim();
  const cartId = result?.cart?.id?.trim();
  if (!checkoutUrl || !cartId) {
    console.error("Shopify cartCreate returned no checkout URL");
    throw new ShopifyError(UNAVAILABLE_MESSAGE, "unavailable");
  }
  return { checkoutUrl, cartId };
};
