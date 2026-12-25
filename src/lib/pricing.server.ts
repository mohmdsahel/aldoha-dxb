import { randomUUID } from "node:crypto";
import { writeAudit } from "./audit.server";
import { nowIso, openDb, transaction, type Db } from "./db.server";
import {
  DEFAULT_TAX_SETTINGS,
  normalizeCountry,
  normalizeEmirate,
  priceCheckout,
  PricingError,
  type CheckoutPricingQuote,
  type ShippingLocation,
  type ShippingRate,
  type ShippingZone,
  type ShippingZoneWithRates,
  type TaxSettings,
} from "./pricing";

type Row = Record<string, unknown>;

const parseStringArray = (value: unknown): string[] => {
  if (typeof value !== "string" || !value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
};

const rowToZone = (row: Row): ShippingZone => ({
  id: String(row["id"]),
  name: String(row["name"]),
  countries: parseStringArray(row["countries"]),
  emirates: parseStringArray(row["emirates"]),
  priority: Number(row["priority"] ?? 0),
  active: Boolean(Number(row["active"] ?? 0)),
});

const rowToRate = (row: Row): ShippingRate => ({
  id: String(row["id"]),
  zoneId: String(row["zone_id"]),
  name: String(row["name"]),
  description: String(row["description"] ?? ""),
  amountMinor: Number(row["amount_minor"] ?? 0),
  perItem: Boolean(Number(row["per_item"] ?? 0)),
  freeThresholdMinor:
    row["free_threshold_minor"] === null || row["free_threshold_minor"] === undefined
      ? null
      : Number(row["free_threshold_minor"]),
  minDays:
    row["min_days"] === null || row["min_days"] === undefined ? null : Number(row["min_days"]),
  maxDays:
    row["max_days"] === null || row["max_days"] === undefined ? null : Number(row["max_days"]),
  active: Boolean(Number(row["active"] ?? 0)),
  sortOrder: Number(row["sort_order"] ?? 0),
});

const textValue = (record: Record<string, unknown>, key: string, fallback: string): string => {
  const value = record[key];
  return typeof value === "string" ? value : fallback;
};

const coerceTaxSettings = (raw: unknown): TaxSettings => {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_TAX_SETTINGS };
  const record = raw as Record<string, unknown>;
  const rate = Number(record["vatRateBp"]);
  return {
    vatEnabled:
      typeof record["vatEnabled"] === "boolean"
        ? record["vatEnabled"]
        : DEFAULT_TAX_SETTINGS.vatEnabled,
    vatRateBp: Number.isFinite(rate)
      ? Math.min(10000, Math.max(0, Math.round(rate)))
      : DEFAULT_TAX_SETTINGS.vatRateBp,
    pricesIncludeVat:
      typeof record["pricesIncludeVat"] === "boolean"
        ? record["pricesIncludeVat"]
        : DEFAULT_TAX_SETTINGS.pricesIncludeVat,
    sellerName: textValue(record, "sellerName", DEFAULT_TAX_SETTINGS.sellerName),
    sellerTrn: textValue(record, "sellerTrn", DEFAULT_TAX_SETTINGS.sellerTrn),
    sellerAddress: textValue(record, "sellerAddress", DEFAULT_TAX_SETTINGS.sellerAddress),
    sellerEmail: textValue(record, "sellerEmail", DEFAULT_TAX_SETTINGS.sellerEmail),
    sellerPhone: textValue(record, "sellerPhone", DEFAULT_TAX_SETTINGS.sellerPhone),
  };
};

export const loadTaxSettings = async (database?: Db): Promise<TaxSettings> => {
  const db = database ?? openDb();
  const row = await db
    .prepare("SELECT value FROM app_meta WHERE key = 'tax_settings'")
    .get<{ value: string }>();
  if (!row?.value) return { ...DEFAULT_TAX_SETTINGS };
  try {
    return coerceTaxSettings(JSON.parse(row.value) as unknown);
  } catch {
    return { ...DEFAULT_TAX_SETTINGS };
  }
};

export const saveTaxSettings = async (input: TaxSettings, actor: string): Promise<TaxSettings> => {
  const sellerName = input.sellerName.trim();
  const sellerTrn = input.sellerTrn.replace(/\s+/g, "");
  const sellerAddress = input.sellerAddress.trim();
  const sellerEmail = input.sellerEmail.trim();
  const sellerPhone = input.sellerPhone.trim();
  if (sellerName.length < 2) throw new PricingError("Seller name is required.");
  if (sellerAddress.length < 5) throw new PricingError("Seller address is required.");
  if (sellerTrn && !/^\d{15}$/.test(sellerTrn)) {
    throw new PricingError("Seller TRN must be exactly 15 digits.");
  }
  if (sellerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sellerEmail)) {
    throw new PricingError("Enter a valid seller email address.");
  }
  if (!Number.isFinite(input.vatRateBp) || input.vatRateBp < 0 || input.vatRateBp > 10000) {
    throw new PricingError("VAT rate must be between 0 and 100 percent.");
  }
  const settings: TaxSettings = {
    vatEnabled: Boolean(input.vatEnabled),
    vatRateBp: Math.round(input.vatRateBp),
    pricesIncludeVat: Boolean(input.pricesIncludeVat),
    sellerName,
    sellerTrn,
    sellerAddress,
    sellerEmail,
    sellerPhone,
  };
  const db = openDb();
  await transaction(db, async () => {
    const now = nowIso();
    await db
      .prepare(
        `INSERT INTO app_meta (key, value, updated_at)
         VALUES ('tax_settings', ?, ?)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
      )
      .run(JSON.stringify(settings), now);
    await writeAudit(
      {
        actor,
        action: "tax.settings.updated",
        entity: "tax_settings",
        entityId: "default",
        details: {
          vatEnabled: settings.vatEnabled,
          vatRateBp: settings.vatRateBp,
          pricesIncludeVat: settings.pricesIncludeVat,
          sellerName: settings.sellerName,
          sellerTrnSet: Boolean(settings.sellerTrn),
        },
      },
      db,
    );
  });
  return settings;
};

export const listShippingZones = async (
  database?: Db,
): Promise<ShippingZoneWithRates[]> => {
  const db = database ?? openDb();
  const zoneRows = await db
    .prepare(
      "SELECT * FROM shipping_zones ORDER BY priority DESC, LOWER(name) ASC, created_at ASC",
    )
    .all<Row>();
  const rateRows = await db
    .prepare(
      "SELECT * FROM shipping_rates ORDER BY sort_order ASC, amount_minor ASC, LOWER(name) ASC",
    )
    .all<Row>();
  const ratesByZone = new Map<string, ShippingRate[]>();
  for (const row of rateRows) {
    const rate = rowToRate(row);
    const list = ratesByZone.get(rate.zoneId) ?? [];
    list.push(rate);
    ratesByZone.set(rate.zoneId, list);
  }
  return zoneRows.map((row) => {
    const zone = rowToZone(row);
    return { ...zone, rates: ratesByZone.get(zone.id) ?? [] };
  });
};

export const getShippingConfig = async () => {
  const db = openDb();
  return {
    taxSettings: await loadTaxSettings(db),
    zones: await listShippingZones(db),
  };
};

export const saveShippingZone = async (
  input: {
    id?: string | null | undefined;
    name: string;
    countries: string[];
    emirates: string[];
    priority: number;
    active: boolean;
  },
  actor: string,
): Promise<ShippingZoneWithRates> => {
  const db = openDb();
  return transaction(db, async () => {
    const name = input.name.trim();
    if (name.length < 2) throw new PricingError("Zone name is required.");
    const countries = Array.from(
      new Set(
        input.countries
          .map((country) => normalizeCountry(country))
          .filter((country) => country.length > 0),
      ),
    );
    if (countries.length === 0) {
      throw new PricingError("Add at least one country or use * for the rest of the world.");
    }
    const emirates: string[] = [];
    for (const raw of input.emirates) {
      if (!raw.trim()) continue;
      const normalized = normalizeEmirate(raw);
      if (!normalized) throw new PricingError(`Unknown emirate: ${raw}`);
      if (!emirates.includes(normalized)) emirates.push(normalized);
    }
    const priority = Math.min(1000, Math.max(-1000, Math.round(input.priority)));
    const now = nowIso();
    const id = input.id ?? randomUUID();
    if (input.id) {
      const existing = await db
        .prepare("SELECT id FROM shipping_zones WHERE id = ?")
        .get<{ id: string }>(id);
      if (!existing) throw new PricingError("Shipping zone not found.");
      await db
        .prepare(
          `UPDATE shipping_zones
           SET name = ?, countries = ?, emirates = ?, priority = ?, active = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          name,
          JSON.stringify(countries),
          JSON.stringify(emirates),
          priority,
          input.active ? 1 : 0,
          now,
          id,
        );
    } else {
      await db
        .prepare(
          `INSERT INTO shipping_zones (id, name, countries, emirates, priority, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          name,
          JSON.stringify(countries),
          JSON.stringify(emirates),
          priority,
          input.active ? 1 : 0,
          now,
          now,
        );
    }
    await writeAudit(
      {
        actor,
        action: input.id ? "shipping.zone.updated" : "shipping.zone.created",
        entity: "shipping_zone",
        entityId: id,
        details: { name, countries, emirates, priority, active: input.active },
      },
      db,
    );
    return {
      id,
      name,
      countries,
      emirates,
      priority,
      active: input.active,
      rates: (await listShippingZones(db)).find((zone) => zone.id === id)?.rates ?? [],
    };
  });
};

export const deleteShippingZone = async (id: string, actor: string): Promise<void> => {
  const db = openDb();
  await transaction(db, async () => {
    const existing = await db
      .prepare("SELECT id, name FROM shipping_zones WHERE id = ?")
      .get<{ id: string; name: string }>(id);
    if (!existing) throw new PricingError("Shipping zone not found.");
    await db.prepare("DELETE FROM shipping_zones WHERE id = ?").run(id);
    await writeAudit(
      {
        actor,
        action: "shipping.zone.deleted",
        entity: "shipping_zone",
        entityId: id,
        details: { name: existing.name },
      },
      db,
    );
  });
};

export const saveShippingRate = async (
  input: {
    id?: string | null | undefined;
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
  },
  actor: string,
): Promise<ShippingRate> => {
  const db = openDb();
  return transaction(db, async () => {
    const zone = await db
      .prepare("SELECT id FROM shipping_zones WHERE id = ?")
      .get<{ id: string }>(input.zoneId);
    if (!zone) throw new PricingError("Shipping zone not found.");
    const name = input.name.trim();
    if (name.length < 2) throw new PricingError("Rate name is required.");
    if (!Number.isFinite(input.amountMinor) || input.amountMinor < 0) {
      throw new PricingError("Shipping amount must be zero or more.");
    }
    const freeThresholdMinor =
      input.freeThresholdMinor === null ? null : Math.max(0, Math.round(input.freeThresholdMinor));
    const minDays = input.minDays === null ? null : Math.max(0, Math.round(input.minDays));
    const maxDays = input.maxDays === null ? null : Math.max(0, Math.round(input.maxDays));
    if (minDays !== null && maxDays !== null && minDays > maxDays) {
      throw new PricingError("Minimum delivery days cannot exceed maximum delivery days.");
    }
    const now = nowIso();
    const id = input.id ?? randomUUID();
    if (input.id) {
      const existing = await db
        .prepare("SELECT id FROM shipping_rates WHERE id = ?")
        .get<{ id: string }>(id);
      if (!existing) throw new PricingError("Shipping rate not found.");
      await db
        .prepare(
          `UPDATE shipping_rates
           SET zone_id = ?, name = ?, description = ?, amount_minor = ?, per_item = ?,
               free_threshold_minor = ?, min_days = ?, max_days = ?, active = ?, sort_order = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.zoneId,
          name,
          input.description.trim(),
          Math.round(input.amountMinor),
          input.perItem ? 1 : 0,
          freeThresholdMinor,
          minDays,
          maxDays,
          input.active ? 1 : 0,
          Math.round(input.sortOrder),
          now,
          id,
        );
    } else {
      await db
        .prepare(
          `INSERT INTO shipping_rates
            (id, zone_id, name, description, amount_minor, per_item, free_threshold_minor, min_days, max_days, active, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.zoneId,
          name,
          input.description.trim(),
          Math.round(input.amountMinor),
          input.perItem ? 1 : 0,
          freeThresholdMinor,
          minDays,
          maxDays,
          input.active ? 1 : 0,
          Math.round(input.sortOrder),
          now,
          now,
        );
    }
    await writeAudit(
      {
        actor,
        action: input.id ? "shipping.rate.updated" : "shipping.rate.created",
        entity: "shipping_rate",
        entityId: id,
        details: {
          zoneId: input.zoneId,
          name,
          amountMinor: Math.round(input.amountMinor),
          perItem: input.perItem,
          freeThresholdMinor,
          minDays,
          maxDays,
          active: input.active,
          sortOrder: Math.round(input.sortOrder),
        },
      },
      db,
    );
    const row = (await db.prepare("SELECT * FROM shipping_rates WHERE id = ?").get<Row>(id))!;
    return rowToRate(row);
  });
};

export const deleteShippingRate = async (id: string, actor: string): Promise<void> => {
  const db = openDb();
  await transaction(db, async () => {
    const existing = await db
      .prepare("SELECT id, name, zone_id FROM shipping_rates WHERE id = ?")
      .get<{ id: string; name: string; zone_id: string }>(id);
    if (!existing) throw new PricingError("Shipping rate not found.");
    await db.prepare("DELETE FROM shipping_rates WHERE id = ?").run(id);
    await writeAudit(
      {
        actor,
        action: "shipping.rate.deleted",
        entity: "shipping_rate",
        entityId: id,
        details: { name: existing.name, zoneId: existing.zone_id },
      },
      db,
    );
  });
};

export const quoteCheckoutWithConfig = async (
  input: {
    subtotal: number;
    discount: number;
    itemQuantity: number;
    location: ShippingLocation;
    selectedShippingRateId?: string | null | undefined;
  },
  database?: Db,
): Promise<CheckoutPricingQuote> => {
  const db = database ?? openDb();
  const zones = await listShippingZones(db);
  const rates = zones.flatMap((zone) => zone.rates);
  return priceCheckout({
    ...input,
    zones,
    rates,
    taxSettings: await loadTaxSettings(db),
  });
};
