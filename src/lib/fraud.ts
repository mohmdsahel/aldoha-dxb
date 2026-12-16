export type RiskInput = {
  email: string;
  ip: string;
  /** Number of orders placed with the same email in the last 10 minutes. */
  recentOrdersByEmail: number;
  /** Number of orders placed from the same IP in the last 10 minutes. */
  recentOrdersByIp: number;
  /** Total order amount in minor units. */
  subtotal: number;
};

export type RiskDecision = "allow" | "review" | "block";

export type RiskAssessment = {
  score: number;
  decision: RiskDecision;
  reasons: string[];
};

export const FRAUD_LIMITS = {
  maxOrdersPerEmailWindow: 5,
  maxOrdersPerIpWindow: 12,
  highValueThreshold: 500_000, // AED 5,000
  reviewScore: 25,
  blockScore: 60,
} as const;

export const assessOrderRisk = (input: RiskInput): RiskAssessment => {
  const reasons: string[] = [];
  let score = 0;

  if (input.recentOrdersByEmail >= FRAUD_LIMITS.maxOrdersPerEmailWindow) {
    score += 60;
    reasons.push("high_velocity_email");
  } else if (input.recentOrdersByEmail >= 3) {
    score += 25;
    reasons.push("elevated_velocity_email");
  }

  if (input.recentOrdersByIp >= FRAUD_LIMITS.maxOrdersPerIpWindow) {
    score += 60;
    reasons.push("high_velocity_ip");
  } else if (input.recentOrdersByIp >= 6) {
    score += 20;
    reasons.push("elevated_velocity_ip");
  }

  if (input.subtotal >= FRAUD_LIMITS.highValueThreshold) {
    score += 25;
    reasons.push("high_value_order");
  }

  const email = input.email.toLowerCase();
  const [localPart, domain] = email.split("@");
  if (domain && /(mailinator|tempmail|guerrillamail|10minutemail|yopmail)/i.test(domain)) {
    score += 30;
    reasons.push("disposable_email");
  }
  if (localPart && localPart.length > 64) {
    score += 10;
    reasons.push("unusual_email");
  }
  if (!input.ip) {
    score += 10;
    reasons.push("missing_ip");
  }

  const decision: RiskDecision =
    score >= FRAUD_LIMITS.blockScore
      ? "block"
      : score >= FRAUD_LIMITS.reviewScore
        ? "review"
        : "allow";

  return { score: Math.min(score, 100), decision, reasons };
};
