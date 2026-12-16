/**
 * Focus6 (Focus Softnet ERP) integration — live stock & prices.
 *
 * This module currently covers the read path (Focus6 -> website). The write
 * path (website -> Focus6) and the ODBC bridge are specified in
 * docs/architecture.md; they plug into the same record shape.
 *
 * Environment (see .env.example):
 *   FOCUS6_API_URL        e.g. https://your-focus6-bridge-host   (required)
 *   FOCUS6_API_KEY        token / API key issued for the bridge   (required)
 *   FOCUS6_STOCK_PATH     endpoint path, default "/api/stock"
 *   FOCUS6_AUTH_HEADER    header name, default "Authorization"
 *   FOCUS6_AUTH_SCHEME    prefix, default "Bearer" (use "" for none)
 *   FOCUS6_CACHE_TTL_MS   how long stock responses are cached, default 60000
 *   FOCUS6_TIMEOUT_MS     per-request timeout, default 5000 (max 30000)
 *
 * When Focus6 is not configured the functions below return `null` and the site
 * falls back to its built-in catalogue (src/lib/shop-data.ts), so nothing
 * breaks. The service is never called from the browser.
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
  const url = process.env["FOCUS6_API_URL"]?.trim();
  const key = process.env["FOCUS6_API_KEY"]?.trim();
  if (!url || !key) return null;
  return {
    url: url.replace(/\/+$/, ""),
    key,
    path: process.env["FOCUS6_STOCK_PATH"]?.trim() || "/api/stock",
    header: process.env["FOCUS6_AUTH_HEADER"]?.trim() || "Authorization",
    scheme: process.env["FOCUS6_AUTH_SCHEME"]?.trim() ?? "Bearer",
  };
};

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

let cache: { at: number; records: Focus6StockRecord[] } | null = null;

export const clearFocus6Cache = () => {
  cache = null;
};

const cacheTtlMs = () => {
  const parsed = Number(process.env["FOCUS6_CACHE_TTL_MS"]);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 60_000;
};

const timeoutMs = () => {
  const parsed = Number(process.env["FOCUS6_TIMEOUT_MS"]);
  if (!Number.isFinite(parsed) || parsed <= 0) return 5_000;
  return Math.min(parsed, 30_000);
};

const MAX_ATTEMPTS = 2;

export const fetchFocus6Stock = async (): Promise<Focus6StockRecord[] | null> => {
  const config = focus6Config();
  if (!config) return null;

  if (cache && Date.now() - cache.at < cacheTtlMs()) return cache.records;

  const endpoint = `${config.url}${config.path}`;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(endpoint);
  } catch {
    throw new Error("FOCUS6_API_URL is not a valid URL");
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error("FOCUS6_API_URL must use http or https");
  }

  const headers: Record<string, string> = { Accept: "application/json" };
  headers[config.header] = config.scheme ? `${config.scheme} ${config.key}` : config.key;

  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(endpoint, {
        headers,
        signal: AbortSignal.timeout(timeoutMs()),
      });
      if (!response.ok) {
        throw new Error(`Focus6 stock request failed (${response.status} ${response.statusText})`);
      }
      const records = normalize(await response.json());
      cache = { at: Date.now(), records };
      return records;
    } catch (error) {
      lastError = error;
      if (attempt < MAX_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Focus6 stock request failed");
};
