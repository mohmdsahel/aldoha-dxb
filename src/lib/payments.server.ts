import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Stripe integration helpers (server-only).
 *
 * The platform never touches raw card data: payments are collected on Stripe's
 * hosted Checkout page, which keeps the merchant in PCI DSS SAQ-A scope.
 */

export type StripeLineItem = {
  name: string;
  description?: string;
  unitAmount: number; // minor unit
  quantity: number;
  currency: string;
};

export type StripeSession = {
  id: string;
  url?: string | null;
  mode?: string | null;
  status?: string | null;
  payment_status?: string | null;
  payment_intent?: string | null;
  setup_intent?: string | null;
  customer?: string | null;
  amount_total?: number | null;
  currency?: string | null;
  metadata?: Record<string, string> | null;
  client_reference_id?: string | null;
};

export const stripeSecretKey = () => process.env["STRIPE_SECRET_KEY"]?.trim() || null;
export const stripeWebhookSecret = () => process.env["STRIPE_WEBHOOK_SECRET"]?.trim() || null;
export const isStripeConfigured = () => stripeSecretKey() !== null;

/** True when the server is running in production. */
export const isProduction = () => process.env["NODE_ENV"] === "production";

/**
 * Simulated payments are opt-in for local development only. They are refused in
 * production (regardless of PAYMENTS_DEMO) and whenever Stripe is configured.
 */
export const isDemoPaymentsEnabled = () =>
  !isProduction() && !isStripeConfigured() && process.env["PAYMENTS_DEMO"] === "true";

const STRIPE_API = "https://api.stripe.com/v1";

const stripeRequest = async <T>(
  path: string,
  init: { method: "GET" | "POST"; body?: URLSearchParams; idempotencyKey?: string },
): Promise<T> => {
  const secret = stripeSecretKey();
  if (!secret) throw new Error("Stripe is not configured");

  const headers: Record<string, string> = {
    Authorization: `Bearer ${secret}`,
  };
  if (init.body) headers["Content-Type"] = "application/x-www-form-urlencoded";
  if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;

  const response = await fetch(`${STRIPE_API}${path}`, {
    method: init.method,
    headers,
    ...(init.body ? { body: init.body.toString() } : {}),
  });

  if (!response.ok) {
    // Log provider detail server-side only; never leak it to the browser.
    const detail = await response.text().catch(() => "");
    console.error(
      `Stripe request failed (${response.status} ${path}): ${detail.slice(0, 2000)}`,
    );
    throw new Error(`Payment provider request failed (${response.status})`);
  }

  return (await response.json()) as T;
};

export const createStripeCheckoutSession = async (input: {
  orderId: string;
  reference: string;
  customerEmail: string;
  customerId?: string | undefined;
  lines: StripeLineItem[];
  origin: string;
  idempotencyKey: string;
  couponId?: string | undefined;
}): Promise<StripeSession> => {
  const params = new URLSearchParams();
  params.set("mode", "payment");
  params.set("success_url", `${input.origin}/checkout?status=success&session_id={CHECKOUT_SESSION_ID}`);
  params.set("cancel_url", `${input.origin}/cart`);
  if (input.customerId) {
    params.set("customer", input.customerId);
    params.set("payment_intent_data[setup_future_usage]", "off_session");
  } else {
    params.set("customer_email", input.customerEmail);
  }
  params.set("client_reference_id", input.orderId);
  params.set("metadata[order_id]", input.orderId);
  params.set("metadata[reference]", input.reference);
  params.set("payment_intent_data[metadata][order_id]", input.orderId);
  params.set("payment_intent_data[metadata][reference]", input.reference);
  if (input.couponId) params.set("discounts[0][coupon]", input.couponId);

  input.lines.forEach((item, index) => {
    params.set(`line_items[${index}][quantity]`, String(item.quantity));
    params.set(`line_items[${index}][price_data][currency]`, item.currency.toLowerCase());
    params.set(`line_items[${index}][price_data][unit_amount]`, String(item.unitAmount));
    params.set(`line_items[${index}][price_data][product_data][name]`, item.name);
    if (item.description) {
      params.set(`line_items[${index}][price_data][product_data][description]`, item.description);
    }
  });

  return stripeRequest<StripeSession>("/checkout/sessions", {
    method: "POST",
    body: params,
    idempotencyKey: input.idempotencyKey,
  });
};

export type StripeCoupon = { id: string };

export const createStripeCoupon = async (input: {
  amountOff: number;
  currency: string;
  name: string;
  idempotencyKey?: string;
}): Promise<StripeCoupon> => {
  const params = new URLSearchParams();
  params.set("amount_off", String(input.amountOff));
  params.set("currency", input.currency.toLowerCase());
  params.set("duration", "once");
  params.set("name", input.name);
  return stripeRequest<StripeCoupon>("/coupons", {
    method: "POST",
    body: params,
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
  });
};

export type StripeCustomer = { id: string; email?: string | null };

export const createStripeCustomer = async (input: {
  email: string;
  name: string;
  metadata?: Record<string, string>;
}): Promise<StripeCustomer> => {
  const params = new URLSearchParams();
  params.set("email", input.email);
  params.set("name", input.name);
  for (const [key, value] of Object.entries(input.metadata ?? {})) {
    params.set(`metadata[${key}]`, value);
  }
  return stripeRequest<StripeCustomer>("/customers", { method: "POST", body: params });
};

export const createStripeSetupSession = async (input: {
  customerId: string;
  origin: string;
  userId: string;
  idempotencyKey: string;
}): Promise<StripeSession> => {
  const params = new URLSearchParams();
  params.set("mode", "setup");
  params.set("customer", input.customerId);
  params.set("success_url", `${input.origin}/account?tab=payment-methods&setup=success`);
  params.set("cancel_url", `${input.origin}/account?tab=payment-methods`);
  params.set("metadata[user_id]", input.userId);
  params.set("metadata[purpose]", "setup");
  return stripeRequest<StripeSession>("/checkout/sessions", {
    method: "POST",
    body: params,
    idempotencyKey: input.idempotencyKey,
  });
};

export type StripeSetupIntent = { id: string; payment_method?: string | null };

export const retrieveStripeSetupIntent = (id: string): Promise<StripeSetupIntent> =>
  stripeRequest<StripeSetupIntent>(`/setup_intents/${encodeURIComponent(id)}`, { method: "GET" });

export type StripePaymentMethod = {
  id: string;
  type?: string | null;
  card?: {
    brand?: string | null;
    last4?: string | null;
    exp_month?: number | null;
    exp_year?: number | null;
  } | null;
};

export const retrieveStripePaymentMethod = (id: string): Promise<StripePaymentMethod> =>
  stripeRequest<StripePaymentMethod>(`/payment_methods/${encodeURIComponent(id)}`, {
    method: "GET",
  });

export const detachStripePaymentMethod = (id: string): Promise<{ id: string }> =>
  stripeRequest<{ id: string }>(`/payment_methods/${encodeURIComponent(id)}/detach`, {
    method: "POST",
    body: new URLSearchParams(),
  });

export const retrieveStripeSession = (sessionId: string): Promise<StripeSession> =>
  stripeRequest<StripeSession>(`/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    method: "GET",
  });

export type StripeRefund = {
  id: string;
  amount: number;
  currency: string;
  status: string | null;
  payment_intent: string | null;
  reason: string | null;
};

export const createStripeRefund = async (input: {
  paymentIntentId: string;
  amount?: number; // omit for a full refund
  reason?: "duplicate" | "fraudulent" | "requested_by_customer";
  idempotencyKey?: string;
}): Promise<StripeRefund> => {
  const params = new URLSearchParams();
  params.set("payment_intent", input.paymentIntentId);
  if (input.amount !== undefined) params.set("amount", String(input.amount));
  if (input.reason) params.set("reason", input.reason);

  return stripeRequest<StripeRefund>("/refunds", {
    method: "POST",
    body: params,
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
  });
};

/**
 * Verifies a Stripe webhook signature header (`t=...,v1=...`) per Stripe's
 * documented scheme: HMAC-SHA256 of `${timestamp}.${payload}`.
 */
export const verifyStripeSignature = (
  payload: string,
  signatureHeader: string | null,
  secret: string,
  toleranceSeconds = 300,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean => {
  if (!signatureHeader || !secret) return false;

  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of signatureHeader.split(",")) {
    const [key, ...rest] = part.trim().split("=");
    const value = rest.join("=");
    if (key === "t") {
      const parsed = Number(value);
      if (Number.isInteger(parsed)) timestamp = parsed;
    } else if (key === "v1" && value) {
      signatures.push(value);
    }
  }

  if (timestamp === null || signatures.length === 0) return false;
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false;

  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`, "utf8")
    .digest("hex");
  const expectedBuffer = Buffer.from(expected, "utf8");

  return signatures.some((candidate) => {
    const candidateBuffer = Buffer.from(candidate, "utf8");
    return (
      candidateBuffer.length === expectedBuffer.length &&
      timingSafeEqual(candidateBuffer, expectedBuffer)
    );
  });
};
