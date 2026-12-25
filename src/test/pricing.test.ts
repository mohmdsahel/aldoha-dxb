import { describe, expect, it } from "vitest";
import {
  buildShippingOptions,
  computeVatBreakdown,
  DEFAULT_TAX_SETTINGS,
  findMatchingZone,
  formatDeliveryEstimate,
  formatMoneyMinor,
  normalizeCountry,
  normalizeEmirate,
  orderNetAmount,
  orderTotalAmount,
  priceCheckout,
  PricingError,
  selectShippingOption,
  zoneMatchesLocation,
  type ShippingRate,
  type ShippingZone,
  type TaxSettings,
} from "@/lib/pricing";

const zones: ShippingZone[] = [
  { id: "z-dubai", name: "Dubai", countries: ["AE"], emirates: ["Dubai"], priority: 30, active: true },
  { id: "z-uae", name: "Other UAE", countries: ["AE"], emirates: [], priority: 20, active: true },
  { id: "z-world", name: "International", countries: ["*"], emirates: [], priority: 10, active: true },
  {
    id: "z-paused",
    name: "Paused",
    countries: ["*"],
    emirates: [],
    priority: 100,
    active: false,
  },
];

const rates: ShippingRate[] = [
  {
    id: "r-standard",
    zoneId: "z-dubai",
    name: "Standard delivery",
    description: "1–2 days",
    amountMinor: 2500,
    perItem: false,
    freeThresholdMinor: 25000,
    minDays: 1,
    maxDays: 2,
    active: true,
    sortOrder: 0,
  },
  {
    id: "r-express",
    zoneId: "z-dubai",
    name: "Express delivery",
    description: "Same day",
    amountMinor: 4500,
    perItem: false,
    freeThresholdMinor: null,
    minDays: 1,
    maxDays: 1,
    active: true,
    sortOrder: 1,
  },
  {
    id: "r-uae",
    zoneId: "z-uae",
    name: "UAE delivery",
    description: "",
    amountMinor: 1000,
    perItem: true,
    freeThresholdMinor: null,
    minDays: 2,
    maxDays: 4,
    active: true,
    sortOrder: 0,
  },
  {
    id: "r-world",
    zoneId: "z-world",
    name: "International delivery",
    description: "",
    amountMinor: 15000,
    perItem: false,
    freeThresholdMinor: 150000,
    minDays: 5,
    maxDays: 10,
    active: true,
    sortOrder: 0,
  },
];

const taxSettings: TaxSettings = {
  ...DEFAULT_TAX_SETTINGS,
  vatEnabled: true,
  vatRateBp: 500,
  pricesIncludeVat: true,
};

describe("shipping location matching", () => {
  it("normalises country names and codes", () => {
    expect(normalizeCountry("AE")).toBe("AE");
    expect(normalizeCountry("United Arab Emirates")).toBe("AE");
    expect(normalizeCountry("uae")).toBe("AE");
    expect(normalizeCountry(" * ")).toBe("*");
    expect(normalizeCountry("sa")).toBe("SA");
    expect(normalizeCountry("  ")).toBe("");
  });

  it("normalises UAE emirate aliases", () => {
    expect(normalizeEmirate("DUBAI")).toBe("Dubai");
    expect(normalizeEmirate("Abu Zaby")).toBe("Abu Dhabi");
    expect(normalizeEmirate("R.A.K")).toBe("Ras Al Khaimah");
    expect(normalizeEmirate("Umm Al Quwain")).toBe("Umm Al Quwain");
    expect(normalizeEmirate("Al Ain")).toBe("Abu Dhabi");
    expect(normalizeEmirate("Atlantis")).toBeNull();
  });

  it("matches emirate-specific zones before broader UAE and wildcard zones", () => {
    expect(findMatchingZone(zones, { country: "United Arab Emirates", emirate: "Dubai" })?.id).toBe(
      "z-dubai",
    );
    expect(
      findMatchingZone(zones, { country: "AE", emirate: "Dubai", city: "Deira" })?.id,
    ).toBe("z-dubai");
    expect(findMatchingZone(zones, { country: "AE", emirate: "Sharjah" })?.id).toBe("z-uae");
    expect(findMatchingZone(zones, { country: "AE", city: "Al Ain" })?.id).toBe("z-uae");
    expect(findMatchingZone(zones, { country: "SA", city: "Riyadh" })?.id).toBe("z-world");
  });

  it("rejects inactive and non-matching zones", () => {
    const paused = zones.find((zone) => zone.id === "z-paused")!;
    expect(zoneMatchesLocation(paused, { country: "AE", emirate: "Dubai" })).toBe(false);
    const dubai = zones.find((zone) => zone.id === "z-dubai")!;
    expect(zoneMatchesLocation(dubai, { country: "AE", emirate: "Sharjah" })).toBe(false);
    expect(zoneMatchesLocation(dubai, { country: "OM" })).toBe(false);
    expect(findMatchingZone([], { country: "AE", emirate: "Dubai" })).toBeNull();
  });
});

describe("shipping rate calculation", () => {
  it("builds flat, per-item and free-threshold options", () => {
    const dubai = buildShippingOptions({
      zones,
      rates,
      location: { country: "AE", emirate: "Dubai" },
      merchandiseAfterDiscount: 10000,
      itemQuantity: 2,
    });
    expect(dubai.zone?.id).toBe("z-dubai");
    expect(dubai.options.map((option) => option.rateId)).toEqual(["r-standard", "r-express"]);
    expect(dubai.options[0]).toMatchObject({
      name: "Standard delivery",
      amount: 2500,
      isFree: false,
      estimate: "1–2 business days",
    });
    expect(dubai.options[1]).toMatchObject({ amount: 4500, estimate: "1 business day" });

    const free = buildShippingOptions({
      zones,
      rates,
      location: { country: "AE", emirate: "Dubai" },
      merchandiseAfterDiscount: 25000,
      itemQuantity: 1,
    });
    expect(free.options[0]?.amount).toBe(0);
    expect(free.options[0]?.isFree).toBe(true);
    expect(free.options[1]?.amount).toBe(4500);

    const uae = buildShippingOptions({
      zones,
      rates,
      location: { country: "AE", emirate: "Sharjah" },
      merchandiseAfterDiscount: 5000,
      itemQuantity: 3,
    });
    expect(uae.options).toHaveLength(1);
    expect(uae.options[0]?.amount).toBe(3000);
  });

  it("selects the requested option or defaults to the first and rejects invalid options", () => {
    const { options } = buildShippingOptions({
      zones,
      rates,
      location: { country: "AE", emirate: "Dubai" },
      merchandiseAfterDiscount: 10000,
      itemQuantity: 1,
    });
    expect(selectShippingOption(options, null).rateId).toBe("r-standard");
    expect(selectShippingOption(options, "r-express").rateId).toBe("r-express");
    expect(() => selectShippingOption(options, "r-missing")).toThrow(PricingError);
    expect(() => selectShippingOption([], null)).toThrow(PricingError);
  });

  it("formats delivery estimates", () => {
    expect(formatDeliveryEstimate(1, 1)).toBe("1 business day");
    expect(formatDeliveryEstimate(2, 4)).toBe("2–4 business days");
    expect(formatDeliveryEstimate(null, 3)).toBe("3 business days");
    expect(formatDeliveryEstimate(null, null)).toBe("");
  });
});

describe("UAE VAT and checkout quote", () => {
  it("computes VAT-inclusive and VAT-exclusive breakdowns", () => {
    expect(
      computeVatBreakdown({ merchandiseAfterDiscount: 10000, shippingAmount: 500, settings: taxSettings }),
    ).toEqual({ rateBp: 500, inclusive: true, taxableAmount: 10000, taxAmount: 500, total: 10500 });

    const exclusive = computeVatBreakdown({
      merchandiseAfterDiscount: 10000,
      shippingAmount: 0,
      settings: { vatEnabled: true, vatRateBp: 500, pricesIncludeVat: false },
    });
    expect(exclusive).toEqual({
      rateBp: 500,
      inclusive: false,
      taxableAmount: 10000,
      taxAmount: 500,
      total: 10500,
    });

    const disabled = computeVatBreakdown({
      merchandiseAfterDiscount: 10000,
      shippingAmount: 2500,
      settings: { vatEnabled: false, vatRateBp: 500, pricesIncludeVat: true },
    });
    expect(disabled).toEqual({
      rateBp: 0,
      inclusive: false,
      taxableAmount: 12500,
      taxAmount: 0,
      total: 12500,
    });
  });

  it("prices a Dubai checkout with shipping and VAT", () => {
    const quote = priceCheckout({
      subtotal: 20000,
      discount: 5000,
      itemQuantity: 2,
      location: { country: "AE", emirate: "Dubai" },
      zones,
      rates,
      taxSettings,
    });
    expect(quote).toMatchObject({
      subtotal: 20000,
      discount: 5000,
      merchandiseAfterDiscount: 15000,
      shippingName: "Standard delivery",
      shipping: 2500,
      total: 17500,
      taxRateBp: 500,
      taxInclusive: true,
      taxAmount: 833,
      taxableAmount: 16667,
    });
    expect(quote.shippingOptions).toHaveLength(2);
  });

  it("honours the selected shipping rate and VAT-exclusive settings", () => {
    const quote = priceCheckout({
      subtotal: 30000,
      discount: 0,
      itemQuantity: 1,
      location: { country: "United Arab Emirates", emirate: "Dubai" },
      selectedShippingRateId: "r-express",
      zones,
      rates,
      taxSettings: { ...taxSettings, pricesIncludeVat: false },
    });
    expect(quote.shippingName).toBe("Express delivery");
    expect(quote.shipping).toBe(4500);
    expect(quote.taxInclusive).toBe(false);
    expect(quote.taxAmount).toBe(1725);
    expect(quote.total).toBe(36225);
  });

  it("throws when delivery is not available", () => {
    expect(() =>
      priceCheckout({
        subtotal: 10000,
        discount: 0,
        itemQuantity: 1,
        location: { country: "AQ" },
        zones: zones.filter((zone) => zone.id !== "z-world"),
        rates,
        taxSettings,
      }),
    ).toThrow(/not available/i);
  });

  it("keeps legacy order totals unchanged and adds shipping/tax for new orders", () => {
    expect(orderTotalAmount({ subtotal: 10000, discount: 1000 })).toBe(9000);
    expect(orderNetAmount({ subtotal: 10000, discount: 1000 })).toBe(9000);
    expect(
      orderTotalAmount({
        subtotal: 10000,
        discount: 0,
        shippingAmount: 2500,
        taxAmount: 595,
        taxInclusive: true,
      }),
    ).toBe(12500);
    expect(
      orderNetAmount({
        subtotal: 10000,
        discount: 0,
        shippingAmount: 2500,
        taxAmount: 595,
        taxInclusive: true,
      }),
    ).toBe(11905);
    expect(
      orderTotalAmount({
        subtotal: 10000,
        discount: 0,
        shippingAmount: 2500,
        taxAmount: 625,
        taxInclusive: false,
      }),
    ).toBe(13125);
    expect(formatMoneyMinor(123456)).toBe("AED 1,234.56");
  });
});
