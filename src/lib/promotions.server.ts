import { randomUUID } from "node:crypto";
import { getDb, nowIso } from "./db.server";
import {
  evaluatePromotions,
  type AppliedPromotion,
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

export const listPromotions = (): Promotion[] => {
  const rows = getDb()
    .prepare("SELECT * FROM promotions ORDER BY created_at DESC")
    .all() as PromotionRow[];
  return rows.map(mapPromotion);
};

export const savePromotion = (input: PromotionInputRecord): Promotion => {
  const db = getDb();
  const now = nowIso();
  const id = input.id ?? randomUUID();
  const code = input.code?.trim() ? input.code.trim().toUpperCase() : null;

  const existing = db.prepare("SELECT id, created_at FROM promotions WHERE id = ?").get(id) as
    | { id: string; created_at: string }
    | undefined;

  if (code) {
    const clash = db
      .prepare("SELECT id FROM promotions WHERE UPPER(code) = ? AND id <> ?")
      .get(code, id) as { id: string } | undefined;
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
    db.prepare(
      `UPDATE promotions SET code = ?, name = ?, type = ?, value = ?, scope_products = ?, scope_categories = ?,
         rules = ?, min_subtotal = ?, max_discount = ?, starts_at = ?, ends_at = ?, usage_limit = ?,
         per_customer_limit = ?, stackable = ?, active = ?, updated_at = ?
       WHERE id = ?`,
    ).run(...values, now, id);
  } else {
    db.prepare(
      `INSERT INTO promotions (code, name, type, value, scope_products, scope_categories, rules,
         min_subtotal, max_discount, starts_at, ends_at, usage_limit, per_customer_limit, stackable, active,
         id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(...values, id, now, now);
  }

  const row = db.prepare("SELECT * FROM promotions WHERE id = ?").get(id) as PromotionRow;
  return mapPromotion(row);
};

export const deletePromotion = (id: string): void => {
  getDb().prepare("DELETE FROM promotions WHERE id = ?").run(id);
};

export const getLoyaltyBalance = (userId: string): number => {
  const row = getDb()
    .prepare("SELECT COALESCE(SUM(delta), 0) AS balance FROM loyalty_ledger WHERE user_id = ?")
    .get(userId) as { balance: number };
  return Number(row.balance);
};

export const evaluateForCheckout = (input: {
  lines: PromoLine[];
  subtotal: number;
  promoCode?: string | null;
  userId?: string | null;
  customerEmail: string;
  redeemPoints?: boolean;
}): PromotionResult => {
  const db = getDb();
  const all = listPromotions();
  const usage = db
    .prepare(
      "SELECT promotion_id, COUNT(*) AS total, SUM(CASE WHEN LOWER(customer_email) = ? THEN 1 ELSE 0 END) AS mine FROM promotion_redemptions GROUP BY promotion_id",
    )
    .all(input.customerEmail.toLowerCase()) as Array<{
    promotion_id: string;
    total: number;
    mine: number | null;
  }>;
  const usageById = new Map(usage.map((row) => [row.promotion_id, row]));
  const promotions = all.map((promo) => {
    const counts = usageById.get(promo.id);
    return {
      ...promo,
      usageCount: Number(counts?.total ?? 0),
      customerUsageCount: Number(counts?.mine ?? 0),
    };
  });

  const pointsBalance = input.userId ? getLoyaltyBalance(input.userId) : 0;
  return evaluatePromotions({
    lines: input.lines,
    subtotal: input.subtotal,
    promotions,
    promoCode: input.promoCode ?? null,
    pointsBalance,
    redeemPoints: Boolean(input.redeemPoints && input.userId),
  });
};

export const recordPromotionUsage = (input: {
  orderId: string;
  customerEmail: string;
  applied: AppliedPromotion[];
  userId?: string | null;
  pointsRedeemed: number;
}): void => {
  const db = getDb();
  const now = nowIso();
  const insert = db.prepare(
    `INSERT INTO promotion_redemptions (id, promotion_id, order_id, customer_email, discount, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  for (const item of input.applied) {
    insert.run(
      randomUUID(),
      item.promotionId,
      input.orderId,
      input.customerEmail.toLowerCase(),
      item.amount,
      now,
    );
  }
  if (input.userId && input.pointsRedeemed > 0) {
    db.prepare(
      `INSERT INTO loyalty_ledger (id, user_id, order_id, delta, reason, created_at)
       VALUES (?, ?, ?, ?, 'order_redeemed', ?)`,
    ).run(randomUUID(), input.userId, input.orderId, -input.pointsRedeemed, now);
  }
};
