import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const lineItemSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(500).optional(),
  // Amount is in the currency's minor unit (fils for AED), matching Stripe.
  unitAmount: z.number().int().positive(),
  quantity: z.number().int().min(1).max(99),
});

const customerSchema = z.object({
  name: z.string().min(1).max(120),
  email: z.string().email().max(160),
  phone: z.string().min(3).max(40),
  address: z.string().min(3).max(300),
  city: z.string().min(1).max(80),
  country: z.string().min(1).max(80),
  notes: z.string().max(500).optional().default(""),
});

const checkoutSchema = z.object({
  items: z.array(lineItemSchema).min(1).max(100),
  customer: customerSchema,
  origin: z.string().url(),
  currency: z.string().length(3).default("aed"),
});

export type CheckoutInput = z.input<typeof checkoutSchema>;

export type CheckoutResult =
  | { mode: "stripe"; url: string; sessionId: string }
  | { mode: "demo"; reference: string; total: number };

/**
 * Creates a hosted payment session.
 *
 * When STRIPE_SECRET_KEY is configured the customer is redirected to Stripe's
 * hosted Checkout. Without a key the site runs a simulated "demo" payment so
 * the storefront stays fully functional until live keys are added.
 */
export const createCheckoutSession = createServerFn({ method: "POST" })
  .validator((data: CheckoutInput) => checkoutSchema.parse(data))
  .handler(async ({ data }): Promise<CheckoutResult> => {
    const total = data.items.reduce((sum, item) => sum + item.unitAmount * item.quantity, 0);
    const secret = typeof process !== "undefined" ? process.env?.["STRIPE_SECRET_KEY"] : undefined;

    if (!secret) {
      return {
        mode: "demo",
        reference: `DEMO-${Date.now().toString(36).toUpperCase()}`,
        total,
      };
    }

    const params = new URLSearchParams();
    params.set("mode", "payment");
    params.set(
      "success_url",
      `${data.origin}/checkout?status=success&session_id={CHECKOUT_SESSION_ID}`,
    );
    params.set("cancel_url", `${data.origin}/cart`);
    params.set("customer_email", data.customer.email);
    params.set("metadata[customer_name]", data.customer.name);
    params.set("metadata[customer_phone]", data.customer.phone);
    params.set(
      "metadata[shipping_address]",
      `${data.customer.address}, ${data.customer.city}, ${data.customer.country}`,
    );

    data.items.forEach((item, index) => {
      params.set(`line_items[${index}][quantity]`, String(item.quantity));
      params.set(`line_items[${index}][price_data][currency]`, data.currency);
      params.set(`line_items[${index}][price_data][unit_amount]`, String(item.unitAmount));
      params.set(`line_items[${index}][price_data][product_data][name]`, item.name);
      if (item.description) {
        params.set(`line_items[${index}][price_data][product_data][description]`, item.description);
      }
    });

    const response = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });

    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Stripe checkout failed (${response.status}): ${detail}`);
    }

    const session = (await response.json()) as { id?: string; url?: string | null };
    if (!session.url) throw new Error("Stripe did not return a checkout URL");

    return { mode: "stripe", url: session.url, sessionId: session.id ?? "" };
  });
