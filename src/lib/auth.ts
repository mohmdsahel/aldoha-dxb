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

export const registerAccount = createServerFn({ method: "POST" })
  .validator((data: unknown) => registerSchema.parse(data))
  .handler(async ({ data }): Promise<SessionUser> => {
    const auth = await import("./auth.server");
    return auth.registerUser(data);
  });

export const loginAccount = createServerFn({ method: "POST" })
  .validator((data: unknown) => loginSchema.parse(data))
  .handler(async ({ data }): Promise<SessionUser> => {
    const auth = await import("./auth.server");
    return auth.loginUser(data);
  });

export const logoutAccount = createServerFn({ method: "POST" }).handler(async () => {
  const auth = await import("./auth.server");
  return auth.logoutUser();
});

export const getCurrentUser = createServerFn({ method: "GET" }).handler(
  async (): Promise<SessionUser | null> => {
    const auth = await import("./auth.server");
    return auth.getSessionUser();
  },
);
