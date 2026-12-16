export const PROMOTION_TYPES = [
  "percent_off",
  "fixed_off",
  "fixed_price",
  "bundle",
  "tiered",
  "flash_sale",
] as const;
export type PromotionType = (typeof PROMOTION_TYPES)[number];

export type PromotionTier = { minQty: number; percent: number };

export type PromotionRules = {
  percent?: number | undefined;
  tiers?: PromotionTier[] | undefined;
  bundleProductIds?: string[] | undefined;
  bundlePrice?: number | undefined;
  fixedPrice?: number | undefined;
};

export type Promotion = {
  id: string;
  code: string | null;
  name: string;
  type: PromotionType;
  /** Minor units for fixed amounts / fixed prices, percentage (0-100) for percent types. */
  value: number;
  scopeProducts: string[];
  scopeCategories: string[];
  rules: PromotionRules;
  minSubtotal: number;
  maxDiscount: number | null;
  startsAt: string | null;
  endsAt: string | null;
  usageLimit: number | null;
  perCustomerLimit: number | null;
  stackable: boolean;
  active: boolean;
  usageCount?: number;
  customerUsageCount?: number;
};

export type PromoLine = {
  productId: string;
  category?: string | undefined;
  unitAmount: number;
  quantity: number;
};

export type PromotionInput = {
  lines: PromoLine[];
  subtotal: number;
  promotions: Promotion[];
  promoCode?: string | null;
  pointsBalance?: number;
  redeemPoints?: boolean;
  now?: Date;
};

export type AppliedPromotion = {
  promotionId: string;
  name: string;
  code: string | null;
  amount: number;
};

export type PromotionResult = {
  /** Total discount in minor units (promotions + redeemed loyalty points). */
  discount: number;
  applied: AppliedPromotion[];
  pointsRedeemed: number;
  /** Set when the supplied code does not exist or is not eligible. */
  rejectedCode: string | null;
  /** Human-readable reason when the code was rejected. */
  rejectionReason: string | null;
};

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

const roundMoney = (value: number) => Math.round(value);

const inWindow = (promo: Promotion, now: Date): boolean => {
  if (promo.startsAt && new Date(promo.startsAt).getTime() > now.getTime()) return false;
  if (promo.endsAt && new Date(promo.endsAt).getTime() < now.getTime()) return false;
  return true;
};

const matchingLines = (promo: Promotion, lines: PromoLine[]): PromoLine[] => {
  const hasProductScope = promo.scopeProducts.length > 0;
  const hasCategoryScope = promo.scopeCategories.length > 0;
  if (!hasProductScope && !hasCategoryScope) return lines;
  return lines.filter((line) => {
    if (hasProductScope && promo.scopeProducts.includes(line.productId)) return true;
    if (hasCategoryScope && line.category && promo.scopeCategories.includes(line.category)) {
      return true;
    }
    return false;
  });
};

const lineTotal = (lines: PromoLine[]) =>
  lines.reduce((sum, line) => sum + line.unitAmount * line.quantity, 0);

const rawDiscount = (promo: Promotion, lines: PromoLine[], subtotal: number): number => {
  const scoped = matchingLines(promo, lines);
  const scopedTotal = lineTotal(scoped);
  const fixedPrice = promo.rules.fixedPrice ?? promo.value;

  switch (promo.type) {
    case "percent_off": {
      const percent = clamp(promo.value, 0, 100);
      return roundMoney((scopedTotal * percent) / 100);
    }
    case "fixed_off":
      return Math.min(promo.value, scopedTotal);
    case "fixed_price": {
      if (promo.scopeProducts.length === 0 && promo.scopeCategories.length === 0) {
        return Math.max(0, subtotal - fixedPrice);
      }
      return scoped.reduce(
        (sum, line) =>
          sum + Math.max(0, line.unitAmount - fixedPrice) * line.quantity,
        0,
      );
    }
    case "flash_sale": {
      const percent = clamp(promo.rules.percent ?? promo.value, 0, 100);
      return roundMoney((scopedTotal * percent) / 100);
    }
    case "tiered": {
      const tiers = [...(promo.rules.tiers ?? [])].sort((a, b) => a.minQty - b.minQty);
      const qty = scoped.reduce((sum, line) => sum + line.quantity, 0);
      let percent = 0;
      for (const tier of tiers) {
        if (qty >= tier.minQty) percent = tier.percent;
      }
      return roundMoney((scopedTotal * percent) / 100);
    }
    case "bundle": {
      const ids = promo.rules.bundleProductIds ?? [];
      if (ids.length === 0) return 0;
      const bundlePrice = promo.rules.bundlePrice ?? promo.value;
      const byProduct = new Map<string, { unitAmount: number; quantity: number }>();
      for (const line of lines) {
        if (!ids.includes(line.productId)) continue;
        const existing = byProduct.get(line.productId);
        if (existing) {
          existing.quantity += line.quantity;
        } else {
          byProduct.set(line.productId, {
            unitAmount: line.unitAmount,
            quantity: line.quantity,
          });
        }
      }
      if (byProduct.size < ids.length) return 0;
      const bundleCount = Math.min(...ids.map((id) => byProduct.get(id)?.quantity ?? 0));
      if (bundleCount <= 0) return 0;
      const separateValue = ids.reduce((sum, id) => sum + (byProduct.get(id)?.unitAmount ?? 0), 0);
      const savingPerBundle = Math.max(0, separateValue - bundlePrice);
      return savingPerBundle * bundleCount;
    }
    default:
      return 0;
  }
};

const evaluatePromotion = (
  promo: Promotion,
  input: PromotionInput,
  now: Date,
): { amount: number; reason?: string } => {
  if (!promo.active) return { amount: 0, reason: "This promotion is no longer active." };
  if (!inWindow(promo, now)) return { amount: 0, reason: "This promotion is not valid right now." };
  if (input.subtotal < promo.minSubtotal) {
    return { amount: 0, reason: `Minimum order of AED ${Math.ceil(promo.minSubtotal / 100)} required.` };
  }
  if (promo.usageLimit !== null && (promo.usageCount ?? 0) >= promo.usageLimit) {
    return { amount: 0, reason: "This promotion has reached its usage limit." };
  }
  if (
    promo.perCustomerLimit !== null &&
    (promo.customerUsageCount ?? 0) >= promo.perCustomerLimit
  ) {
    return { amount: 0, reason: "You have already used this promotion." };
  }

  let amount = rawDiscount(promo, input.lines, input.subtotal);
  if (promo.maxDiscount !== null) amount = Math.min(amount, promo.maxDiscount);
  amount = Math.min(roundMoney(amount), input.subtotal);
  if (amount <= 0) return { amount: 0, reason: "This promotion does not apply to your cart." };
  return { amount };
};

export const evaluatePromotions = (input: PromotionInput): PromotionResult => {
  const now = input.now ?? new Date();
  const applied: AppliedPromotion[] = [];
  let remaining = input.subtotal;
  let appliedTotal = 0;
  let rejectedCode: string | null = null;
  let rejectionReason: string | null = null;

  let codeIsStackable = true;

  const add = (promo: Promotion, amount: number) => {
    const capped = Math.min(amount, remaining);
    if (capped <= 0) return false;
    applied.push({
      promotionId: promo.id,
      name: promo.name,
      code: promo.code,
      amount: capped,
    });
    remaining -= capped;
    appliedTotal += capped;
    return true;
  };

  const code = input.promoCode?.trim().toUpperCase() || null;
  if (code) {
    const promo = input.promotions.find((item) => item.code?.toUpperCase() === code);
    if (!promo) {
      rejectedCode = code;
      rejectionReason = "Discount code not found.";
    } else {
      const result = evaluatePromotion(promo, input, now);
      if (result.amount <= 0) {
        rejectedCode = code;
        rejectionReason = result.reason ?? "This promotion cannot be applied.";
      } else {
        add(promo, result.amount);
        codeIsStackable = promo.stackable;
      }
    }
  }

  const automatic = input.promotions
    .filter((promo) => promo.code === null)
    .map((promo) => ({ promo, result: evaluatePromotion(promo, input, now) }))
    .filter((entry) => entry.result.amount > 0)
    .sort((a, b) => b.result.amount - a.result.amount);

  if (codeIsStackable) {
    for (const { promo, result } of automatic) {
      if (remaining <= 0) break;
      if (applied.length > 0 && !promo.stackable) continue;
      add(promo, result.amount);
      if (!promo.stackable) break;
    }
  }

  let pointsRedeemed = 0;
  if (input.redeemPoints && (input.pointsBalance ?? 0) > 0 && remaining > 0) {
    pointsRedeemed = Math.min(input.pointsBalance ?? 0, remaining);
    remaining -= pointsRedeemed;
  }

  return {
    discount: appliedTotal + pointsRedeemed,
    applied,
    pointsRedeemed,
    rejectedCode,
    rejectionReason,
  };
};

/** 1 loyalty point per AED paid (minor units are fils; 100 fils = AED 1). */
export const loyaltyPointsEarned = (amountPaid: number): number =>
  Math.max(0, Math.floor(amountPaid / 100));

/** 1 point = 1 fils (100 points = AED 1). */
export const pointsToMinorUnits = (points: number): number => Math.max(0, Math.floor(points));
