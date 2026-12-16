import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyStripeSignature } from "@/lib/payments.server";

const now = 1_760_000_000;

const sign = (payload: string, secret: string, timestamp: number) =>
  createHmac("sha256", secret).update(`${timestamp}.${payload}`, "utf8").digest("hex");

describe("verifyStripeSignature", () => {
  const payload = '{"id":"evt_123","type":"checkout.session.completed"}';
  const secret = "whsec_test_secret";

  it("accepts a valid signature", () => {
    const header = `t=${now},v1=${sign(payload, secret, now)}`;
    expect(verifyStripeSignature(payload, header, secret, 300, now)).toBe(true);
  });

  it("rejects a wrong secret", () => {
    const header = `t=${now},v1=${sign(payload, "other", now)}`;
    expect(verifyStripeSignature(payload, header, secret, 300, now)).toBe(false);
  });

  it("rejects a tampered payload", () => {
    const header = `t=${now},v1=${sign(payload, secret, now)}`;
    expect(verifyStripeSignature(`${payload} `, header, secret, 300, now)).toBe(false);
  });

  it("rejects a stale timestamp", () => {
    const old = now - 301;
    const header = `t=${old},v1=${sign(payload, secret, old)}`;
    expect(verifyStripeSignature(payload, header, secret, 300, now)).toBe(false);
  });

  it("accepts when any rotated v1 signature matches", () => {
    const header = `t=${now},v1=${sign(payload, "old", now)},v1=${sign(payload, secret, now)}`;
    expect(verifyStripeSignature(payload, header, secret, 300, now)).toBe(true);
  });

  it("rejects missing or malformed headers", () => {
    expect(verifyStripeSignature(payload, null, secret, 300, now)).toBe(false);
    expect(verifyStripeSignature(payload, "garbage", secret, 300, now)).toBe(false);
    expect(verifyStripeSignature(payload, `t=${now}`, secret, 300, now)).toBe(false);
  });
});
