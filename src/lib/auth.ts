import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SessionUser } from "./auth.server";

const registerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(200),
  phone: z.string().trim().max(40).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(1).max(200),
});

const requestResetSchema = z.object({
  email: z.string().trim().email().max(160),
});

const resetPasswordSchema = z.object({
  token: z.string().trim().min(16).max(300),
  newPassword: z.string().min(8).max(200),
});

const verifyEmailSchema = z.object({
  token: z.string().trim().min(16).max(300),
});

const flushOutbox = async () => {
  const email = await import("./email.server");
  try {
    await email.processEmailOutbox({ limit: 5 });
  } catch (error) {
    console.error("Email outbox processing failed after auth action", error);
  }
};

export const registerAccount = createServerFn({ method: "POST" })
  .validator((data: unknown) => registerSchema.parse(data))
  .handler(async ({ data }): Promise<SessionUser> => {
    const auth = await import("./auth.server");
    const user = await auth.registerUser(data);
    await flushOutbox();
    return user;
  });

export const loginAccount = createServerFn({ method: "POST" })
  .validator((data: unknown) => loginSchema.parse(data))
  .handler(async ({ data }): Promise<SessionUser> => {
    const auth = await import("./auth.server");
    return await auth.loginUser(data);
  });

export const logoutAccount = createServerFn({ method: "POST" }).handler(async () => {
  const auth = await import("./auth.server");
  return await auth.logoutUser();
});

export const getCurrentUser = createServerFn({ method: "GET" }).handler(
  async (): Promise<SessionUser | null> => {
    const auth = await import("./auth.server");
    return await auth.getSessionUser();
  },
);

export const requestPasswordReset = createServerFn({ method: "POST" })
  .validator((data: unknown) => requestResetSchema.parse(data))
  .handler(async ({ data }): Promise<{ ok: true; message: string }> => {
    const auth = await import("./auth.server");
    const recovery = await import("./auth-recovery.server");
    const result = await recovery.requestPasswordReset({
      email: data.email,
      ip: auth.clientIp(),
    });
    await flushOutbox();
    return result;
  });

export const resetPassword = createServerFn({ method: "POST" })
  .validator((data: unknown) => resetPasswordSchema.parse(data))
  .handler(async ({ data }): Promise<{ ok: true }> => {
    const recovery = await import("./auth-recovery.server");
    const result = await recovery.resetPasswordWithToken({
      token: data.token,
      newPassword: data.newPassword,
    });
    return { ok: result.ok };
  });

export const verifyEmail = createServerFn({ method: "POST" })
  .validator((data: unknown) => verifyEmailSchema.parse(data))
  .handler(async ({ data }): Promise<{ ok: true; email: string }> => {
    const recovery = await import("./auth-recovery.server");
    const result = await recovery.verifyEmailWithToken({ token: data.token });
    return { ok: true, email: result.email };
  });

export const resendVerificationEmail = createServerFn({ method: "POST" }).handler(
  async (): Promise<{ ok: true; alreadyVerified: boolean; message: string }> => {
    const auth = await import("./auth.server");
    const user = await auth.requireUser();
    const recovery = await import("./auth-recovery.server");
    const result = await recovery.resendVerificationEmailForUser({ userId: user.id });
    if (!result.alreadyVerified) await flushOutbox();
    return result;
  },
);

export const getEmailAvailability = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ configured: boolean }> => {
    const email = await import("./email.server");
    return { configured: email.isEmailConfigured() };
  },
);
