import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { PROMOTION_TYPES, type Promotion } from "./promotions";
import { ROLES, type Role } from "./rbac";
import type { Order, OrderStatus } from "./orders.server";
import type { DisputeRecord, RefundRecord, ReturnRecord, ReturnStatus } from "./returns.server";
import type { AnyTaxDocument, DocumentSummary } from "./invoicing";
import type { ShippingRate, ShippingZoneWithRates, TaxSettings } from "./pricing";
import type {
  AdminEmailWorkspace,
  AdminFulfillmentWorkspace,
  AdminOrderDetail,
  AdminPackingSlip,
  AdminSettings,
  AdminUser,
  AuditRow,
  DashboardStats,
  InventoryLogRow,
  InventoryRow,
  ReportSummary,
} from "./admin.server";
import type { EmailProcessResult } from "./email.server";
import type { CancelOrderResult, Shipment } from "./fulfillment.server";

const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const optionalDate = z.preprocess(
  emptyToUndefined,
  z.string().datetime({ offset: true }).nullable().optional(),
);

export const getAdminDashboard = createServerFn({ method: "GET" }).handler(
  async (): Promise<DashboardStats> => {
    const admin = await import("./admin.server");
    return admin.getDashboard();
  },
);

const orderFilterSchema = z.object({
  status: z.string().optional(),
  email: z.string().optional(),
});

export const getAdminOrders = createServerFn({ method: "GET" })
  .validator((data: unknown) => orderFilterSchema.parse(data ?? {}))
  .handler(async ({ data }): Promise<Order[]> => {
    const admin = await import("./admin.server");
    const statuses: OrderStatus[] = [
      "pending",
      "paid",
      "failed",
      "expired",
      "cancelled",
      "fulfilled",
      "refunded",
      "partially_refunded",
      "disputed",
    ];
    const status = statuses.includes(data.status as OrderStatus)
      ? (data.status as OrderStatus)
      : undefined;
    return admin.listAdminOrders({ status, email: data.email, limit: 300 });
  });

export const setAdminOrderStatus = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        orderId: z.string().uuid(),
        status: z.enum(["cancelled", "fulfilled", "paid"]),
        reason: z.string().max(300).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }): Promise<Order> => {
    const admin = await import("./admin.server");
    return admin.updateOrderStatus({
      orderId: data.orderId,
      status: data.status,
      ...(data.reason ? { reason: data.reason } : {}),
    });
  });

export const getAdminFulfillmentWorkspace = createServerFn({ method: "GET" }).handler(
  async (): Promise<AdminFulfillmentWorkspace> => {
    const admin = await import("./admin.server");
    return admin.listFulfillmentWorkspace();
  },
);

const shipmentItemSchema = z.object({
  lineIndex: z.number().int().min(0).max(1000),
  quantity: z.number().int().min(1).max(999),
});

const optionalText = z.preprocess(
  emptyToUndefined,
  z.string().trim().max(500).nullable().optional(),
);

export const createAdminShipment = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        orderId: z.string().uuid(),
        items: z.array(shipmentItemSchema).min(1).max(200),
        carrier: z.string().trim().min(2).max(120),
        service: z.string().trim().max(120).optional(),
        trackingNumber: optionalText,
        trackingUrl: optionalText,
        notes: z.string().max(500).optional(),
        status: z.enum(["pending", "shipped"]).default("shipped"),
      })
      .parse(data),
  )
  .handler(async ({ data }): Promise<Shipment> => {
    const admin = await import("./admin.server");
    return admin.createAdminShipment({
      orderId: data.orderId,
      items: data.items,
      carrier: data.carrier,
      ...(data.service !== undefined ? { service: data.service } : {}),
      ...(data.trackingNumber !== undefined ? { trackingNumber: data.trackingNumber } : {}),
      ...(data.trackingUrl !== undefined ? { trackingUrl: data.trackingUrl } : {}),
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
      status: data.status,
    });
  });

export const markAdminShipmentShipped = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        shipmentId: z.string().uuid(),
        carrier: z.string().trim().max(120).optional(),
        service: z.string().trim().max(120).optional(),
        trackingNumber: optionalText,
        trackingUrl: optionalText,
        notes: z.string().max(500).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }): Promise<Shipment> => {
    const admin = await import("./admin.server");
    return admin.markAdminShipmentShipped(data.shipmentId, {
      ...(data.carrier !== undefined ? { carrier: data.carrier } : {}),
      ...(data.service !== undefined ? { service: data.service } : {}),
      ...(data.trackingNumber !== undefined ? { trackingNumber: data.trackingNumber } : {}),
      ...(data.trackingUrl !== undefined ? { trackingUrl: data.trackingUrl } : {}),
      ...(data.notes !== undefined ? { notes: data.notes } : {}),
    });
  });

export const markAdminShipmentDelivered = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ shipmentId: z.string().uuid() }).parse(data))
  .handler(async ({ data }): Promise<Shipment> => {
    const admin = await import("./admin.server");
    return admin.markAdminShipmentDelivered(data.shipmentId);
  });

export const cancelAdminShipment = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        shipmentId: z.string().uuid(),
        reason: z.string().trim().min(3).max(300),
      })
      .parse(data),
  )
  .handler(async ({ data }): Promise<Shipment> => {
    const admin = await import("./admin.server");
    return admin.cancelAdminShipment({ shipmentId: data.shipmentId, reason: data.reason });
  });

export const cancelAdminOrder = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        orderId: z.string().uuid(),
        reason: z.string().trim().min(3).max(300),
        restock: z.boolean().default(true),
      })
      .parse(data),
  )
  .handler(async ({ data }): Promise<CancelOrderResult> => {
    const admin = await import("./admin.server");
    return admin.cancelAdminOrder({
      orderId: data.orderId,
      reason: data.reason,
      restock: data.restock,
    });
  });

export const getAdminOrderDetail = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ orderId: z.string().uuid() }).parse(data))
  .handler(async ({ data }): Promise<AdminOrderDetail> => {
    const admin = await import("./admin.server");
    return admin.getAdminOrderDetail(data.orderId);
  });

export const getAdminPackingSlip = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ orderId: z.string().uuid() }).parse(data))
  .handler(async ({ data }): Promise<AdminPackingSlip> => {
    const admin = await import("./admin.server");
    return admin.getPackingSlip(data.orderId);
  });

export const getAdminEmails = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z.object({ status: z.string().trim().max(20).optional() }).parse(data ?? {}),
  )
  .handler(async ({ data }): Promise<AdminEmailWorkspace> => {
    const admin = await import("./admin.server");
    return admin.listAdminEmails({ status: data.status || undefined });
  });

export const resendAdminEmail = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ id: z.string().trim().min(1).max(80) }).parse(data))
  .handler(async ({ data }): Promise<EmailProcessResult> => {
    const admin = await import("./admin.server");
    return admin.resendAdminEmail(data.id);
  });

export const retryAdminEmailQueue = createServerFn({ method: "POST" }).handler(
  async (): Promise<{ retried: number; result: EmailProcessResult }> => {
    const admin = await import("./admin.server");
    return admin.retryAdminEmailQueue();
  },
);

export const processAdminEmailQueue = createServerFn({ method: "POST" }).handler(
  async (): Promise<EmailProcessResult> => {
    const admin = await import("./admin.server");
    return admin.processAdminEmailQueue();
  },
);

export const getAdminInventory = createServerFn({ method: "GET" })
  .validator((data: unknown) =>
    z
      .object({
        query: z.string().trim().max(200).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      })
      .parse(data ?? {}),
  )
  .handler(
    async ({
      data,
    }): Promise<{
      products: InventoryRow[];
      logs: InventoryLogRow[];
      live: boolean;
      source: "shopify" | "focus6" | "database" | "static";
      total: number;
      matching: number;
    }> => {
      const admin = await import("./admin.server");
      return admin.listInventory(data);
    },
  );

export const setInventoryAdjustment = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        productId: z.string().min(1).max(160),
        delta: z.number().int().min(-100000).max(100000),
        reason: z.string().trim().min(2).max(200),
      })
      .parse(data),
  )
  .handler(async ({ data }): Promise<{ ok: true; quantity: number; available: number }> => {
    const admin = await import("./admin.server");
    return admin.adjustInventory(data);
  });

export const getAdminPayments = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ payments: import("./orders.server").PaymentRow[]; pending: Order[] }> => {
    const auth = await import("./auth.server");
    await auth.requirePermission("payments.read");
    const orders = await import("./orders.server");
    return {
      payments: await orders.getAllPayments(300),
      pending: await orders.listOrders({ status: "pending", limit: 100 }),
    };
  },
);

export const reconcileAdminPayment = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ orderId: z.string().uuid() }).parse(data))
  .handler(async ({ data }): Promise<Order> => {
    const admin = await import("./admin.server");
    const order = await admin.reconcileOrderPayment(data.orderId);
    await admin.flushEmailOutbox();
    return order;
  });

export const getAdminReturns = createServerFn({ method: "GET" }).handler(
  async (): Promise<{
    returns: ReturnRecord[];
    refunds: RefundRecord[];
    disputes: DisputeRecord[];
  }> => {
    const auth = await import("./auth.server");
    await auth.requirePermission("orders.read");
    const returns = await import("./returns.server");
    return {
      returns: await returns.listReturns(),
      refunds: await returns.listRefunds(),
      disputes: await returns.listDisputes(),
    };
  },
);

export const updateAdminReturn = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        status: z.enum(["requested", "approved", "rejected", "received", "refunded"]),
        adminNote: z.string().max(500).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }): Promise<ReturnRecord> => {
    const auth = await import("./auth.server");
    const actor = await auth.requirePermission("orders.write");
    const returns = await import("./returns.server");
    const updated = await returns.updateReturnStatus({
      id: data.id,
      status: data.status as ReturnStatus,
      ...(data.adminNote !== undefined ? { adminNote: data.adminNote } : {}),
      actor: `user:${actor.id}`,
    });
    const admin = await import("./admin.server");
    await admin.flushEmailOutbox();
    return updated;
  });

export const createAdminRefund = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        orderId: z.string().uuid(),
        returnId: z.string().uuid().nullable().optional(),
        amount: z.number().int().min(1),
        reason: z.string().trim().max(300).optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }): Promise<RefundRecord> => {
    const auth = await import("./auth.server");
    const actor = await auth.requirePermission("payments.write");
    const returns = await import("./returns.server");
    const refund = await returns.createRefund({
      orderId: data.orderId,
      returnId: data.returnId ?? null,
      amount: data.amount,
      ...(data.reason ? { reason: data.reason } : {}),
      actor: `user:${actor.id}`,
    });
    const admin = await import("./admin.server");
    await admin.flushEmailOutbox();
    return refund;
  });

export const getAdminPromotions = createServerFn({ method: "GET" }).handler(
  async (): Promise<Promotion[]> => {
    const auth = await import("./auth.server");
    await auth.requirePermission("offers.read");
    const promotions = await import("./promotions.server");
    return promotions.listPromotions();
  },
);

const promotionSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.preprocess(emptyToUndefined, z.string().trim().max(40).nullable().optional()),
  name: z.string().trim().min(2).max(120),
  type: z.enum(PROMOTION_TYPES),
  value: z.number().int().min(0).max(10_000_000),
  scopeProducts: z.array(z.string().min(1).max(160)).max(500).optional(),
  scopeCategories: z.array(z.string().min(1).max(160)).max(50).optional(),
  rules: z
    .object({
      percent: z.number().min(0).max(100).optional(),
      tiers: z
        .array(
          z.object({
            minQty: z.number().int().min(1).max(999),
            percent: z.number().min(0).max(100),
          }),
        )
        .max(20)
        .optional(),
      bundleProductIds: z.array(z.string().min(1).max(160)).max(20).optional(),
      bundlePrice: z.number().int().min(0).optional(),
      fixedPrice: z.number().int().min(0).optional(),
    })
    .optional(),
  minSubtotal: z.number().int().min(0).optional(),
  maxDiscount: z.number().int().min(0).nullable().optional(),
  startsAt: optionalDate,
  endsAt: optionalDate,
  usageLimit: z.number().int().min(1).nullable().optional(),
  perCustomerLimit: z.number().int().min(1).nullable().optional(),
  stackable: z.boolean().optional(),
  active: z.boolean().optional(),
});

export const saveAdminPromotion = createServerFn({ method: "POST" })
  .validator((data: unknown) => promotionSchema.parse(data))
  .handler(async ({ data }): Promise<Promotion> => {
    const auth = await import("./auth.server");
    const actor = await auth.requirePermission("offers.write");
    const promotions = await import("./promotions.server");
    const saved = await promotions.savePromotion({
      id: data.id,
      code: data.code ?? null,
      name: data.name,
      type: data.type,
      value: data.value,
      scopeProducts: data.scopeProducts ?? [],
      scopeCategories: data.scopeCategories ?? [],
      rules: data.rules ?? {},
      minSubtotal: data.minSubtotal ?? 0,
      maxDiscount: data.maxDiscount ?? null,
      startsAt: data.startsAt ?? null,
      endsAt: data.endsAt ?? null,
      usageLimit: data.usageLimit ?? null,
      perCustomerLimit: data.perCustomerLimit ?? null,
      stackable: data.stackable !== false,
      active: data.active !== false,
    });
    const orders = await import("./orders.server");
    await orders.recordAudit({
      actor: `user:${actor.id}`,
      action: data.id ? "promotion.updated" : "promotion.created",
      entity: "promotion",
      entityId: saved.id,
      details: { code: saved.code, type: saved.type, active: saved.active },
    });
    return saved;
  });

export const removeAdminPromotion = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data }) => {
    const auth = await import("./auth.server");
    const actor = await auth.requirePermission("offers.write");
    const promotions = await import("./promotions.server");
    await promotions.deletePromotion(data.id);
    const orders = await import("./orders.server");
    await orders.recordAudit({
      actor: `user:${actor.id}`,
      action: "promotion.deleted",
      entity: "promotion",
      entityId: data.id,
    });
    return { ok: true as const };
  });

export const getAdminUsersList = createServerFn({ method: "GET" }).handler(
  async (): Promise<AdminUser[]> => {
    const admin = await import("./admin.server");
    return admin.getAdminUsers();
  },
);

export const setAdminUserRole = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z.object({ userId: z.string().uuid(), role: z.enum(ROLES) }).parse(data),
  )
  .handler(async ({ data }): Promise<AdminUser> => {
    const admin = await import("./admin.server");
    return admin.setUserRole({ userId: data.userId, role: data.role as Role });
  });

export const setAdminUserStatus = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z.object({ userId: z.string().uuid(), status: z.enum(["active", "suspended"]) }).parse(data),
  )
  .handler(async ({ data }): Promise<AdminUser> => {
    const admin = await import("./admin.server");
    return admin.setUserStatus({ userId: data.userId, status: data.status });
  });

export const getAdminReports = createServerFn({ method: "GET" }).handler(
  async (): Promise<ReportSummary> => {
    const admin = await import("./admin.server");
    return admin.getReports();
  },
);

export const getAdminSettingsInfo = createServerFn({ method: "GET" }).handler(
  async (): Promise<AdminSettings> => {
    const admin = await import("./admin.server");
    return admin.getAdminSettings();
  },
);

export const getAdminAudit = createServerFn({ method: "GET" }).handler(
  async (): Promise<AuditRow[]> => {
    const admin = await import("./admin.server");
    return admin.listAudit(150);
  },
);

export const getAdminFraudFlags = createServerFn({ method: "GET" }).handler(async () => {
  const admin = await import("./admin.server");
  return admin.listFraudFlags();
});

const adminProductsSchema = z.object({
  query: z.string().trim().max(200).optional(),
  category: z.string().trim().max(120).optional(),
  status: z.string().trim().max(20).optional(),
  page: z.number().int().min(1).max(5000).optional(),
  pageSize: z.number().int().min(10).max(100).optional(),
});

export const getAdminProducts = createServerFn({ method: "GET" })
  .validator((data: unknown) => adminProductsSchema.parse(data ?? {}))
  .handler(async ({ data }) => {
    const auth = await import("./auth.server");
    await auth.requirePermission("catalogue.read");
    const catalogue = await import("./catalogue.server");
    return catalogue.listAdminProducts(data);
  });

const productOptionSchema = z.object({
  name: z.string().max(80),
  values: z.array(z.string().max(120)).max(60),
});

const productSpecSchema = z.object({
  label: z.string().max(80),
  value: z.string().max(220),
});

const saveProductSchema = z.object({
  id: z.string().min(1).max(160).optional(),
  sku: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(200),
  slug: z.string().trim().max(160).optional(),
  categorySlug: z.string().trim().min(1).max(120),
  description: z.string().max(4000).optional(),
  priceMinor: z.number().int().min(0).max(1_000_000_000),
  currency: z.string().trim().max(3).optional(),
  image: z.string().trim().max(300).optional(),
  options: z.array(productOptionSchema).max(30).optional(),
  specs: z.array(productSpecSchema).max(60).optional(),
  status: z.enum(["active", "draft", "archived"]).optional(),
  initialStock: z.number().int().min(0).max(10_000_000).optional(),
});

export const saveAdminProduct = createServerFn({ method: "POST" })
  .validator((data: unknown) => saveProductSchema.parse(data))
  .handler(async ({ data }) => {
    const auth = await import("./auth.server");
    const actor = await auth.requirePermission("catalogue.write");
    const catalogue = await import("./catalogue.server");
    return catalogue.saveAdminProduct(data, `user:${actor.id}`);
  });

export const deleteAdminProduct = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ id: z.string().min(1).max(160) }).parse(data))
  .handler(async ({ data }) => {
    const auth = await import("./auth.server");
    const actor = await auth.requirePermission("catalogue.write");
    const catalogue = await import("./catalogue.server");
    return catalogue.deleteAdminProduct(data.id, `user:${actor.id}`);
  });

export const getAdminCategories = createServerFn({ method: "GET" }).handler(async () => {
  const auth = await import("./auth.server");
  await auth.requirePermission("catalogue.read");
  const catalogue = await import("./catalogue.server");
  return catalogue.listAdminCategories();
});

const saveCategorySchema = z.object({
  originalSlug: z.string().trim().min(1).max(100).optional(),
  slug: z.string().trim().max(100).optional(),
  title: z.string().trim().min(1).max(120),
  blurb: z.string().max(500).optional(),
  image: z.string().max(300).optional(),
  sortOrder: z.number().int().min(0).max(100_000).optional(),
});

export const saveAdminCategory = createServerFn({ method: "POST" })
  .validator((data: unknown) => saveCategorySchema.parse(data))
  .handler(async ({ data }) => {
    const auth = await import("./auth.server");
    const actor = await auth.requirePermission("catalogue.write");
    const catalogue = await import("./catalogue.server");
    return catalogue.saveAdminCategory(data, `user:${actor.id}`);
  });

export const deleteAdminCategory = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ slug: z.string().min(1).max(100) }).parse(data))
  .handler(async ({ data }) => {
    const auth = await import("./auth.server");
    const actor = await auth.requirePermission("catalogue.write");
    const catalogue = await import("./catalogue.server");
    return catalogue.deleteAdminCategory(data.slug, `user:${actor.id}`);
  });

export const getAdminMedia = createServerFn({ method: "GET" }).handler(async () => {
  const auth = await import("./auth.server");
  await auth.requirePermission("catalogue.read");
  const media = await import("./media.server");
  return media.listMediaAssets();
});

export const saveAdminMedia = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z.object({ id: z.string().uuid(), altText: z.string().max(200) }).parse(data),
  )
  .handler(async ({ data }) => {
    const auth = await import("./auth.server");
    const actor = await auth.requirePermission("catalogue.write");
    const media = await import("./media.server");
    return media.updateMediaAlt({
      id: data.id,
      altText: data.altText,
      actor: `user:${actor.id}`,
    });
  });

export const deleteAdminMedia = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data }) => {
    const auth = await import("./auth.server");
    const actor = await auth.requirePermission("catalogue.write");
    const media = await import("./media.server");
    return media.deleteMediaAsset({ id: data.id, actor: `user:${actor.id}` });
  });

export type AdminShippingConfig = {
  taxSettings: TaxSettings;
  zones: ShippingZoneWithRates[];
};

export const getAdminShippingConfig = createServerFn({ method: "GET" }).handler(
  async (): Promise<AdminShippingConfig> => {
    const auth = await import("./auth.server");
    await auth.requirePermission("settings.read");
    const pricing = await import("./pricing.server");
    return pricing.getShippingConfig();
  },
);

const taxSettingsSchema = z.object({
  vatEnabled: z.boolean(),
  vatRateBp: z.number().int().min(0).max(10000),
  pricesIncludeVat: z.boolean(),
  sellerName: z.string().trim().min(2).max(160),
  sellerTrn: z.string().trim().max(40),
  sellerAddress: z.string().trim().min(5).max(300),
  sellerEmail: z.union([z.string().trim().email().max(160), z.literal("")]),
  sellerPhone: z.string().trim().max(40),
});

export const saveAdminTaxSettings = createServerFn({ method: "POST" })
  .validator((data: unknown) => taxSettingsSchema.parse(data))
  .handler(async ({ data }): Promise<TaxSettings> => {
    const auth = await import("./auth.server");
    const actor = await auth.requirePermission("settings.write");
    const pricing = await import("./pricing.server");
    return pricing.saveTaxSettings(data, `user:${actor.id}`);
  });

const shippingZoneSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  name: z.string().trim().min(2).max(120),
  countries: z.array(z.string().trim().min(1).max(60)).min(1).max(250),
  emirates: z.array(z.string().trim().min(1).max(80)).max(20),
  priority: z.number().int().min(-1000).max(1000),
  active: z.boolean(),
});

export const saveAdminShippingZone = createServerFn({ method: "POST" })
  .validator((data: unknown) => shippingZoneSchema.parse(data))
  .handler(async ({ data }): Promise<ShippingZoneWithRates> => {
    const auth = await import("./auth.server");
    const actor = await auth.requirePermission("settings.write");
    const pricing = await import("./pricing.server");
    return pricing.saveShippingZone(data, `user:${actor.id}`);
  });

export const deleteAdminShippingZone = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const auth = await import("./auth.server");
    const actor = await auth.requirePermission("settings.write");
    const pricing = await import("./pricing.server");
    pricing.deleteShippingZone(data.id, `user:${actor.id}`);
    return { ok: true };
  });

const shippingRateSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  zoneId: z.string().uuid(),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(240).default(""),
  amountMinor: z.number().int().min(0).max(1_000_000_000),
  perItem: z.boolean().default(false),
  freeThresholdMinor: z.number().int().min(0).max(1_000_000_000).nullable(),
  minDays: z.number().int().min(0).max(365).nullable(),
  maxDays: z.number().int().min(0).max(365).nullable(),
  active: z.boolean(),
  sortOrder: z.number().int().min(-10_000).max(10_000).default(0),
});

export const saveAdminShippingRate = createServerFn({ method: "POST" })
  .validator((data: unknown) => shippingRateSchema.parse(data))
  .handler(async ({ data }): Promise<ShippingRate> => {
    const auth = await import("./auth.server");
    const actor = await auth.requirePermission("settings.write");
    const pricing = await import("./pricing.server");
    return pricing.saveShippingRate(data, `user:${actor.id}`);
  });

export const deleteAdminShippingRate = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const auth = await import("./auth.server");
    const actor = await auth.requirePermission("settings.write");
    const pricing = await import("./pricing.server");
    pricing.deleteShippingRate(data.id, `user:${actor.id}`);
    return { ok: true };
  });

export const getAdminInvoices = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ invoices: DocumentSummary[]; creditNotes: DocumentSummary[] }> => {
    const auth = await import("./auth.server");
    await auth.requirePermission("orders.read");
    const invoices = await import("./invoices.server");
    return invoices.listTaxDocuments();
  },
);

export const getAdminDocument = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data }): Promise<AnyTaxDocument> => {
    const auth = await import("./auth.server");
    await auth.requirePermission("orders.read");
    const invoices = await import("./invoices.server");
    const document = await invoices.getDocumentById(data.id);
    if (!document) throw new Error("Document not found.");
    return document;
  });
