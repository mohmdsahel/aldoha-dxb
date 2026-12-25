import { randomUUID } from "node:crypto";
import type { ProductOption, ProductSpec } from "./catalog-meta";
import { slugify } from "./catalog-meta";
import type {
  AdminCategory,
  AdminProduct,
  AdminProductListResult,
  ProductStatus,
} from "./catalogue-admin";
import { PRODUCT_STATUSES } from "./catalogue-admin";
import { getDb, nowIso, transaction, type Db } from "./db.server";
import { applyInventoryMovement } from "./inventory.server";

const PRODUCT_STATUS_SET = new Set<string>(PRODUCT_STATUSES);

const parseStoredArray = <T>(raw: string): T[] => {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
};

const productStatus = (value: unknown): ProductStatus =>
  typeof value === "string" && PRODUCT_STATUS_SET.has(value) ? (value as ProductStatus) : "active";

const toAdminProduct = (row: Record<string, unknown>): AdminProduct => {
  const quantity = Number(row["quantity"] ?? 0);
  const reserved = Number(row["reserved"] ?? 0);
  return {
    id: String(row["id"]),
    sku: String(row["sku"]),
    slug: String(row["slug"]),
    name: String(row["name"]),
    categorySlug: String(row["category_slug"]),
    categoryTitle: String(row["category_title"] ?? row["category_slug"]),
    description: String(row["description"] ?? ""),
    priceMinor: Number(row["price_minor"]),
    currency: String(row["currency"] ?? "AED"),
    image: String(row["image"] ?? ""),
    options: parseStoredArray<ProductOption>(String(row["options"] ?? "[]")),
    specs: parseStoredArray<ProductSpec>(String(row["specs"] ?? "[]")),
    status: productStatus(row["status"]),
    quantity,
    reserved,
    available: quantity - reserved,
    createdAt: String(row["created_at"]),
    updatedAt: String(row["updated_at"]),
  };
};

const SELECT_PRODUCT = `
  SELECT p.*, c.title AS category_title,
         COALESCE(l.quantity, 0) AS quantity, COALESCE(l.reserved, 0) AS reserved
  FROM products p
  LEFT JOIN categories c ON c.slug = p.category_slug
  LEFT JOIN inventory_levels l ON l.product_id = p.id AND l.warehouse = 'main'
`;

const getProductRow = async (
  db: Db,
  id: string,
): Promise<Record<string, unknown> | undefined> =>
  await db.prepare(`${SELECT_PRODUCT} WHERE p.id = ?`).get<Record<string, unknown>>(id);

const listCategoryRows = async (db: Db): Promise<AdminCategory[]> => {
  const rows = await db
    .prepare(
      `SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_slug = c.slug) AS product_count
       FROM categories c
       ORDER BY c.sort_order ASC, c.title ASC`,
    )
    .all<Record<string, unknown>>();
  return rows.map((row) => ({
    slug: String(row["slug"]),
    title: String(row["title"]),
    blurb: String(row["blurb"] ?? ""),
    image: String(row["image"] ?? ""),
    sortOrder: Number(row["sort_order"] ?? 0),
    productCount: Number(row["product_count"] ?? 0),
    createdAt: String(row["created_at"]),
    updatedAt: String(row["updated_at"]),
  }));
};

export const listAdminCategories = async (): Promise<AdminCategory[]> =>
  listCategoryRows(getDb());

export const listAdminProducts = async (input?: {
  query?: string | undefined;
  category?: string | undefined;
  status?: string | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
}): Promise<AdminProductListResult> => {
  const db = getDb();
  const query = input?.query?.trim().toLowerCase() ?? "";
  const category = input?.category?.trim() ?? "";
  const status = input?.status?.trim() ?? "";
  const pageSize = Math.min(Math.max(Math.trunc(input?.pageSize ?? 25), 10), 100);
  const requestedPage = Math.max(1, Math.trunc(input?.page ?? 1));

  const conditions: string[] = [];
  const params: Array<string | number> = [];
  if (query) {
    conditions.push(
      "(strpos(lower(p.name), ?) > 0 OR strpos(lower(p.sku), ?) > 0 OR strpos(lower(p.slug), ?) > 0)",
    );
    params.push(query, query, query);
  }
  if (category) {
    conditions.push("p.category_slug = ?");
    params.push(category);
  }
  if (status && PRODUCT_STATUS_SET.has(status)) {
    conditions.push("p.status = ?");
    params.push(status);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const totalRow = await db
    .prepare(`SELECT COUNT(*) AS n FROM products p ${where}`)
    .get<{ n: string }>(...params);
  const total = Number(totalRow?.n ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const rows = await db
    .prepare(
      `${SELECT_PRODUCT} ${where}
       ORDER BY p.updated_at DESC, p.name ASC
       LIMIT ? OFFSET ?`,
    )
    .all<Record<string, unknown>>(...params, pageSize, offset);

  const shopify = await import("./shopify.server");
  return {
    items: rows.map(toAdminProduct),
    total,
    page,
    pageSize,
    totalPages,
    categories: await listCategoryRows(db),
    shopifyConfigured: shopify.isShopifyConfigured(),
  };
};

export const getAdminProduct = async (id: string): Promise<AdminProduct | null> => {
  const row = await getProductRow(getDb(), id);
  return row ? toAdminProduct(row) : null;
};

const writeAudit = async (
  db: Db,
  actor: string,
  action: string,
  entity: "product" | "category",
  entityId: string,
  details?: Record<string, unknown>,
): Promise<void> => {
  await db
    .prepare(
      `INSERT INTO audit_logs (id, actor, action, entity, entity_id, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      actor,
      action,
      entity,
      entityId,
      details ? JSON.stringify(details) : null,
      nowIso(),
    );
};

const normalizeImage = (raw: string, fallback: string): string => {
  const value = raw.trim() || fallback.trim();
  if (!value) return "";
  if (/^https:\/\//i.test(value)) {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw new Error("Image URL is not valid.");
    }
    if (parsed.protocol !== "https:" || parsed.href.length > 600) {
      throw new Error("Image URL must be a valid https URL.");
    }
    return parsed.href;
  }
  if (
    !/^\/[A-Za-z0-9][A-Za-z0-9._/-]{0,299}$/.test(value) ||
    value.includes("//") ||
    value.includes("..") ||
    value.endsWith("/")
  ) {
    throw new Error(
      "Image must be a local path starting with / (for example /uploads/catalogue/photo.jpg) or an https URL.",
    );
  }
  return value;
};

const normalizeOptions = (options: ProductOption[]): ProductOption[] => {
  if (options.length > 20) throw new Error("A product can have at most 20 option groups.");
  const names = new Set<string>();
  return options.map((option) => {
    const name = option.name.trim();
    if (!name || name.length > 60) throw new Error("Option names must be 1–60 characters.");
    if (names.has(name.toLowerCase())) throw new Error(`Duplicate option name "${name}".`);
    names.add(name.toLowerCase());
    if (option.values.length === 0 || option.values.length > 30) {
      throw new Error(`Option "${name}" needs 1–30 values.`);
    }
    const values: string[] = [];
    for (const rawValue of option.values) {
      const value = rawValue.trim();
      if (!value || value.length > 80) {
        throw new Error(`Option "${name}" values must be non-empty and up to 80 characters.`);
      }
      if (!values.includes(value)) values.push(value);
    }
    return { name, values };
  });
};

const normalizeSpecs = (specs: ProductSpec[]): ProductSpec[] => {
  if (specs.length > 40) throw new Error("A product can have at most 40 specification rows.");
  return specs.map((spec) => {
    const label = spec.label.trim();
    const value = spec.value.trim();
    if (!label || label.length > 60) throw new Error("Spec labels must be 1–60 characters.");
    if (!value || value.length > 200) throw new Error("Spec values must be 1–200 characters.");
    return { label, value };
  });
};

const uniqueProductSlug = async (
  db: Db,
  base: string,
  excludeId: string | null,
): Promise<string> => {
  const seed = slugify(base).slice(0, 150) || "product";
  let candidate = seed;
  let suffix = 2;
  for (;;) {
    const row = await db
      .prepare("SELECT id FROM products WHERE slug = ? AND id != ?")
      .get<{ id: string }>(candidate, excludeId ?? "");
    if (!row) return candidate;
    candidate = `${seed.slice(0, 140)}-${suffix}`;
    suffix += 1;
  }
};

const allocateProductId = async (db: Db, sku: string): Promise<string> => {
  const fnv1a = (value: string, seed: number): number => {
    let hash = seed >>> 0;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  };
  const base = `p${fnv1a(sku, 0x811c9dc5).toString(36)}${fnv1a(sku, 0x9e3779b9).toString(36)}`;
  let candidate = base;
  let suffix = 1;
  for (;;) {
    const row = await db
      .prepare("SELECT 1 AS found FROM products WHERE id = ?")
      .get<{ found: number }>(candidate);
    if (!row) return candidate;
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
};

export type SaveProductInput = {
  id?: string | undefined;
  sku: string;
  name: string;
  slug?: string | undefined;
  categorySlug: string;
  description?: string | undefined;
  priceMinor: number;
  currency?: string | undefined;
  image?: string | undefined;
  options?: ProductOption[] | undefined;
  specs?: ProductSpec[] | undefined;
  status?: ProductStatus | undefined;
  initialStock?: number | undefined;
};

export const saveAdminProduct = async (
  input: SaveProductInput,
  actor: string,
): Promise<AdminProduct> => {
  const db = getDb();
  const normalizedActor = actor.trim() || "system";
  const normalizedSku = input.sku.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._-]{0,63}$/.test(normalizedSku)) {
    throw new Error("SKU may only contain letters, numbers, dots, dashes and underscores (max 64).");
  }
  const name = input.name.replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 200) throw new Error("Product name must be 2–200 characters.");
  if (
    !Number.isInteger(input.priceMinor) ||
    input.priceMinor < 0 ||
    input.priceMinor > 1_000_000_000
  ) {
    throw new Error("Price must be between AED 0 and AED 10,000,000.");
  }
  const categorySlug = input.categorySlug.trim();
  const currency = (input.currency?.trim().toUpperCase() || "AED").slice(0, 3);
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("Currency must be a 3-letter code such as AED.");
  if (input.status !== undefined && !PRODUCT_STATUS_SET.has(input.status)) {
    throw new Error("Status must be active, draft or archived.");
  }

  return transaction(db, async () => {
    const category = await db
      .prepare("SELECT slug, title, image FROM categories WHERE slug = ?")
      .get<{ slug: string; title: string; image: string }>(categorySlug);
    if (!category) throw new Error("Selected category does not exist.");

    const now = nowIso();
    if (!input.id) {
      const duplicate = await db
        .prepare("SELECT id FROM products WHERE upper(sku) = ?")
        .get<{ id: string }>(normalizedSku);
      if (duplicate) throw new Error(`A product with SKU ${normalizedSku} already exists.`);
      const explicitSlug = input.slug?.trim().toLowerCase() ?? "";
      let slug: string;
      if (explicitSlug) {
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(explicitSlug) || explicitSlug.length > 160) {
          throw new Error(
            "Slug may only contain lowercase letters, numbers and single dashes (max 160).",
          );
        }
        const slugTaken = await db
          .prepare("SELECT 1 AS found FROM products WHERE slug = ?")
          .get<{ found: number }>(explicitSlug);
        if (slugTaken) {
          throw new Error(`Slug "${explicitSlug}" is already used by another product.`);
        }
        slug = explicitSlug;
      } else {
        slug = await uniqueProductSlug(db, name, null);
      }

      const description = (input.description ?? "").trim().slice(0, 4000);
      const image = normalizeImage(input.image ?? "", category.image || "/light1.png");
      const options = normalizeOptions(input.options ?? []);
      const specs = normalizeSpecs(input.specs ?? []);
      const status = input.status ?? "active";
      const initialStock = input.initialStock ?? 0;
      if (!Number.isInteger(initialStock) || initialStock < 0 || initialStock > 10_000_000) {
        throw new Error("Initial stock must be a whole number between 0 and 10,000,000.");
      }

      const id = await allocateProductId(db, normalizedSku);
      await db
        .prepare(
          `INSERT INTO products
            (id, sku, slug, name, category_slug, description, price_minor, currency, image, options, specs, rating, reviews, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`,
        )
        .run(
          id,
          normalizedSku,
          slug,
          name,
          category.slug,
          description,
          input.priceMinor,
          currency,
          image,
          JSON.stringify(options),
          JSON.stringify(specs),
          status,
          now,
          now,
        );
      if (initialStock > 0) {
        await applyInventoryMovement(db, {
          productId: id,
          sku: normalizedSku,
          delta: initialStock,
          reason: "initial_stock",
          referenceType: "catalogue",
          referenceId: id,
          actor: normalizedActor,
        });
      } else {
        await db
          .prepare(
            `INSERT INTO inventory_levels (product_id, warehouse, sku, quantity, reserved, updated_at)
             VALUES (?, 'main', ?, 0, 0, ?)`,
          )
          .run(id, normalizedSku, now);
      }
      await writeAudit(db, normalizedActor, "product.created", "product", id, {
        sku: normalizedSku,
        name,
        categorySlug: category.slug,
        priceMinor: input.priceMinor,
        status,
        initialStock,
      });
      return toAdminProduct((await getProductRow(db, id))!);
    }

    const existingRow = await getProductRow(db, input.id);
    if (!existingRow) throw new Error("Product not found.");
    const existing = toAdminProduct(existingRow);
    const existingId = String(existingRow["id"]);
    if (existing.sku.toUpperCase() !== normalizedSku) {
      throw new Error("SKU cannot be changed after a product is created.");
    }

    const explicitSlug = input.slug?.trim().toLowerCase() ?? "";
    let slug = existing.slug;
    if (explicitSlug && explicitSlug !== existing.slug) {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(explicitSlug) || explicitSlug.length > 160) {
        throw new Error(
          "Slug may only contain lowercase letters, numbers and single dashes (max 160).",
        );
      }
      const conflict = await db
        .prepare("SELECT id FROM products WHERE slug = ? AND id != ?")
        .get<{ id: string }>(explicitSlug, existing.id);
      if (conflict) throw new Error(`Slug "${explicitSlug}" is already used by another product.`);
      slug = explicitSlug;
    }
    const description =
      input.description !== undefined
        ? input.description.trim().slice(0, 4000)
        : existing.description;
    const image = normalizeImage(input.image ?? existing.image, category.image || "/light1.png");
    const options = normalizeOptions(input.options ?? existing.options);
    const specs = normalizeSpecs(input.specs ?? existing.specs);
    const status = input.status ?? existing.status;

    await db
      .prepare(
        `UPDATE products
         SET slug = ?, name = ?, category_slug = ?, description = ?, price_minor = ?, currency = ?,
             image = ?, options = ?, specs = ?, status = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        slug,
        name,
        category.slug,
        description,
        input.priceMinor,
        currency,
        image,
        JSON.stringify(options),
        JSON.stringify(specs),
        status,
        now,
        existing.id,
      );
    await writeAudit(db, normalizedActor, "product.updated", "product", existing.id, {
      sku: normalizedSku,
      changed: {
        name: existing.name !== name,
        slug: existing.slug !== slug,
        category: existing.categorySlug !== category.slug,
        description: existing.description !== description,
        priceMinor: existing.priceMinor !== input.priceMinor,
        currency: existing.currency !== currency,
        image: existing.image !== image,
        options: JSON.stringify(existing.options) !== JSON.stringify(options),
        specs: JSON.stringify(existing.specs) !== JSON.stringify(specs),
        status: existing.status !== status,
      },
      status,
      priceMinor: input.priceMinor,
    });
    return toAdminProduct((await getProductRow(db, existingId))!);
  });
};

export const deleteAdminProduct = async (
  id: string,
  actor: string,
): Promise<{ ok: true }> => {
  const db = getDb();
  const normalizedActor = actor.trim() || "system";
  await transaction(db, async () => {
    const row = await getProductRow(db, id);
    if (!row) throw new Error("Product not found.");
    const product = toAdminProduct(row);

    const orderRows = await db
      .prepare("SELECT id, lines FROM orders")
      .all<{ id: string; lines: string }>();
    const orderReference = orderRows.find((order) => {
      try {
        const lines = JSON.parse(order.lines) as Array<{ productId?: string }>;
        return lines.some((line) => line.productId === id);
      } catch {
        return false;
      }
    });
    if (orderReference) {
      throw new Error(
        `This product is referenced by order ${orderReference.id.slice(0, 8)}… Archive it instead of deleting.`,
      );
    }
    const activeRow = await db
      .prepare(
        "SELECT COUNT(*) AS n FROM inventory_reservations WHERE product_id = ? AND status = 'active'",
      )
      .get<{ n: string }>(id);
    const activeReservations = Number(activeRow?.n ?? 0);
    if (activeReservations > 0) {
      throw new Error(
        "This product has active checkout reservations. Archive it or wait for holds to clear.",
      );
    }

    await db.prepare("DELETE FROM products WHERE id = ?").run(id);
    await writeAudit(db, normalizedActor, "product.deleted", "product", id, {
      sku: product.sku,
      name: product.name,
      categorySlug: product.categorySlug,
      status: product.status,
    });
  });
  return { ok: true };
};

export type SaveCategoryInput = {
  originalSlug?: string | undefined;
  slug?: string | undefined;
  title: string;
  blurb?: string | undefined;
  image?: string | undefined;
  sortOrder?: number | undefined;
};

export const saveAdminCategory = async (
  input: SaveCategoryInput,
  actor: string,
): Promise<AdminCategory> => {
  const db = getDb();
  const normalizedActor = actor.trim() || "system";
  const title = input.title.replace(/\s+/g, " ").trim();
  if (title.length < 2 || title.length > 120) {
    throw new Error("Category title must be 2–120 characters.");
  }
  const blurb = (input.blurb ?? "").trim().slice(0, 500);
  const image = normalizeImage(input.image ?? "", "");
  if (
    input.sortOrder !== undefined &&
    (!Number.isInteger(input.sortOrder) || input.sortOrder < 0 || input.sortOrder > 100_000)
  ) {
    throw new Error("Sort order must be a whole number between 0 and 100,000.");
  }

  return transaction(db, async () => {
    const now = nowIso();
    if (!input.originalSlug) {
      const slugRaw = (input.slug?.trim().toLowerCase() || slugify(title)).slice(0, 100);
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slugRaw)) {
        throw new Error(
          "Category slug may only contain lowercase letters, numbers and single dashes (max 100).",
        );
      }
      const taken = await db
        .prepare("SELECT 1 AS found FROM categories WHERE slug = ?")
        .get<{ found: number }>(slugRaw);
      if (taken) {
        throw new Error(`A category with slug "${slugRaw}" already exists.`);
      }
      const duplicateTitle = await db
        .prepare("SELECT slug FROM categories WHERE lower(title) = lower(?)")
        .get<{ slug: string }>(title);
      if (duplicateTitle) throw new Error(`A category titled "${title}" already exists.`);
      const maxSort = await db
        .prepare("SELECT COALESCE(MAX(sort_order), -1) AS n FROM categories")
        .get<{ n: string }>();
      const sortOrder = input.sortOrder ?? Number(maxSort?.n ?? -1) + 1;
      await db
        .prepare(
          `INSERT INTO categories (slug, title, blurb, image, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(slugRaw, title, blurb, image, sortOrder, now, now);
      await writeAudit(db, normalizedActor, "category.created", "category", slugRaw, {
        title,
        sortOrder,
      });
    } else {
      const existing = await db
        .prepare("SELECT * FROM categories WHERE slug = ?")
        .get<Record<string, unknown>>(input.originalSlug);
      if (!existing) throw new Error("Category not found.");
      if (input.slug !== undefined && input.slug.trim().toLowerCase() !== input.originalSlug) {
        throw new Error("Category URL slug cannot be changed after creation.");
      }
      const duplicateTitle = await db
        .prepare("SELECT slug FROM categories WHERE lower(title) = lower(?) AND slug != ?")
        .get<{ slug: string }>(title, input.originalSlug);
      if (duplicateTitle) throw new Error(`A category titled "${title}" already exists.`);
      const nextBlurb =
        input.blurb !== undefined
          ? input.blurb.trim().slice(0, 500)
          : String(existing["blurb"] ?? "");
      const nextImage =
        input.image !== undefined
          ? normalizeImage(input.image, "")
          : String(existing["image"] ?? "");
      const nextSort =
        input.sortOrder !== undefined ? input.sortOrder : Number(existing["sort_order"] ?? 0);
      await db
        .prepare(
          `UPDATE categories SET title = ?, blurb = ?, image = ?, sort_order = ?, updated_at = ? WHERE slug = ?`,
        )
        .run(title, nextBlurb, nextImage, nextSort, now, input.originalSlug);
      await writeAudit(db, normalizedActor, "category.updated", "category", input.originalSlug, {
        title,
        sortOrder: nextSort,
        imageChanged: String(existing["image"] ?? "") !== nextImage,
      });
    }
    const saved = (await listCategoryRows(db)).find(
      (category) =>
        category.slug ===
        (input.originalSlug ??
          (input.slug?.trim().toLowerCase() || slugify(title)).slice(0, 100)),
    );
    if (!saved) throw new Error("Category could not be loaded after saving.");
    return saved;
  });
};

export const deleteAdminCategory = async (
  slug: string,
  actor: string,
): Promise<{ ok: true }> => {
  const db = getDb();
  const normalizedActor = actor.trim() || "system";
  await transaction(db, async () => {
    const existing = await db
      .prepare("SELECT slug, title FROM categories WHERE slug = ?")
      .get<{ slug: string; title: string }>(slug);
    if (!existing) throw new Error("Category not found.");
    const countRow = await db
      .prepare("SELECT COUNT(*) AS n FROM products WHERE category_slug = ?")
      .get<{ n: string }>(slug);
    const count = Number(countRow?.n ?? 0);
    if (count > 0) {
      throw new Error(
        `Cannot delete "${existing.title}" while ${count.toLocaleString("en-AE")} product${count === 1 ? " is" : "s are"} assigned to it. Move or delete those products first.`,
      );
    }
    await db.prepare("DELETE FROM categories WHERE slug = ?").run(slug);
    await writeAudit(db, normalizedActor, "category.deleted", "category", slug, {
      title: existing.title,
    });
  });
  return { ok: true };
};
