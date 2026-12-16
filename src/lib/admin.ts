import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { PROMOTION_TYPES, type Promotion } from "./promotions";
import { ROLES, type Role } from "./rbac";
import type { Order, OrderStatus } from "./orders.server";
import type {
  DisputeRecord,
  RefundRecord,
  ReturnRecord,
  ReturnStatus,
} from "./returns.server";
import type {
  AdminSettings,
  AdminUser,
  AuditRow,
  DashboardStats,
  InventoryLogRow,
  InventoryRow,
  ReportSummary,
} from "./admin.server";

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
    return admin.updateOrderStatus({ orderId: data.orderId, status: data.status, ...(data.reason ? { reason: data.reason } : {}) });
  });

export const getAdminInventory = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ products: InventoryRow[]; logs: InventoryLogRow[]; live: boolean }> => {
    const admin = await import("./admin.server");
    return admin.listInventory();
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
  .handler(async ({ data }) => {
    const admin = await import("./admin.server");
    return admin.adjustInventory(data);
  });

export const getAdminPayments = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ payments: import("./orders.server").PaymentRow[]; pending: Order[] }> => {
    const auth = await import("./auth.server");
    auth.requirePermission("payments.read");
    const orders = await import("./orders.server");
    return {
      payments: orders.getAllPayments(300),
      pending: orders.listOrders({ status: "pending", limit: 100 }),
    };
  },
);

export const reconcileAdminPayment = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ orderId: z.string().uuid() }).parse(data))
  .handler(async ({ data }): Promise<Order> => {
    const admin = await import("./admin.server");
    return admin.reconcileOrderPayment(data.orderId);
  });

export const getAdminReturns = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ returns: ReturnRecord[]; refunds: RefundRecord[]; disputes: DisputeRecord[] }> => {
    const auth = await import("./auth.server");
    auth.requirePermission("orders.read");
    const returns = await import("./returns.server");
    return {
      returns: returns.listReturns(),
      refunds: returns.listRefunds(),
      disputes: returns.listDisputes(),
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
    const actor = auth.requirePermission("orders.write");
    const returns = await import("./returns.server");
    return returns.updateReturnStatus({
      id: data.id,
      status: data.status as ReturnStatus,
      ...(data.adminNote !== undefined ? { adminNote: data.adminNote } : {}),
      actor: `user:${actor.id}`,
    });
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
    const actor = auth.requirePermission("payments.write");
    const returns = await import("./returns.server");
    return returns.createRefund({
      orderId: data.orderId,
      returnId: data.returnId ?? null,
      amount: data.amount,
      ...(data.reason ? { reason: data.reason } : {}),
      actor: `user:${actor.id}`,
    });
  });

export const getAdminPromotions = createServerFn({ method: "GET" }).handler(
  async (): Promise<Promotion[]> => {
    const auth = await import("./auth.server");
    auth.requirePermission("offers.read");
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
    const actor = auth.requirePermission("offers.write");
    const promotions = await import("./promotions.server");
    const saved = promotions.savePromotion({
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
    orders.recordAudit({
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
    const actor = auth.requirePermission("offers.write");
    const promotions = await import("./promotions.server");
    promotions.deletePromotion(data.id);
    const orders = await import("./orders.server");
    orders.recordAudit({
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

export const getAdminFraudFlags = createServerFn({ method: "GET" }).handler(
  async () => {
    const admin = await import("./admin.server");
    return admin.listFraudFlags();
  },
);
