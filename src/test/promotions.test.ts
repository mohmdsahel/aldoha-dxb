import { describe, expect, it } from "vitest";
import {
  evaluatePromotions,
  loyaltyPointsEarned,
  pointsToMinorUnits,
  type Promotion,
} from "@/lib/promotions";

const base: Omit<Promotion, "id" | "name" | "type" | "value"> = {
  code: null,
  scopeProducts: [],
  scopeCategories: [],
  rules: {},
  minSubtotal: 0,
  maxDiscount: null,
  startsAt: null,
  endsAt: null,
  usageLimit: null,
  perCustomerLimit: null,
  stackable: true,
  active: true,
};

const promo = (overrides: Partial<Promotion>): Promotion => ({
  ...base,
  id: "p1",
  name: "Test promo",
  type: "percent_off",
  value: 10,
  ...overrides,
});

const lines = [
  { productId: "a", category: "Lighting", unitAmount: 10_000, quantity: 2 },
  { productId: "b", category: "Interior", unitAmount: 5_000, quantity: 1 },
];
const subtotal = 25_000;

describe("evaluatePromotions", () => {
  it("applies a percentage discount", () => {
    const result = evaluatePromotions({
      lines,
      subtotal,
      promotions: [promo({ type: "percent_off", value: 10 })],
    });
    expect(result.discount).toBe(2_500);
    expect(result.applied).toHaveLength(1);
  });

  it("applies a fixed amount discount capped at the subtotal", () => {
    const result = evaluatePromotions({
      lines,
      subtotal,
      promotions: [promo({ type: "fixed_off", value: 40_000 })],
    });
    expect(result.discount).toBe(subtotal);
  });

  it("supports fixed price when scoped to a product", () => {
    const result = evaluatePromotions({
      lines,
      subtotal,
      promotions: [
        promo({
          type: "fixed_price",
          value: 5_000,
          rules: { fixedPrice: 5_000 },
          scopeProducts: ["a"],
        }),
      ],
    });
    // product "a" sells at 10,000, fixed price 5,000, qty 2 => 10,000 off
    expect(result.discount).toBe(10_000);
  });

  it("applies bundle pricing when all bundle products are present", () => {
    const bundle = promo({
      type: "bundle",
      value: 13_000,
      rules: { bundleProductIds: ["a", "b"], bundlePrice: 13_000 },
    });
    const applied = evaluatePromotions({ lines, subtotal, promotions: [bundle] });
    expect(applied.discount).toBe(2_000);
    const missing = evaluatePromotions({
      lines: [lines[0]!],
      subtotal: 20_000,
      promotions: [bundle],
    });
    expect(missing.discount).toBe(0);
  });

  it("applies the correct tiered percentage", () => {
    const tiered = promo({
      type: "tiered",
      value: 0,
      rules: {
        tiers: [
          { minQty: 2, percent: 5 },
          { minQty: 3, percent: 12 },
        ],
      },
    });
    const result = evaluatePromotions({ lines, subtotal, promotions: [tiered] });
    // total qty 3 => 12% of 25,000 = 3,000
    expect(result.discount).toBe(3_000);
  });

  it("respects the flash sale window", () => {
    const flash = promo({
      type: "flash_sale",
      value: 20,
      rules: { percent: 20 },
      startsAt: "2026-01-01T00:00:00.000Z",
      endsAt: "2026-01-02T00:00:00.000Z",
    });
    expect(
      evaluatePromotions({
        lines,
        subtotal,
        promotions: [flash],
        now: new Date("2026-01-03T00:00:00.000Z"),
      }).discount,
    ).toBe(0);
    expect(
      evaluatePromotions({
        lines,
        subtotal,
        promotions: [flash],
        now: new Date("2026-01-01T12:00:00.000Z"),
      }).discount,
    ).toBe(5_000);
  });

  it("rejects an unknown code", () => {
    const result = evaluatePromotions({
      lines,
      subtotal,
      promotions: [],
      promoCode: "NOPE",
    });
    expect(result.rejectedCode).toBe("NOPE");
    expect(result.discount).toBe(0);
  });

  it("matches codes case-insensitively and respects usage limits", () => {
    const code = promo({ code: "save10", usageLimit: 5, usageCount: 5 });
    const exhausted = evaluatePromotions({
      lines,
      subtotal,
      promotions: [code],
      promoCode: "SAVE10",
    });
    expect(exhausted.rejectedCode).toBe("SAVE10");
    expect(exhausted.discount).toBe(0);

    const ok = evaluatePromotions({
      lines,
      subtotal,
      promotions: [promo({ code: "SAVE10", usageCount: 4, usageLimit: 5 })],
      promoCode: "save10",
    });
    expect(ok.discount).toBe(2_500);
  });

  it("enforces per-customer limits", () => {
    const result = evaluatePromotions({
      lines,
      subtotal,
      promotions: [promo({ code: "ONCE", perCustomerLimit: 1, customerUsageCount: 1 })],
      promoCode: "ONCE",
    });
    expect(result.discount).toBe(0);
    expect(result.rejectionReason).toContain("already used");
  });

  it("does not stack automatic offers when the code is non-stackable", () => {
    const code = promo({ id: "c", code: "EXCLUSIVE", stackable: false, value: 10 });
    const auto = promo({ id: "auto", code: null, value: 20 });
    const result = evaluatePromotions({
      lines,
      subtotal,
      promotions: [code, auto],
      promoCode: "exclusive",
    });
    expect(result.discount).toBe(2_500);
    expect(result.applied.map((entry) => entry.promotionId)).toEqual(["c"]);
  });

  it("stacks stackable automatic offers and caps at subtotal", () => {
    const first = promo({ id: "auto1", code: null, value: 60 });
    const second = promo({ id: "auto2", code: null, value: 60 });
    const result = evaluatePromotions({
      lines,
      subtotal,
      promotions: [first, second],
    });
    expect(result.discount).toBe(subtotal);
  });

  it("redeems loyalty points after promotional discounts", () => {
    const result = evaluatePromotions({
      lines,
      subtotal,
      promotions: [promo({ type: "percent_off", value: 10 })],
      pointsBalance: 5_000,
      redeemPoints: true,
    });
    expect(result.discount).toBe(7_500);
    expect(result.pointsRedeemed).toBe(5_000);
  });
});

describe("loyalty helpers", () => {
  it("earns 1 point per AED paid", () => {
    expect(loyaltyPointsEarned(2_599)).toBe(25);
    expect(loyaltyPointsEarned(99)).toBe(0);
  });

  it("converts points to minor units", () => {
    expect(pointsToMinorUnits(250)).toBe(250);
    expect(pointsToMinorUnits(-5)).toBe(0);
  });
});
