/**
 * Focus6 (Focus Softnet ERP) integration — website pulls live stock & prices.
 *
 * The website never edits Focus6. It only *reads* current stock levels and
 * prices so the storefront never oversells. When Focus6 is not configured the
 * functions below return `null` and the site quietly falls back to its built-in
 * catalogue (see src/lib/shop-data.ts), so nothing breaks.
 *
 * To switch it on, set these in your .env (see .env.example):
 *   FOCUS6_API_URL    e.g. https://your-focus6-host            (required)
 *   FOCUS6_API_KEY    token / API key issued by Focus6          (required)
 *   FOCUS6_STOCK_PATH endpoint path, default "/api/stock"
 *   FOCUS6_AUTH_HEADER header name, default "Authorization"
 *   FOCUS6_AUTH_SCHEME prefix, default "Bearer" (use "" for none)
 *
 * IMPORTANT — this needs the exact details from your Focus6 vendor/IT:
 *   1. The stock endpoint URL and HTTP method.
 *   2. How it authenticates (API key, basic auth, OAuth token).
 *   3. The JSON shape it returns.
 * We accept the common shapes already (see `normalize`); if yours differs,
 * adjust the field names in `normalize` only — nothing else needs to change.
 */

export type Focus6StockRecord = {
  sku: string;
  /** Units available, or null when Focus6 does not expose a quantity. */
  stock: number | null;
  /** Selling price in major units (e.g. AED), or null to keep the website price. */
  price: number | null;
  currency: string | null;
};

type Focus6Config = {
  url: string;
  key: string;
  path: string;
  header: string;
  scheme: string;
};

export const focus6Config = (): Focus6Config | null => {
  const url = process.env?.["FOCUS6_API_URL"]?.trim();
  const key = process.env?.["FOCUS6_API_KEY"]?.trim();
  if (!url || !key) return null;
  return {
    url: url.replace(/\/+$/, ""),
    key,
    path: process.env?.["FOCUS6_STOCK_PATH"]?.trim() || "/api/stock",
    header: process.env?.["FOCUS6_AUTH_HEADER"]?.trim() || "Authorization",
    scheme: process.env?.["FOCUS6_AUTH_SCHEME"]?.trim() ?? "Bearer",
  };
};

export const isFocus6Configured = () => focus6Config() !== null;

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;

const pickString = (row: Record<string, unknown>, keys: string[]): string | null => {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
};

const pickNumber = (row: Record<string, unknown>, keys: string[]): number | null => {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
      return Number(value);
    }
  }
  return null;
};

const SKU_KEYS = ["sku", "SKU", "itemCode", "item_code", "code", "partNumber", "part_number"];
const STOCK_KEYS = ["stock", "qty", "quantity", "onHand", "on_hand", "available", "balance"];
const PRICE_KEYS = ["price", "unitPrice", "unit_price", "rate", "sellingPrice", "selling_price"];
const CURRENCY_KEYS = ["currency", "currencyCode", "currency_code"];

const normalize = (payload: unknown): Focus6StockRecord[] => {
  const root = asRecord(payload);
  const list =
    (Array.isArray(payload) && payload) ||
    (root && Array.isArray(root["data"]) && root["data"]) ||
    (root && Array.isArray(root["items"]) && root["items"]) ||
    (root && Array.isArray(root["results"]) && root["results"]) ||
    [];

  const records: Focus6StockRecord[] = [];
  for (const entry of list) {
    const row = asRecord(entry);
    if (!row) continue;
    const sku = pickString(row, SKU_KEYS);
    if (!sku) continue;
    records.push({
      sku,
      stock: pickNumber(row, STOCK_KEYS),
      price: pickNumber(row, PRICE_KEYS),
      currency: pickString(row, CURRENCY_KEYS),
    });
  }
  return records;
};

export const fetchFocus6Stock = async (): Promise<Focus6StockRecord[] | null> => {
  const config = focus6Config();
  if (!config) return null;

  const headers: Record<string, string> = { Accept: "application/json" };
  headers[config.header] = config.scheme ? `${config.scheme} ${config.key}` : config.key;

  const response = await fetch(`${config.url}${config.path}`, { headers });
  if (!response.ok) {
    throw new Error(`Focus6 stock request failed (${response.status} ${response.statusText})`);
  }

  return normalize(await response.json());
};
