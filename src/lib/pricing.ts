import { EMAIL, PHONE } from "./site-data";

export const UAE_EMIRATES = [
  "Abu Dhabi",
  "Dubai",
  "Sharjah",
  "Ajman",
  "Umm Al Quwain",
  "Ras Al Khaimah",
  "Fujairah",
] as const;
export type UaeEmirate = (typeof UAE_EMIRATES)[number];

export type TaxSettings = {
  vatEnabled: boolean;
  vatRateBp: number;
  pricesIncludeVat: boolean;
  sellerName: string;
  sellerTrn: string;
  sellerAddress: string;
  sellerEmail: string;
  sellerPhone: string;
};

export const DEFAULT_TAX_SETTINGS: TaxSettings = {
  vatEnabled: true,
  vatRateBp: 500,
  pricesIncludeVat: true,
  sellerName: "Al Doha General Trading",
  sellerTrn: "",
  sellerAddress: "Office 123, 1st Floor, Al Corniche, Deira, Dubai, United Arab Emirates",
  sellerEmail: EMAIL,
  sellerPhone: PHONE,
};

export type ShippingZone = {
  id: string;
  name: string;
  countries: string[];
  emirates: string[];
  priority: number;
  active: boolean;
};

export type ShippingRate = {
  id: string;
  zoneId: string;
  name: string;
  description: string;
  amountMinor: number;
  perItem: boolean;
  freeThresholdMinor: number | null;
  minDays: number | null;
  maxDays: number | null;
  active: boolean;
  sortOrder: number;
};

export type ShippingZoneWithRates = ShippingZone & { rates: ShippingRate[] };

export type ShippingLocation = {
  country: string;
  emirate?: string | undefined;
  city?: string | undefined;
};

export type ShippingOptionQuote = {
  rateId: string;
  zoneId: string;
  zoneName: string;
  name: string;
  description: string;
  amount: number;
  isFree: boolean;
  freeThresholdMinor: number | null;
  minDays: number | null;
  maxDays: number | null;
  estimate: string;
};

export type VatBreakdown = {
  rateBp: number;
  inclusive: boolean;
  taxableAmount: number;
  taxAmount: number;
  total: number;
};

export type CheckoutPricingQuote = {
  currency: string;
  subtotal: number;
  discount: number;
  merchandiseAfterDiscount: number;
  shippingOptions: ShippingOptionQuote[];
  selectedShippingRateId: string | null;
  shippingName: string | null;
  shippingDescription: string | null;
  shippingZoneName: string | null;
  shippingEstimate: string | null;
  shipping: number;
  taxRateBp: number;
  taxInclusive: boolean;
  taxableAmount: number;
  taxAmount: number;
  total: number;
};

export class PricingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PricingError";
  }
}

export const normalizeCountry = (value: string): string => {
  const trimmed = value.trim();
  if (trimmed === "*") return "*";
  const compact = trimmed.toLowerCase().replace(/[^a-z]/g, "");
  if (!compact) return "";
  if (compact === "ae" || compact === "uae" || compact === "unitedarabemirates") return "AE";
  return compact.toUpperCase();
};

const EMIRATE_ALIASES: Record<string, UaeEmirate> = {
  abudhabi: "Abu Dhabi",
  abuzaby: "Abu Dhabi",
  abuzabi: "Abu Dhabi",
  ad: "Abu Dhabi",
  alain: "Abu Dhabi",
  alayn: "Abu Dhabi",
  dubai: "Dubai",
  sharjah: "Sharjah",
  ajman: "Ajman",
  ummalquwain: "Umm Al Quwain",
  ummalqaiwain: "Umm Al Quwain",
  ummqaiwain: "Umm Al Quwain",
  rasalkhaimah: "Ras Al Khaimah",
  rasalkhaima: "Ras Al Khaimah",
  rak: "Ras Al Khaimah",
  fujairah: "Fujairah",
};

export const normalizeEmirate = (value: string | null | undefined): UaeEmirate | null => {
  if (!value) return null;
  const compact = value.trim().toLowerCase().replace(/[^a-z]/g, "");
  return EMIRATE_ALIASES[compact] ?? null;
};

const resolveLocation = (location: ShippingLocation): { country: string; emirate: string | null } => ({
  country: normalizeCountry(location.country),
  emirate: normalizeEmirate(location.emirate) ?? normalizeEmirate(location.city),
});

export const zoneMatchesLocation = (zone: ShippingZone, location: ShippingLocation): boolean => {
  if (!zone.active) return false;
  const resolved = resolveLocation(location);
  if (!resolved.country) return false;
  const countries = zone.countries.map((country) => normalizeCountry(country));
  if (!countries.includes("*") && !countries.includes(resolved.country)) return false;
  if (zone.emirates.length > 0) {
    if (resolved.country !== "AE" || !resolved.emirate) return false;
    const allowed = zone.emirates
      .map((emirate) => normalizeEmirate(emirate))
      .filter((emirate): emirate is UaeEmirate => emirate !== null);
    if (!allowed.includes(resolved.emirate as UaeEmirate)) return false;
  }
  return true;
};

export const findMatchingZone = (
  zones: ShippingZone[],
  location: ShippingLocation,
): ShippingZone | null => {
  const matching = zones
    .filter((zone) => zoneMatchesLocation(zone, location))
    .sort((left, right) => right.priority - left.priority || left.name.localeCompare(right.name));
  return matching[0] ?? null;
};

export const formatDeliveryEstimate = (
  minDays: number | null,
  maxDays: number | null,
): string => {
  if (minDays === null && maxDays === null) return "";
  const min = minDays ?? maxDays;
  const max = maxDays ?? minDays;
  if (min === null || max === null) return "";
  if (min === max) return min === 1 ? "1 business day" : `${min} business days`;
  return `${min}–${max} business days`;
};

export const buildShippingOptions = (input: {
  zones: ShippingZone[];
  rates: ShippingRate[];
  location: ShippingLocation;
  merchandiseAfterDiscount: number;
  itemQuantity: number;
}): { zone: ShippingZone | null; options: ShippingOptionQuote[] } => {
  const zone = findMatchingZone(input.zones, input.location);
  if (!zone) return { zone: null, options: [] };
  const options = input.rates
    .filter((rate) => rate.zoneId === zone.id && rate.active)
    .sort(
      (left, right) =>
        left.sortOrder - right.sortOrder ||
        left.amountMinor - right.amountMinor ||
        left.name.localeCompare(right.name),
    )
    .map((rate): ShippingOptionQuote => {
      const baseAmount = rate.perItem
        ? rate.amountMinor * Math.max(1, input.itemQuantity)
        : rate.amountMinor;
      const freeByThreshold =
        rate.freeThresholdMinor !== null &&
        input.merchandiseAfterDiscount >= rate.freeThresholdMinor;
      const amount = freeByThreshold ? 0 : Math.max(0, baseAmount);
      return {
        rateId: rate.id,
        zoneId: zone.id,
        zoneName: zone.name,
        name: rate.name,
        description: rate.description,
        amount,
        isFree: amount <= 0,
        freeThresholdMinor: rate.freeThresholdMinor,
        minDays: rate.minDays,
        maxDays: rate.maxDays,
        estimate: formatDeliveryEstimate(rate.minDays, rate.maxDays),
      };
    });
  return { zone, options };
};

export const selectShippingOption = (
  options: ShippingOptionQuote[],
  selectedRateId: string | null | undefined,
): ShippingOptionQuote => {
  if (options.length === 0) {
    throw new PricingError("Delivery is not available for this address.");
  }
  if (!selectedRateId) return options[0]!;
  const selected = options.find((option) => option.rateId === selectedRateId);
  if (!selected) {
    throw new PricingError("The selected delivery option is not available for this address.");
  }
  return selected;
};

export const computeVatBreakdown = (input: {
  merchandiseAfterDiscount: number;
  shippingAmount: number;
  settings: Pick<TaxSettings, "vatEnabled" | "vatRateBp" | "pricesIncludeVat">;
}): VatBreakdown => {
  const merchandise = Math.max(0, Math.round(input.merchandiseAfterDiscount));
  const shipping = Math.max(0, Math.round(input.shippingAmount));
  const rateBp = input.settings.vatEnabled
    ? Math.min(10000, Math.max(0, Math.round(input.settings.vatRateBp)))
    : 0;
  if (rateBp <= 0) {
    const total = merchandise + shipping;
    return { rateBp: 0, inclusive: false, taxableAmount: total, taxAmount: 0, total };
  }
  if (input.settings.pricesIncludeVat) {
    const total = merchandise + shipping;
    const taxAmount = Math.round((total * rateBp) / (10000 + rateBp));
    return {
      rateBp,
      inclusive: true,
      taxableAmount: total - taxAmount,
      taxAmount,
      total,
    };
  }
  const taxableAmount = merchandise + shipping;
  const taxAmount = Math.round((taxableAmount * rateBp) / 10000);
  return {
    rateBp,
    inclusive: false,
    taxableAmount,
    taxAmount,
    total: taxableAmount + taxAmount,
  };
};

export const priceCheckout = (input: {
  subtotal: number;
  discount: number;
  itemQuantity: number;
  location: ShippingLocation;
  zones: ShippingZone[];
  rates: ShippingRate[];
  taxSettings: TaxSettings;
  selectedShippingRateId?: string | null | undefined;
  currency?: string | undefined;
}): CheckoutPricingQuote => {
  const subtotal = Math.max(0, Math.round(input.subtotal));
  const discount = Math.min(Math.max(0, Math.round(input.discount)), subtotal);
  const merchandiseAfterDiscount = Math.max(0, subtotal - discount);
  const { options } = buildShippingOptions({
    zones: input.zones,
    rates: input.rates,
    location: input.location,
    merchandiseAfterDiscount,
    itemQuantity: input.itemQuantity,
  });
  const selected = selectShippingOption(options, input.selectedShippingRateId);
  const vat = computeVatBreakdown({
    merchandiseAfterDiscount,
    shippingAmount: selected.amount,
    settings: input.taxSettings,
  });
  return {
    currency: input.currency ?? "AED",
    subtotal,
    discount,
    merchandiseAfterDiscount,
    shippingOptions: options,
    selectedShippingRateId: selected.rateId,
    shippingName: selected.name,
    shippingDescription: selected.description || null,
    shippingZoneName: selected.zoneName,
    shippingEstimate: selected.estimate || null,
    shipping: selected.amount,
    taxRateBp: vat.rateBp,
    taxInclusive: vat.inclusive,
    taxableAmount: vat.taxableAmount,
    taxAmount: vat.taxAmount,
    total: vat.total,
  };
};

export type OrderTotalShape = {
  subtotal: number;
  discount: number;
  shippingAmount?: number | undefined;
  taxAmount?: number | undefined;
  taxInclusive?: boolean | undefined;
};

export const orderTotalAmount = (order: OrderTotalShape): number => {
  const shipping = Math.max(0, order.shippingAmount ?? 0);
  const tax = Math.max(0, order.taxAmount ?? 0);
  const taxExtra = order.taxInclusive ? 0 : tax;
  return Math.max(0, order.subtotal - order.discount) + shipping + taxExtra;
};

export const orderNetAmount = (order: OrderTotalShape): number =>
  Math.max(0, orderTotalAmount(order) - Math.max(0, order.taxAmount ?? 0));

export const formatMoneyMinor = (minor: number, currency = "AED"): string =>
  `${currency} ${(minor / 100).toLocaleString("en-AE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
