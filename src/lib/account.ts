import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { AccountOverview, AddressRecord, PublicReturnRecord } from "./account.server";
import type { SessionUser } from "./auth.server";
import type { AnyTaxDocument } from "./invoicing";

export const getAccount = createServerFn({ method: "GET" }).handler(
  async (): Promise<AccountOverview> => {
    const account = await import("./account.server");
    return account.getAccountOverview();
  },
);

const profileSchema = z.object({
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(40),
});

export const saveProfile = createServerFn({ method: "POST" })
  .validator((data: unknown) => profileSchema.parse(data))
  .handler(async ({ data }): Promise<SessionUser> => {
    const account = await import("./account.server");
    return account.updateProfile(data);
  });

const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200),
});

export const updatePassword = createServerFn({ method: "POST" })
  .validator((data: unknown) => passwordSchema.parse(data))
  .handler(async ({ data }) => {
    const account = await import("./account.server");
    return account.changePassword(data);
  });

const addressSchema = z.object({
  label: z.string().trim().max(40).default("Home"),
  name: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(40).default(""),
  address: z.string().trim().min(3).max(300),
  city: z.string().trim().min(1).max(80),
  country: z.string().trim().min(1).max(80),
  isDefault: z.boolean().default(false),
});

export const createAddress = createServerFn({ method: "POST" })
  .validator((data: unknown) => addressSchema.parse(data))
  .handler(async ({ data }): Promise<AddressRecord> => {
    const account = await import("./account.server");
    return account.addAddress(data);
  });

export const removeAddress = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data }) => {
    const account = await import("./account.server");
    return account.deleteAddress(data.id);
  });

const returnSchema = z.object({
  orderId: z.string().uuid(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        options: z.record(z.string().max(60), z.string().max(80)).optional(),
        quantity: z.number().int().min(1).max(99),
      }),
    )
    .min(1),
  reason: z.string().trim().min(3).max(500),
});

export const submitReturnRequest = createServerFn({ method: "POST" })
  .validator((data: unknown) => returnSchema.parse(data))
  .handler(async ({ data }): Promise<PublicReturnRecord> => {
    const account = await import("./account.server");
    return account.requestReturn(data);
  });

export const startPaymentMethodSetup = createServerFn({ method: "POST" }).handler(
  async (): Promise<{ url: string }> => {
    const account = await import("./account.server");
    return account.startSavedMethodSetup();
  },
);

export const removePaymentMethod = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data }) => {
    const account = await import("./account.server");
    return account.removeSavedMethod(data.id);
  });

export const getCustomerDocument = createServerFn({ method: "POST" })
  .validator((data: unknown) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data }): Promise<AnyTaxDocument> => {
    const account = await import("./account.server");
    return account.getAccountDocument(data.id);
  });
