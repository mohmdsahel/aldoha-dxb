import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isDemoPaymentsEnabled, isProduction } from "@/lib/payments.server";

const MANAGED = ["NODE_ENV", "PAYMENTS_DEMO", "STRIPE_SECRET_KEY"];
const original = new Map(MANAGED.map((key) => [key, process.env[key]]));

const applyEnv = (values: Record<string, string | undefined>) => {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
};

beforeEach(() => {
  for (const key of MANAGED) delete process.env[key];
});

afterEach(() => {
  for (const key of MANAGED) {
    const value = original.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("isDemoPaymentsEnabled", () => {
  it("is enabled in development when PAYMENTS_DEMO is true and Stripe is unset", () => {
    applyEnv({ NODE_ENV: "development", PAYMENTS_DEMO: "true" });
    expect(isDemoPaymentsEnabled()).toBe(true);
  });

  it("is refused in production even when PAYMENTS_DEMO is true", () => {
    applyEnv({ NODE_ENV: "production", PAYMENTS_DEMO: "true" });
    expect(isProduction()).toBe(true);
    expect(isDemoPaymentsEnabled()).toBe(false);
  });

  it("is disabled whenever Stripe is configured", () => {
    applyEnv({ NODE_ENV: "development", PAYMENTS_DEMO: "true", STRIPE_SECRET_KEY: "sk_test_123" });
    expect(isDemoPaymentsEnabled()).toBe(false);
  });

  it("requires PAYMENTS_DEMO to be exactly 'true'", () => {
    applyEnv({ NODE_ENV: "development", PAYMENTS_DEMO: "1" });
    expect(isDemoPaymentsEnabled()).toBe(false);
  });
});
