import { describe, expect, it } from "vitest";
import { assessOrderRisk, FRAUD_LIMITS } from "@/lib/fraud";

const base = {
  email: "customer@example.com",
  ip: "203.0.113.10",
  recentOrdersByEmail: 0,
  recentOrdersByIp: 0,
  subtotal: 20_000,
};

describe("assessOrderRisk", () => {
  it("allows normal orders", () => {
    const result = assessOrderRisk(base);
    expect(result.decision).toBe("allow");
    expect(result.reasons).toEqual([]);
  });

  it("flags email velocity for review", () => {
    const result = assessOrderRisk({ ...base, recentOrdersByEmail: 3 });
    expect(result.decision).toBe("review");
    expect(result.reasons).toContain("elevated_velocity_email");
  });

  it("blocks extreme email velocity", () => {
    const result = assessOrderRisk({
      ...base,
      recentOrdersByEmail: FRAUD_LIMITS.maxOrdersPerEmailWindow,
    });
    expect(result.decision).toBe("block");
    expect(result.reasons).toContain("high_velocity_email");
  });

  it("combines IP velocity and high value into a review", () => {
    const result = assessOrderRisk({
      ...base,
      recentOrdersByIp: 6,
      subtotal: FRAUD_LIMITS.highValueThreshold,
    });
    expect(result.decision).toBe("review");
    expect(result.score).toBe(45);
    expect(result.reasons).toEqual(
      expect.arrayContaining(["elevated_velocity_ip", "high_value_order"]),
    );
  });

  it("penalises disposable email domains", () => {
    const result = assessOrderRisk({
      ...base,
      email: "fraud@mailinator.com",
      subtotal: FRAUD_LIMITS.highValueThreshold,
    });
    expect(result.reasons).toContain("disposable_email");
    expect(result.decision).toBe("review");
  });

  it("flags missing IP addresses", () => {
    const result = assessOrderRisk({ ...base, ip: "" });
    expect(result.reasons).toContain("missing_ip");
  });
});
