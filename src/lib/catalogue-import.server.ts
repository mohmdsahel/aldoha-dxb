import { randomUUID } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import type { ProductOption, ProductSpec } from "./catalog-meta";
import { slugify } from "./catalog-meta";
import type {
  CatalogueImportError,
  CatalogueImportPreviewRow,
  CatalogueImportResult,
  ProductStatus,
} from "./catalogue-admin";
import { PRODUCT_STATUSES } from "./catalogue-admin";
import { getDb, nowIso, transaction, type Db } from "./db.server";
import { applyInventoryMovement } from "./inventory.server";

export const MAX_IMPORT_BYTES = 8 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 50_000;
const MAX_REPORTED_ERRORS = 500;
const PREVIEW_LIMIT = 50;

export class CatalogueImportFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogueImportFileError";
  }
}

type RawImportRow = { rowNumber: number; values: string[] };
type ParsedTable = { headers: string[]; rows: RawImportRow[] };

const decodeXml = (value: string): string =>
  value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

const decodeTextBytes = (bytes: Uint8Array): string => {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
};

const firstRecordSlice = (text: string): string => {
  let inQuotes = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (inQuotes && text[index + 1] === '"') index += 1;
      else inQuotes = !inQuotes;
    } else if (!inQuotes && (char === "\n" || char === "\r")) {
      return text.slice(0, index);
    }
  }
  return text;
};

const detectDelimiter = (text: string): string => {
  const candidateText = firstRecordSlice(text);
  let best = ",";
  let bestCount = -1;
  for (const delimiter of [",", ";", "\t"]) {
    let inQuotes = false;
    let count = 0;
    for (let index = 0; index < candidateText.length; index += 1) {
      const char = candidateText[index];
      if (char === '"') {
        if (inQuotes && candidateText[index + 1] === '"') index += 1;
        else inQuotes = !inQuotes;
      } else if (!inQuotes && char === delimiter) {
        count += 1;
      }
    }
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
};

const parseDelimitedRecords = (text: string, delimiter: string): string[][] => {
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let index = 0;

  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    records.push(row);
    row = [];
  };

  while (index < text.length) {
    const char = text[index]!;
    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
      } else {
        field += char;
      }
      index += 1;
      continue;
    }

    if (char === '"' && field.length === 0) {
      inQuotes = true;
    } else if (char === delimiter) {
      endField();
    } else if (char === "\n") {
      endRow();
    } else if (char === "\r") {
      if (text[index + 1] === "\n") index += 1;
      endRow();
    } else {
      field += char;
    }
    index += 1;
  }
  if (field.length > 0 || row.length > 0) endRow();
  return records;
};

const tableFromRecords = (records: string[][]): ParsedTable => {
  const nonEmpty = records
    .map((values, index) => ({ rowNumber: index + 1, values }))
    .filter((row) => row.values.some((value) => value.trim() !== ""));
  const headerRow = nonEmpty[0];
  if (!headerRow) throw new CatalogueImportFileError("The file is empty.");
  return {
    headers: headerRow.values.map((value) => value.trim()),
    rows: nonEmpty.slice(1),
  };
};

export const parseCsvTable = (text: string): ParsedTable => {
  const clean = text.replace(/^\ufeff/, "");
  if (!clean.trim()) throw new CatalogueImportFileError("The file is empty.");
  const delimiter = detectDelimiter(clean);
  return tableFromRecords(parseDelimitedRecords(clean, delimiter));
};

type ZipEntry = { name: string; method: number; compressedSize: number; offset: number };

const readZipEntries = (buffer: Buffer): Map<string, ZipEntry> => {
  let eocd = -1;
  const minPos = Math.max(0, buffer.length - 65_557);
  for (let index = buffer.length - 22; index >= minPos; index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) throw new CatalogueImportFileError("The XLSX workbook is not a valid ZIP archive.");
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (entryCount === 0xffff || centralOffset === 0xffffffff) {
    throw new CatalogueImportFileError("ZIP64 workbooks are not supported; save as standard XLSX or CSV.");
  }

  const entries = new Map<string, ZipEntry>();
  let cursor = centralOffset;
  for (let entry = 0; entry < entryCount; entry += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    entries.set(name, { name, method, compressedSize, offset: localOffset });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
};

const readZipText = (buffer: Buffer, entries: Map<string, ZipEntry>, name: string): string | null => {
  const entry = entries.get(name);
  if (!entry) return null;
  if (entry.offset + 30 > buffer.length || buffer.readUInt32LE(entry.offset) !== 0x04034b50) return null;
  const nameLength = buffer.readUInt16LE(entry.offset + 26);
  const extraLength = buffer.readUInt16LE(entry.offset + 28);
  const dataStart = entry.offset + 30 + nameLength + extraLength;
  const compressed = buffer.subarray(dataStart, dataStart + entry.compressedSize);
  let data: Buffer;
  if (entry.method === 0) data = Buffer.from(compressed);
  else if (entry.method === 8) data = inflateRawSync(compressed);
  else throw new CatalogueImportFileError("Unsupported compression in XLSX workbook.");
  return data.toString("utf8");
};

const attrValue = (attributes: string, name: string): string | null => {
  const match = attributes.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"));
  return match ? (match[1] ?? match[2] ?? null) : null;
};

const collectTextRuns = (xml: string): string => {
  let text = "";
  const regex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml))) text += decodeXml(match[1] ?? "");
  return text;
};

const columnIndexFromRef = (ref: string): number => {
  const letters = ref.toUpperCase().replace(/[^A-Z]/g, "");
  let index = 0;
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
};

export const parseXlsxTable = (input: Uint8Array): ParsedTable => {
  const buffer = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const entries = readZipEntries(buffer);
  const sharedXml = readZipText(buffer, entries, "xl/sharedStrings.xml") ?? "";
  const sharedStrings: string[] = [];
  const sharedRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let sharedMatch: RegExpExecArray | null;
  while ((sharedMatch = sharedRegex.exec(sharedXml))) {
    sharedStrings.push(collectTextRuns(sharedMatch[1] ?? ""));
  }

  let sheetPath: string | null = null;
  const workbook = readZipText(buffer, entries, "xl/workbook.xml");
  const rels = readZipText(buffer, entries, "xl/_rels/workbook.xml.rels");
  if (workbook && rels) {
    const sheetTag = workbook.match(/<sheet\b[^>]*>/)?.[0] ?? "";
    const relId = sheetTag ? (attrValue(sheetTag, "r:id") ?? attrValue(sheetTag, "id")) : null;
    if (relId) {
      const relRegex = /<Relationship\b[^>]*>/gi;
      let relMatch: RegExpExecArray | null;
      while ((relMatch = relRegex.exec(rels))) {
        const tag = relMatch[0];
        if (attrValue(tag, "Id") === relId) {
          const target = attrValue(tag, "Target");
          if (target) {
            const clean = target.replace(/^\/+/, "");
            sheetPath = clean.startsWith("xl/") ? clean : `xl/${clean.replace(/^\.\//, "")}`;
          }
          break;
        }
      }
    }
  }
  if (!sheetPath || !entries.has(sheetPath)) {
    sheetPath =
      [...entries.keys()]
        .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))[0] ?? null;
  }
  if (!sheetPath) throw new CatalogueImportFileError("No worksheet found in the XLSX workbook.");
  const sheetXml = readZipText(buffer, entries, sheetPath);
  if (!sheetXml) throw new CatalogueImportFileError("Could not read the first worksheet in the XLSX workbook.");

  const rows: RawImportRow[] = [];
  const rowRegex = /<row\b([^>]*)>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;
  let fallbackRowNumber = 0;
  while ((rowMatch = rowRegex.exec(sheetXml))) {
    fallbackRowNumber += 1;
    const rowAttrs = rowMatch[1] ?? "";
    const rowNumber = Number(attrValue(rowAttrs, "r") ?? fallbackRowNumber);
    const values: string[] = [];
    const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch: RegExpExecArray | null;
    let fallbackColumn = 0;
    while ((cellMatch = cellRegex.exec(rowMatch[2] ?? ""))) {
      const cellAttrs = cellMatch[1] ?? "";
      const body = cellMatch[2] ?? "";
      const ref = attrValue(cellAttrs, "r");
      const column = ref ? columnIndexFromRef(ref) : fallbackColumn;
      fallbackColumn = column + 1;
      const type = attrValue(cellAttrs, "t") ?? "n";
      let value = "";
      if (type === "inlineStr") {
        value = collectTextRuns(body);
      } else {
        const raw = decodeXml(body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1] ?? "");
        if (type === "s") value = sharedStrings[Number(raw)] ?? "";
        else if (type === "b") value = raw === "1" ? "TRUE" : raw === "0" ? "FALSE" : raw;
        else if (type === "n" || type === "str") {
          if (type === "n" && raw.trim() !== "" && Number.isFinite(Number(raw))) {
            value = String(Number(raw));
          } else value = raw;
        } else value = raw;
      }
      while (values.length <= column) values.push("");
      values[column] = value;
    }
    rows.push({ rowNumber: Number.isFinite(rowNumber) ? rowNumber : fallbackRowNumber, values });
  }

  const nonEmpty = rows.filter((row) => row.values.some((value) => value.trim() !== ""));
  const headerRow = nonEmpty[0];
  if (!headerRow) throw new CatalogueImportFileError("The workbook is empty.");
  return {
    headers: headerRow.values.map((value) => value.trim()),
    rows: nonEmpty.slice(1),
  };
};

export const parseCatalogueFile = (input: {
  bytes: Uint8Array;
  filename: string;
}): ParsedTable => {
  if (input.bytes.byteLength === 0) throw new CatalogueImportFileError("The selected file is empty.");
  if (input.bytes.byteLength > MAX_IMPORT_BYTES) {
    throw new CatalogueImportFileError("Import files must be 8 MB or smaller.");
  }
  const lower = input.filename.toLowerCase();
  const isZip =
    input.bytes.length >= 4 &&
    input.bytes[0] === 0x50 &&
    input.bytes[1] === 0x4b &&
    input.bytes[2] === 0x03 &&
    input.bytes[3] === 0x04;
  if (lower.endsWith(".xls") && !lower.endsWith(".xlsx")) {
    throw new CatalogueImportFileError(
      "Legacy .xls workbooks are not supported. Save the sheet as .xlsx or CSV and try again.",
    );
  }
  if (lower.endsWith(".xlsx") || isZip) {
    if (!isZip) throw new CatalogueImportFileError("The .xlsx file is not a valid workbook.");
    const table = parseXlsxTable(input.bytes);
    if (table.rows.length > MAX_IMPORT_ROWS) {
      throw new CatalogueImportFileError(`Imports are limited to ${MAX_IMPORT_ROWS.toLocaleString("en-AE")} rows.`);
    }
    return table;
  }
  if (lower.endsWith(".csv") || lower.endsWith(".tsv")) {
    const table = parseCsvTable(decodeTextBytes(input.bytes));
    if (table.rows.length > MAX_IMPORT_ROWS) {
      throw new CatalogueImportFileError(`Imports are limited to ${MAX_IMPORT_ROWS.toLocaleString("en-AE")} rows.`);
    }
    return table;
  }
  throw new CatalogueImportFileError("Upload a .csv, .tsv or .xlsx file.");
};

const COLUMN_ALIASES: Record<string, string[]> = {
  sku: ["sku", "sku code", "item code", "product code", "code", "stock code", "part number", "part no", "reference"],
  name: ["name", "product name", "product", "item name", "title", "item"],
  category: ["category", "category name", "category title", "group", "type", "product type"],
  price: ["price", "retail price", "unit price", "selling price", "sale price", "price aed", "amount"],
  stock: ["stock", "quantity", "qty", "stock qty", "stock quantity", "on hand", "onhand", "balance", "available qty"],
  description: ["description", "details", "product description", "long description", "item description"],
  image: ["image", "image url", "image path", "photo", "picture"],
  options: ["options", "variants"],
  specs: ["specs", "specifications"],
  status: ["status", "product status"],
  slug: ["slug", "url slug", "handle"],
  currency: ["currency"],
};

type ColumnKey = keyof typeof COLUMN_ALIASES;
type ColumnMap = Partial<Record<ColumnKey, number>>;

const normalizeHeader = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const resolveColumns = (headers: string[]): ColumnMap => {
  const lookup = new Map<string, number>();
  headers.forEach((header, index) => {
    const normalized = normalizeHeader(header);
    if (normalized && !lookup.has(normalized)) lookup.set(normalized, index);
  });
  const columns: ColumnMap = {};
  for (const [key, aliases] of Object.entries(COLUMN_ALIASES)) {
    for (const alias of aliases) {
      const found = lookup.get(normalizeHeader(alias));
      if (found !== undefined) {
        columns[key as ColumnKey] = found;
        break;
      }
    }
  }
  if (columns["name"] === undefined && columns["description"] !== undefined) {
    columns["name"] = columns["description"];
    delete columns["description"];
  }
  const missing = (["sku", "name", "category", "price"] as const)
    .filter((key) => columns[key] === undefined)
    .map((key) => key.toUpperCase());
  if (missing.length > 0) {
    throw new CatalogueImportFileError(
      `Missing required column${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}. Required headers are SKU, Name, Category and Price (Stock is optional).`,
    );
  }
  return columns;
};

const cell = (row: RawImportRow, index: number | undefined): string =>
  index === undefined ? "" : (row.values[index] ?? "").trim();

type CategoryRef = { slug: string; title: string; blurb: string; image: string; sortOrder: number };
type ExistingProduct = {
  id: string;
  sku: string;
  slug: string;
  name: string;
  categorySlug: string;
  description: string;
  priceMinor: number;
  currency: string;
  image: string;
  options: ProductOption[];
  specs: ProductSpec[];
  status: ProductStatus;
  quantity: number;
  reserved: number;
};

type PlannedRow = {
  rowNumber: number;
  existing: ExistingProduct | null;
  sku: string;
  name: string;
  slug: string;
  categorySlug: string;
  categoryTitle: string;
  description: string;
  priceMinor: number;
  currency: string;
  image: string;
  options: ProductOption[];
  specs: ProductSpec[];
  status: ProductStatus;
  targetStock: number | null;
  stockDelta: number;
  action: "create" | "update" | "unchanged";
  newCategory: CategoryRef | null;
};

type PreparedImport = {
  result: CatalogueImportResult;
  rows: PlannedRow[];
  categoriesToCreate: CategoryRef[];
};

const parseStoredArray = <T>(raw: string): T[] => {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
};

const validateOptionsJson = (raw: string): { options: ProductOption[] } | { error: string } => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: "Options must be valid JSON, for example [{\"name\":\"Colour\",\"values\":[\"Black\"]}]." };
  }
  if (!Array.isArray(parsed)) return { error: "Options must be a JSON array." };
  if (parsed.length > 20) return { error: "Options cannot have more than 20 entries." };
  const options: ProductOption[] = [];
  const names = new Set<string>();
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") return { error: "Each option must have a name and values." };
    const record = entry as Record<string, unknown>;
    const name = typeof record["name"] === "string" ? record["name"].trim() : "";
    const rawValues = record["values"];
    if (!name || name.length > 60) return { error: "Each option name must be 1–60 characters." };
    if (names.has(name.toLowerCase())) return { error: `Duplicate option name "${name}".` };
    names.add(name.toLowerCase());
    if (!Array.isArray(rawValues) || rawValues.length === 0 || rawValues.length > 30) {
      return { error: `Option "${name}" needs 1–30 values.` };
    }
    const values: string[] = [];
    for (const value of rawValues) {
      if (typeof value !== "string" || !value.trim() || value.trim().length > 80) {
        return { error: `Option "${name}" values must be non-empty strings up to 80 characters.` };
      }
      const trimmed = value.trim();
      if (!values.includes(trimmed)) values.push(trimmed);
    }
    options.push({ name, values });
  }
  return { options };
};

const validateSpecsJson = (raw: string): { specs: ProductSpec[] } | { error: string } => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: "Specs must be valid JSON, for example [{\"label\":\"Finish\",\"value\":\"Black\"}]." };
  }
  if (!Array.isArray(parsed)) return { error: "Specs must be a JSON array." };
  if (parsed.length > 40) return { error: "Specs cannot have more than 40 entries." };
  const specs: ProductSpec[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") return { error: "Each spec must have a label and value." };
    const record = entry as Record<string, unknown>;
    const label = typeof record["label"] === "string" ? record["label"].trim() : "";
    const value = typeof record["value"] === "string" ? record["value"].trim() : "";
    if (!label || label.length > 60) return { error: "Each spec label must be 1–60 characters." };
    if (!value || value.length > 200) return { error: "Each spec value must be 1–200 characters." };
    specs.push({ label, value });
  }
  return { specs };
};

const validateImagePath = (value: string): string | null => {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^https:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:" || parsed.href.length > 600) {
        return "Image URL must be a valid https URL.";
      }
      return null;
    } catch {
      return "Image URL is not valid.";
    }
  }
  if (
    !/^\/[A-Za-z0-9][A-Za-z0-9._/-]{0,299}$/.test(trimmed) ||
    trimmed.includes("//") ||
    trimmed.includes("..") ||
    trimmed.endsWith("/")
  ) {
    return "Image must be a local path starting with / (for example /uploads/catalogue/photo.jpg) or an https URL.";
  }
  return null;
};

const parsePriceMinor = (raw: string): { value: number } | { error: string } => {
  const normalized = raw.replace(/,/g, "").replace(/^\s*aed\s*/i, "").trim();
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(normalized)) {
    return { error: "Price must be a non-negative AED amount with up to 2 decimal places." };
  }
  const [whole = "0", fraction = ""] = normalized.split(".");
  const minor = Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
  if (!Number.isFinite(minor) || minor > 1_000_000_000) {
    return { error: "Price cannot exceed AED 10,000,000." };
  }
  return { value: minor };
};

const opaqueProductId = (sku: string): string => {
  const fnv1a = (value: string, seed: number): number => {
    let hash = seed >>> 0;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  };
  return `p${fnv1a(sku, 0x811c9dc5).toString(36)}${fnv1a(sku, 0x9e3779b9).toString(36)}`;
};

const allocateProductId = async (
  db: Db,
  sku: string,
  reserved: Set<string>,
): Promise<string> => {
  const base = opaqueProductId(sku);
  let candidate = base;
  let suffix = 1;
  for (;;) {
    if (!reserved.has(candidate)) {
      const exists = await db
        .prepare("SELECT 1 AS found FROM products WHERE id = ?")
        .get<{ found: number }>(candidate);
      if (!exists) break;
    }
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  reserved.add(candidate);
  return candidate;
};

const uniqueSlug = (base: string, taken: Set<string>): string => {
  const seed = base || "product";
  let candidate = seed.slice(0, 150);
  let suffix = 2;
  while (taken.has(candidate)) {
    candidate = `${seed.slice(0, 140)}-${suffix}`;
    suffix += 1;
  }
  taken.add(candidate);
  return candidate;
};

const loadExistingProducts = async (db: Db): Promise<Map<string, ExistingProduct>> => {
  const rows = await db
    .prepare(
      `SELECT p.*, COALESCE(l.quantity, 0) AS quantity, COALESCE(l.reserved, 0) AS reserved
       FROM products p
       LEFT JOIN inventory_levels l ON l.product_id = p.id AND l.warehouse = 'main'`,
    )
    .all<Record<string, unknown>>();
  const map = new Map<string, ExistingProduct>();
  for (const row of rows) {
    const rawStatus = String(row["status"] ?? "active");
    const status: ProductStatus = (PRODUCT_STATUSES as readonly string[]).includes(rawStatus)
      ? (rawStatus as ProductStatus)
      : "active";
    const product: ExistingProduct = {
      id: String(row["id"]),
      sku: String(row["sku"]),
      slug: String(row["slug"]),
      name: String(row["name"]),
      categorySlug: String(row["category_slug"]),
      description: String(row["description"] ?? ""),
      priceMinor: Number(row["price_minor"]),
      currency: String(row["currency"] ?? "AED"),
      image: String(row["image"] ?? ""),
      options: parseStoredArray<ProductOption>(String(row["options"] ?? "[]")),
      specs: parseStoredArray<ProductSpec>(String(row["specs"] ?? "[]")),
      status,
      quantity: Number(row["quantity"] ?? 0),
      reserved: Number(row["reserved"] ?? 0),
    };
    map.set(product.sku.toUpperCase(), product);
  }
  return map;
};

const loadCategories = async (db: Db): Promise<CategoryRef[]> => {
  const rows = await db
    .prepare(
      "SELECT slug, title, blurb, image, sort_order FROM categories ORDER BY sort_order ASC, title ASC",
    )
    .all<Record<string, unknown>>();
  return rows.map((row) => ({
    slug: String(row["slug"]),
    title: String(row["title"]),
    blurb: String(row["blurb"] ?? ""),
    image: String(row["image"] ?? ""),
    sortOrder: Number(row["sort_order"] ?? 0),
  }));
};

const prepareImport = async (
  db: Db,
  parsed: ParsedTable,
  options: { createMissingCategories: boolean; mode: "validate" | "apply"; filename: string },
): Promise<PreparedImport> => {
  const columns = resolveColumns(parsed.headers);
  const existingProducts = await loadExistingProducts(db);
  const existingCategories = await loadCategories(db);
  const categoryBySlug = new Map(existingCategories.map((category) => [category.slug, category]));
  const categoryByTitle = new Map(
    existingCategories.map((category) => [category.title.trim().toLowerCase(), category]),
  );
  const takenCategorySlugs = new Set(existingCategories.map((category) => category.slug));
  const newCategories = new Map<string, CategoryRef>();
  let nextCategorySort =
    existingCategories.reduce((max, category) => Math.max(max, category.sortOrder), -1) + 1;

  const slugOwners = new Map<string, string>();
  const takenProductSlugs = new Set<string>();
  for (const product of existingProducts.values()) {
    slugOwners.set(product.slug.toLowerCase(), product.id);
    takenProductSlugs.add(product.slug.toLowerCase());
  }

  const seenSkus = new Map<string, number>();
  const errors: CatalogueImportError[] = [];
  let errorCount = 0;
  const planned: PlannedRow[] = [];

  const addError = (rowNumber: number, sku: string, field: string, message: string) => {
    errorCount += 1;
    if (errors.length < MAX_REPORTED_ERRORS) errors.push({ rowNumber, sku, field, message });
  };

  const resolveCategory = (
    raw: string,
    existing: ExistingProduct | null,
  ): { category: CategoryRef; created: boolean } | { error: string } => {
    if (!raw) {
      if (!existing) return { error: "Category is required." };
      const current =
        categoryBySlug.get(existing.categorySlug) ?? {
          slug: existing.categorySlug,
          title: existing.categorySlug,
          blurb: "",
          image: "",
          sortOrder: nextCategorySort,
        };
      return { category: current, created: false };
    }
    const normalized = raw.trim();
    const bySlug = categoryBySlug.get(normalized.toLowerCase());
    if (bySlug) return { category: bySlug, created: false };
    const byTitle = categoryByTitle.get(normalized.toLowerCase());
    if (byTitle) return { category: byTitle, created: false };
    if (!options.createMissingCategories) {
      return {
        error: `Category "${normalized}" was not found. Add it under Categories or enable "Create missing categories".`,
      };
    }
    if (normalized.length < 2 || normalized.length > 120) {
      return { error: "New category names must be 2–120 characters." };
    }
    const baseSlug = slugify(normalized) || "category";
    let slug = baseSlug;
    let suffix = 2;
    while (takenCategorySlugs.has(slug)) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }
    takenCategorySlugs.add(slug);
    const category: CategoryRef = {
      slug,
      title: normalized,
      blurb: "",
      image: "",
      sortOrder: nextCategorySort,
    };
    nextCategorySort += 1;
    newCategories.set(slug, category);
    categoryBySlug.set(slug, category);
    categoryByTitle.set(normalized.toLowerCase(), category);
    return { category, created: true };
  };

  for (const row of parsed.rows) {
    const rawSku = cell(row, columns["sku"]);
    const displaySku = rawSku.toUpperCase().slice(0, 64);
    const rowErrors: Array<{ field: string; message: string }> = [];
    const addRowError = (field: string, message: string) => rowErrors.push({ field, message });

    const sku = displaySku;
    if (!rawSku) addRowError("SKU", "SKU is required.");
    else if (!/^[A-Z0-9][A-Z0-9._-]{0,63}$/.test(sku)) {
      addRowError("SKU", "SKU may only contain letters, numbers, dots, dashes and underscores (max 64).");
    } else {
      const firstRow = seenSkus.get(sku);
      if (firstRow !== undefined) {
        addRowError("SKU", `Duplicate SKU in file (first seen on row ${firstRow}).`);
      } else {
        seenSkus.set(sku, row.rowNumber);
      }
    }

    const existing = sku ? (existingProducts.get(sku) ?? null) : null;

    const nameRaw = cell(row, columns["name"]);
    const name = nameRaw.replace(/\s+/g, " ").trim();
    if (!name) addRowError("Name", "Product name is required.");
    else if (name.length < 2 || name.length > 200) addRowError("Name", "Product name must be 2–200 characters.");

    const categoryRaw = cell(row, columns["category"]);
    let category: CategoryRef | null = null;
    if (!sku || !/^[A-Z0-9][A-Z0-9._-]{0,63}$/.test(sku)) {
      // Skip category creation for invalid SKUs to avoid side effects from unusable rows.
      if (categoryRaw) {
        category = categoryBySlug.get(categoryRaw.toLowerCase()) ?? categoryByTitle.get(categoryRaw.toLowerCase()) ?? null;
      }
    } else {
      const resolved = resolveCategory(categoryRaw, existing);
      if ("error" in resolved) addRowError("Category", resolved.error);
      else category = resolved.category;
    }

    let priceMinor = existing?.priceMinor ?? 0;
    const priceRaw = cell(row, columns["price"]);
    if (!priceRaw) {
      if (!existing) addRowError("Price", "Price is required.");
    } else {
      const parsedPrice = parsePriceMinor(priceRaw);
      if ("error" in parsedPrice) addRowError("Price", parsedPrice.error);
      else priceMinor = parsedPrice.value;
    }

    let targetStock: number | null = existing ? existing.quantity : 0;
    const stockRaw = cell(row, columns["stock"]);
    if (stockRaw) {
      const normalizedStock = stockRaw.replace(/,/g, "").trim();
      if (!/^\d{1,9}$/.test(normalizedStock)) {
        addRowError("Stock", "Stock must be a whole number of zero or more.");
      } else {
        const parsedStock = Number(normalizedStock);
        if (parsedStock > 10_000_000) addRowError("Stock", "Stock cannot exceed 10,000,000.");
        else {
          targetStock = parsedStock;
          if (existing && parsedStock < existing.reserved) {
            addRowError(
              "Stock",
              `Stock ${parsedStock} is below the ${existing.reserved} unit(s) reserved for pending checkouts.`,
            );
          }
        }
      }
    }
    const stockDelta = existing ? (targetStock ?? existing.quantity) - existing.quantity : (targetStock ?? 0);

    let status: ProductStatus = existing?.status ?? "active";
    const statusRaw = cell(row, columns["status"]).toLowerCase();
    if (statusRaw) {
      if (!(PRODUCT_STATUSES as readonly string[]).includes(statusRaw)) {
        addRowError("Status", "Status must be active, draft or archived.");
      } else status = statusRaw as ProductStatus;
    }

    let slug = existing?.slug ?? "";
    const slugRaw = cell(row, columns["slug"]).toLowerCase();
    if (slugRaw) {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slugRaw) || slugRaw.length > 160) {
        addRowError("Slug", "Slug may only contain lowercase letters, numbers and single dashes (max 160).");
      } else if (existing) {
        if (slugRaw !== existing.slug) {
          const owner = slugOwners.get(slugRaw);
          if (owner && owner !== existing.id) addRowError("Slug", `Slug "${slugRaw}" is already used by another product.`);
        }
        slug = slugRaw;
      } else {
        if (slugOwners.has(slugRaw)) addRowError("Slug", `Slug "${slugRaw}" is already used by another product.`);
        slug = slugRaw;
      }
    } else if (existing) {
      slug = existing.slug;
    }

    const categoryTitle = category?.title ?? existing?.categorySlug ?? "";
    let description = existing?.description ?? "";
    const descriptionRaw = cell(row, columns["description"]);
    if (descriptionRaw) {
      if (descriptionRaw.length > 4000) addRowError("Description", "Description cannot exceed 4,000 characters.");
      else description = descriptionRaw;
    } else if (!existing) {
      const blurb = category?.blurb?.trim() || `Shop ${categoryTitle || "our"} accessories from Al Doha General Trading.`;
      description = `${blurb} Confirm vehicle fitment for your vehicle before ordering.`;
    }

    let image = existing?.image ?? (category?.image || "/light1.png");
    const imageRaw = cell(row, columns["image"]);
    if (imageRaw) {
      const imageError = validateImagePath(imageRaw);
      if (imageError) addRowError("Image", imageError);
      else image = imageRaw;
    }

    let options = existing?.options ?? [];
    const optionsRaw = cell(row, columns["options"]);
    if (optionsRaw) {
      const parsedOptions = validateOptionsJson(optionsRaw);
      if ("error" in parsedOptions) addRowError("Options", parsedOptions.error);
      else options = parsedOptions.options;
    }

    let specs = existing?.specs ?? [];
    const specsRaw = cell(row, columns["specs"]);
    if (specsRaw) {
      const parsedSpecs = validateSpecsJson(specsRaw);
      if ("error" in parsedSpecs) addRowError("Specs", parsedSpecs.error);
      else specs = parsedSpecs.specs;
    }

    let currency = existing?.currency ?? "AED";
    const currencyRaw = cell(row, columns["currency"]).toUpperCase();
    if (currencyRaw) {
      if (!/^[A-Z]{3}$/.test(currencyRaw)) addRowError("Currency", "Currency must be a 3-letter code such as AED.");
      else currency = currencyRaw;
    }

    if (rowErrors.length > 0) {
      for (const error of rowErrors) addError(row.rowNumber, displaySku, error.field, error.message);
      continue;
    }
    if (!category) continue;

    if (!slug) slug = uniqueSlug(slugify(name), takenProductSlugs);
    else if (existing) {
      if (slug !== existing.slug) {
        slugOwners.delete(existing.slug);
        slugOwners.set(slug, existing.id);
        takenProductSlugs.add(slug);
      }
    } else {
      if (takenProductSlugs.has(slug) || slugOwners.has(slug)) {
        addError(row.rowNumber, displaySku, "Slug", `Slug "${slug}" is already used by another product.`);
        continue;
      }
      takenProductSlugs.add(slug);
      slugOwners.set(slug, "");
    }

    const metadataChanged =
      !existing ||
      existing.name !== name ||
      existing.slug !== slug ||
      existing.categorySlug !== category.slug ||
      existing.description !== description ||
      existing.priceMinor !== priceMinor ||
      existing.currency !== currency ||
      existing.image !== image ||
      JSON.stringify(existing.options) !== JSON.stringify(options) ||
      JSON.stringify(existing.specs) !== JSON.stringify(specs) ||
      existing.status !== status;
    const action: PlannedRow["action"] = !existing
      ? "create"
      : metadataChanged || stockDelta !== 0
        ? "update"
        : "unchanged";

    const isNewCategory = newCategories.has(category.slug);
    planned.push({
      rowNumber: row.rowNumber,
      existing,
      sku,
      name,
      slug,
      categorySlug: category.slug,
      categoryTitle: category.title,
      description,
      priceMinor,
      currency,
      image,
      options,
      specs,
      status,
      targetStock,
      stockDelta,
      action,
      newCategory: isNewCategory ? category : null,
    });
  }

  const usedCategorySlugs = new Set(planned.map((row) => row.categorySlug));
  const categoriesToCreate = [...newCategories.values()]
    .filter((category) => usedCategorySlugs.has(category.slug))
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const preview: CatalogueImportPreviewRow[] = planned.slice(0, PREVIEW_LIMIT).map((row) => ({
    rowNumber: row.rowNumber,
    sku: row.sku,
    name: row.name,
    action: row.action,
    categorySlug: row.categorySlug,
    categoryTitle: row.categoryTitle,
    priceMinor: row.priceMinor,
    stock: row.targetStock,
    stockDelta: row.stockDelta,
    status: row.status,
  }));

  const createCount = planned.filter((row) => row.action === "create").length;
  const updateCount = planned.filter((row) => row.action === "update").length;
  const unchangedCount = planned.filter((row) => row.action === "unchanged").length;
  const stockAdjustmentCount = planned.filter((row) =>
    row.existing ? row.stockDelta !== 0 : (row.targetStock ?? 0) > 0,
  ).length;

  return {
    result: {
      mode: options.mode,
      filename: options.filename,
      totalRows: parsed.rows.length,
      validRows: planned.length,
      createCount,
      updateCount,
      unchangedCount,
      stockAdjustmentCount,
      errorCount,
      errors,
      categoriesToCreate: categoriesToCreate.map((category) => ({
        slug: category.slug,
        title: category.title,
      })),
      preview,
      applied: false,
      importId: null,
    },
    rows: planned,
    categoriesToCreate,
  };
};

const writeAudit = async (
  db: Db,
  actor: string,
  action: string,
  entityId: string,
  details: Record<string, unknown>,
): Promise<void> => {
  await db
    .prepare(
      `INSERT INTO audit_logs (id, actor, action, entity, entity_id, details, created_at)
       VALUES (?, ?, ?, 'catalogue_import', ?, ?, ?)`,
    )
    .run(randomUUID(), actor, action, entityId, JSON.stringify(details), nowIso());
};

export const runCatalogueImport = async (input: {
  bytes: Uint8Array;
  filename: string;
  mode: "validate" | "apply";
  createMissingCategories?: boolean | undefined;
  actor?: string | undefined;
}): Promise<CatalogueImportResult> => {
  const parsed = parseCatalogueFile({ bytes: input.bytes, filename: input.filename });
  const filename = input.filename.replace(/[\\/]/g, "/").split("/").pop()?.slice(0, 200) || "import";
  const createMissingCategories = input.createMissingCategories === true;
  const actor = input.actor?.trim() || "system";
  const db = getDb();

  if (input.mode === "validate") {
    return (
      await prepareImport(db, parsed, {
        createMissingCategories,
        mode: "validate",
        filename,
      })
    ).result;
  }

  return transaction(db, async () => {
    const prepared = await prepareImport(db, parsed, {
      createMissingCategories,
      mode: "apply",
      filename,
    });
    if (prepared.result.errorCount > 0) return prepared.result;

    const now = nowIso();
    const importId = randomUUID();
    const reservedIds = new Set(
      (await db.prepare("SELECT id FROM products").all<{ id: string }>()).map((row) => row.id),
    );

    for (const category of prepared.categoriesToCreate) {
      await db.prepare(
        `INSERT INTO categories (slug, title, blurb, image, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        category.slug,
        category.title,
        category.blurb,
        category.image,
        category.sortOrder,
        now,
        now,
      );
    }

    let productsCreated = 0;
    let productsUpdated = 0;
    let stockMovements = 0;

    for (const row of prepared.rows) {
      if (!row.existing) {
        const productId = await allocateProductId(db, row.sku, reservedIds);
        await db.prepare(
          `INSERT INTO products
            (id, sku, slug, name, category_slug, description, price_minor, currency, image, options, specs, rating, reviews, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
        ).run(
          productId,
          row.sku,
          row.slug,
          row.name,
          row.categorySlug,
          row.description,
          row.priceMinor,
          row.currency,
          row.image,
          JSON.stringify(row.options),
          JSON.stringify(row.specs),
          row.status,
          now,
          now,
        );
        const initialStock = row.targetStock ?? 0;
        if (initialStock > 0) {
          await applyInventoryMovement(db, {
            productId,
            sku: row.sku,
            delta: initialStock,
            reason: "catalogue_import",
            referenceType: "catalogue_import",
            referenceId: importId,
            actor,
            idempotencyKey: `import:${importId}:stock:${row.sku}`,
          });
          stockMovements += 1;
        } else {
          await db
            .prepare(
              `INSERT INTO inventory_levels (product_id, warehouse, sku, quantity, reserved, updated_at)
               VALUES (?, 'main', ?, 0, 0, ?)`,
            )
            .run(productId, row.sku, now);
        }
        productsCreated += 1;
        continue;
      }

      if (row.action === "unchanged") continue;
      await db.prepare(
        `UPDATE products
         SET slug = ?, name = ?, category_slug = ?, description = ?, price_minor = ?, currency = ?,
             image = ?, options = ?, specs = ?, status = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        row.slug,
        row.name,
        row.categorySlug,
        row.description,
        row.priceMinor,
        row.currency,
        row.image,
        JSON.stringify(row.options),
        JSON.stringify(row.specs),
        row.status,
        now,
        row.existing.id,
      );
      productsUpdated += 1;
      if (row.stockDelta !== 0) {
        await applyInventoryMovement(db, {
          productId: row.existing.id,
          sku: row.existing.sku,
          delta: row.stockDelta,
          reason: "catalogue_import",
          referenceType: "catalogue_import",
          referenceId: importId,
          actor,
          idempotencyKey: `import:${importId}:stock:${row.sku}`,
        });
        stockMovements += 1;
      }
    }

    const result: CatalogueImportResult = {
      ...prepared.result,
      applied: true,
      importId,
      stockAdjustmentCount: stockMovements,
    };
    await writeAudit(db, actor, "catalogue.import.applied", importId, {
      filename,
      totalRows: result.totalRows,
      productsCreated,
      productsUpdated,
      unchanged: result.unchangedCount,
      stockMovements,
      categoriesCreated: prepared.categoriesToCreate.length,
    });
    return result;
  });
};
