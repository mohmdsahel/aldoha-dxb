import { randomUUID } from "node:crypto";
import { getDb, nowIso } from "./db.server";
import {
  evaluatePromotions,
  type Promotion,
  type PromotionResult,
  type PromotionRules,
  type PromotionType,
  type PromoLine,
} from "./promotions";

type PromotionRow = {
  id: string;
  code: string | null;
  name: string;
  type: string;
  value: number;
  scope_products: string;
  scope_categories: string;
  rules: string;
  min_subtotal: number;
  max_discount: number | null;
  starts_at: string | null;
  ends_at: string | null;
  usage_limit: number | null;
  per_customer_limit: number | null;
  stackable: number;
  active: number;
  created_at: string;
  updated_at: string;
};

const safeJson = <T>(value: string, fallback: T): T => {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};

const mapPromotion = (row: PromotionRow): Promotion => ({
  id: row.id,
  code: row.code,
  name: row.name,
  type: row.type as PromotionType,
  value: Number(row.value),
  scopeProducts: safeJson<string[]>(row.scope_products, []),
  scopeCategories: safeJson<string[]>(row.scope_categories, []),
  rules: safeJson<PromotionRules>(row.rules, {}),
  minSubtotal: Number(row.min_subtotal),
  maxDiscount: row.max_discount === null ? null : Number(row.max_discount),
  startsAt: row.starts_at,
  endsAt: row.ends_at,
  usageLimit: row.usage_limit === null ? null : Number(row.usage_limit),
  perCustomerLimit: row.per_customer_limit === null ? null : Number(row.per_customer_limit),
  stackable: Number(row.stackable) === 1,
  active: Number(row.active) === 1,
});

export type PromotionInputRecord = {
  id?: string | undefined;
  code?: string | null | undefined;
  name: string;
  type: PromotionType;
  value: number;
  scopeProducts?: string[] | undefined;
  scopeCategories?: string[] | undefined;
  rules?: PromotionRules | undefined;
  minSubtotal?: number | undefined;
  maxDiscount?: number | null | undefined;
  startsAt?: string | null | undefined;
  endsAt?: string | null | undefined;
  usageLimit?: number | null | undefined;
  perCustomerLimit?: number | null | undefined;
  stackable?: boolean | undefined;
  active?: boolean | undefined;
};

export const listPromotions = async (): Promise<Promotion[]> => {
  const rows = await getDb()
    .prepare("SELECT * FROM promotions ORDER BY created_at DESC")
    .all<PromotionRow>();
  return rows.map(mapPromotion);
};

export const savePromotion = async (input: PromotionInputRecord): Promise<Promotion> => {
  const db = getDb();
  const now = nowIso();
  const id = input.id ?? randomUUID();
  const code = input.code?.trim() ? input.code.trim().toUpperCase() : null;
  if (input.startsAt && input.endsAt && new Date(input.endsAt) <= new Date(input.startsAt)) {
    throw new Error("Promotion end date must be after its start date.");
  }
  if ((input.type === "percent_off" || input.type === "flash_sale") && input.value > 100) {
    throw new Error("Percentage discounts cannot exceed 100%.");
  }

  const existing = await db
    .prepare("SELECT id, created_at FROM promotions WHERE id = ?")
    .get<{ id: string; created_at: string }>(id);

  if (code) {
    const clash = await db
      .prepare("SELECT id FROM promotions WHERE UPPER(code) = ? AND id <> ?")
      .get<{ id: string }>(code, id);
    if (clash) throw new Error("Another promotion already uses this code.");
  }

  const values = [
    code,
    input.name.trim(),
    input.type,
    input.value,
    JSON.stringify(input.scopeProducts ?? []),
    JSON.stringify(input.scopeCategories ?? []),
    JSON.stringify(input.rules ?? {}),
    input.minSubtotal ?? 0,
    input.maxDiscount ?? null,
    input.startsAt ?? null,
    input.endsAt ?? null,
    input.usageLimit ?? null,
    input.perCustomerLimit ?? null,
    input.stackable === false ? 0 : 1,
    input.active === false ? 0 : 1,
  ] as const;

  if (existing) {
    await db
      .prepare(
        `UPDATE promotions SET code = ?, name = ?, type = ?, value = ?, scope_products = ?, scope_categories = ?,
           rules = ?, min_subtotal = ?, max_discount = ?, starts_at = ?, ends_at = ?, usage_limit = ?,
           per_customer_limit = ?, stackable = ?, active = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(...values, now, id);
  } else {
    await db
      .prepare(
        `INSERT INTO promotions (code, name, type, value, scope_products, scope_categories, rules,
           min_subtotal, max_discount, starts_at, ends_at, usage_limit, per_customer_limit, stackable, active,
           id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(...values, id, now, now);
  }

  const row = (await db.prepare("SELECT * FROM promotions WHERE id = ?").get<PromotionRow>(id))!;
  return mapPromotion(row);
};

export const deletePromotion = async (id: string): Promise<void> => {
  await getDb().prepare("DELETE FROM promotions WHERE id = ?").run(id);
};

export const evaluateForCheckout = async (input: {
  lines: PromoLine[];
  subtotal: number;
  promoCode?: string | null;
  customerEmail: string;
}): Promise<PromotionResult> => {
  const db = getDb();
  const all = await listPromotions();
  const usage = await db
    .prepare(
      "SELECT promotion_id, COUNT(*) AS total, SUM(CASE WHEN LOWER(customer_email) = ? THEN 1 ELSE 0 END) AS mine FROM promotion_redemptions GROUP BY promotion_id",
    )
    .all<{ promotion_id: string; total: string; mine: string | null }>(
      input.customerEmail.toLowerCase(),
    );
  const usageById = new Map(usage.map((row) => [row.promotion_id, row]));
  const promotions = all.map((promo) => {
    const counts = usageById.get(promo.id);
    return {
      ...promo,
      usageCount: Number(counts?.total ?? 0),
      customerUsageCount: Number(counts?.mine ?? 0),
    };
  });

  return evaluatePromotions({
    lines: input.lines,
    subtotal: input.subtotal,
    promotions,
    promoCode: input.promoCode ?? null,
  });
};
