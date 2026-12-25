import { createServerFn } from "@tanstack/react-start";
import { getRequestUrl } from "@tanstack/react-start/server";
import { z } from "zod";
import { buildCheckoutLines, CheckoutError, totalLines } from "./checkout-core";
import { assessOrderRisk } from "./fraud";
import { PricingError, type CheckoutPricingQuote } from "./pricing";
import type { StripeLineItem } from "./payments.server";
import type { OrderStatus } from "./orders.server";

/**
 * Checkout server functions.
 *
 * Shopify mode (preferred when configured) resolves the local cart against live
 * Shopify variants and returns Shopify's hosted checkout URL. Shopify then owns
 * delivery, payment, orders, refunds and customer notifications.
 *
 * Stripe mode (legacy fallback when Shopify is not configured): everything
 * money-related is computed on the server from the authoritative catalogue and
 * persisted before the customer is sent to the payment provider. Orders only
 * become "paid" via a verified Stripe webhook or server-side reconciliation.
 */

const customerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(160),
  phone: z.string().trim().min(3).max(40),
  address: z.string().trim().min(3).max(300),
  city: z.string().trim().min(1).max(80),
  country: z.string().trim().min(1).max(80),
  emirate: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(500).default(""),
});

const checkoutItemSchema = z.object({
  productId: z.string().min(1).max(160),
  options: z.record(z.string().max(60), z.string().max(80)).optional(),
  quantity: z.number().int().min(1).max(99),
});

const startCheckoutSchema = z.object({
  items: z.array(checkoutItemSchema).min(1).max(50),
  customer: customerSchema,
  promoCode: z.string().trim().max(40).optional(),
  shippingRateId: z.string().trim().max(120).optional(),
});

const checkoutQuoteSchema = z.object({
  items: z.array(checkoutItemSchema).min(1).max(50),
  location: z.object({
    country: z.string().trim().min(1).max(80),
    emirate: z.string().trim().max(80).optional(),
    city: z.string().trim().max(80).optional(),
  }),
  promoCode: z.string().trim().max(40).optional(),
  shippingRateId: z.string().trim().max(120).optional(),
});

export type CheckoutQuoteInput = z.input<typeof checkoutQuoteSchema>;

export type CheckoutQuoteResult = {
  quote: CheckoutPricingQuote | null;
  error: string | null;
  promoError: string | null;
};

const shopifyCheckoutSchema = z.object({
  items: z.array(checkoutItemSchema).min(1).max(50),
  email: z.string().trim().email().max(160).optional(),
  note: z.string().trim().max(500).optional(),
});

export type StartShopifyCheckoutInput = z.input<typeof shopifyCheckoutSchema>;

export type StartShopifyCheckoutResult = {
  mode: "shopify";
  url: string;
  cartId: string;
};

/**
 * Creates a Shopify cart from the browser cart and returns the hosted checkout
 * URL. Prices, stock, discounts and totals are resolved by Shopify from variant
 * IDs, never from browser-supplied amounts.
 */
export const startShopifyCheckout = createServerFn({ method: "POST" })
  .validator((data: unknown) => shopifyCheckoutSchema.parse(data))
  .handler(async ({ data }): Promise<StartShopifyCheckoutResult> => {
    const shopify = await import("./shopify.server");
    if (!shopify.isShopifyConfigured()) {
      throw new Error("Shopify checkout is not configured yet.");
    }
    try {
      const cart = await shopify.createShopifyCheckout({
        lines: data.items,
        ...(data.email ? { email: data.email } : {}),
        ...(data.note ? { note: data.note } : {}),
      });
      return { mode: "shopify", url: cart.checkoutUrl, cartId: cart.cartId };
    } catch (error) {
      if (error instanceof shopify.ShopifyError) throw new Error(error.message);
      console.error("Failed to start Shopify checkout", error);
      throw new Error("Shopify checkout could not be started. Please try again.");
    }
  });

export type StartCheckoutInput = z.input<typeof startCheckoutSchema>;

export type StartCheckoutResult = {
  mode: "stripe";
  url: string;
  orderId: string;
  reference: string;
};

const resolveAppOrigin = (): string => {
  const configured = process.env["APP_ORIGIN"]?.trim();
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      console.error("APP_ORIGIN is not a valid URL; falling back to request origin");
    }
  }
  return new URL(getRequestUrl()).origin;
};

export const startCheckout = createServerFn({ method: "POST" })
  .validator((data: unknown) => startCheckoutSchema.parse(data))
  .handler(async ({ data }): Promise<StartCheckoutResult> => {
    const [catalog, orders, payments, promotions, auth, inventory, pricing] = await Promise.all([
      import("./catalog.server"),
      import("./orders.server"),
      import("./payments.server"),
      import("./promotions.server"),
      import("./auth.server"),
      import("./inventory.server"),
      import("./pricing.server"),
    ]);

    if (!payments.isStripeConfigured()) {
      throw new Error(
        "Online payment is not configured yet. Please contact us to place your order.",
      );
    }

    const user = await auth.getSessionUser();
    const { products } = await catalog.loadCatalogue();

    let lines;
    try {
      lines = buildCheckoutLines(products, data.items);
    } catch (error) {
      if (error instanceof CheckoutError) throw new Error(error.message);
      throw error;
    }
    const subtotal = totalLines(lines);
    const currency = "AED";
    const customer = {
      ...data.customer,
      emirate: data.customer.emirate?.trim() || undefined,
      notes: data.customer.notes ?? "",
    };
    const categoryById = new Map(products.map((product) => [product.id, product.category]));

    const promo = await promotions.evaluateForCheckout({
      lines: lines.map((line) => ({
        productId: line.productId,
        category: categoryById.get(line.productId),
        unitAmount: line.unitAmount,
        quantity: line.quantity,
      })),
      subtotal,
      promoCode: data.promoCode ?? null,
      customerEmail: customer.email,
    });
    if (data.promoCode && promo.rejectedCode) {
      throw new Error(promo.rejectionReason ?? "This discount code cannot be applied.");
    }
    const discount = Math.min(promo.discount, subtotal);
    let quote;
    try {
      quote = await pricing.quoteCheckoutWithConfig({
        subtotal,
        discount,
        itemQuantity: lines.reduce((sum, line) => sum + line.quantity, 0),
        location: {
          country: customer.country,
          emirate: customer.emirate,
          city: customer.city,
        },
        selectedShippingRateId: data.shippingRateId || null,
      });
    } catch (error) {
      if (error instanceof PricingError) throw new Error(error.message);
      throw error;
    }
    const total = quote.total;
    const promoName = promo.applied.map((item) => item.name).join(", ") || null;

    const ip = auth.clientIp();
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const risk = assessOrderRisk({
      email: customer.email,
      ip,
      recentOrdersByEmail: await orders.countRecentOrdersByEmail(customer.email, tenMinutesAgo),
      recentOrdersByIp: await orders.countRecentOrdersByIp(ip, tenMinutesAgo),
      subtotal: total,
    });
    if (risk.decision === "block") {
      await orders.recordFraudFlag({
        email: customer.email,
        ip,
        score: risk.score,
        decision: risk.decision,
        reasons: risk.reasons,
      });
      throw new Error(
        "We could not place this order online. Please contact our team to complete your purchase.",
      );
    }

    const reservationNow = new Date();
    const sessionExpiresAt = new Date(
      reservationNow.getTime() + inventory.STRIPE_SESSION_TTL_MINUTES * 60_000,
    );
    let order;
    try {
      order = await orders.createOrderWithReservation(
        {
          customer,
          lines,
          subtotal,
          discount,
          shippingRateId: quote.selectedShippingRateId,
          shippingName: quote.shippingName,
          shippingAmount: quote.shipping,
          taxRateBp: quote.taxRateBp,
          taxAmount: quote.taxAmount,
          taxInclusive: quote.taxInclusive,
          taxableAmount: quote.taxableAmount,
          promoCode: data.promoCode?.trim().toUpperCase() || null,
          promoName,
          appliedPromotions: promo.applied,
          userId: user?.id ?? null,
          ip: ip || null,
          currency,
          paymentMode: "stripe",
        },
        { now: reservationNow },
      );
    } catch (error) {
      if (error instanceof inventory.ReservationError) throw new Error(error.message);
      console.error("Failed to create reserved order", error);
      throw new Error("Could not create your order. Please try again.");
    }

    if (risk.decision === "review") {
      await orders.recordFraudFlag({
        orderId: order.id,
        email: customer.email,
        ip,
        score: risk.score,
        decision: risk.decision,
        reasons: risk.reasons,
      });
      await orders.recordAudit({
        actor: "system",
        action: "fraud.review_flagged",
        entity: "order",
        entityId: order.id,
        details: { score: risk.score, reasons: risk.reasons },
      });
    }

    try {
      let customerId: string | undefined;
      if (user) {
        customerId = user.stripeCustomerId ?? undefined;
        if (!customerId) {
          const stripeCustomer = await payments.createStripeCustomer({
            email: user.email,
            name: user.name,
            metadata: { user_id: user.id },
          });
          customerId = stripeCustomer.id;
          const { getDb, nowIso } = await import("./db.server");
          await getDb()
            .prepare("UPDATE users SET stripe_customer_id = ?, updated_at = ? WHERE id = ?")
            .run(customerId, nowIso(), user.id);
        }
      }

      let couponId: string | undefined;
      if (discount > 0) {
        const coupon = await payments.createStripeCoupon({
          amountOff: discount,
          currency: "aed",
          name: promoName ?? "Discount",
          idempotencyKey: `coupon_${order.id}`,
        });
        couponId = coupon.id;
      }

      const stripeLines: StripeLineItem[] = lines.map((line) => {
        const description =
          Object.entries(line.options)
            .map(([name, value]) => `${name}: ${value}`)
            .join(" · ") || undefined;
        return {
          name: line.name,
          ...(description ? { description } : {}),
          unitAmount: line.unitAmount,
          quantity: line.quantity,
          currency: "aed",
        };
      });
      if (quote.shipping > 0) {
        const shippingDescription =
          quote.shippingDescription ?? quote.shippingZoneName ?? undefined;
        stripeLines.push({
          name: quote.shippingName ?? "Delivery",
          ...(shippingDescription ? { description: shippingDescription } : {}),
          unitAmount: quote.shipping,
          quantity: 1,
          currency: "aed",
        });
      }
      if (!quote.taxInclusive && quote.taxAmount > 0) {
        stripeLines.push({
          name: "VAT",
          description: `VAT at ${quote.taxRateBp / 100}%`,
          unitAmount: quote.taxAmount,
          quantity: 1,
          currency: "aed",
        });
      }

      const session = await payments.createStripeCheckoutSession({
        orderId: order.id,
        reference: order.reference,
        customerEmail: customer.email,
        ...(customerId ? { customerId } : {}),
        ...(couponId ? { couponId } : {}),
        origin: resolveAppOrigin(),
        idempotencyKey: `checkout_${order.id}`,
        expiresAt: sessionExpiresAt,
        lines: stripeLines,
      });

      if (!session.url) throw new Error("Stripe did not return a checkout URL");
      await orders.setOrderPaymentRef(order.id, session.id);
      return { mode: "stripe", url: session.url, orderId: order.id, reference: order.reference };
    } catch (error) {
      console.error("Failed to create Stripe checkout session", error);
      await orders.setOrderStatus(order.id, "failed", "checkout_session_failed");
      throw new Error("Payment could not be started. Please try again.");
    }
  });

export type PaymentAvailability = {
  shopifyReady: boolean;
  stripeReady: boolean;
};

/**
 * Prices the cart for the checkout page's selected delivery location, promo
 * code and shipping option using the same server rules as startCheckout.
 */
export const getCheckoutQuote = createServerFn({ method: "POST" })
  .validator((data: unknown) => checkoutQuoteSchema.parse(data))
  .handler(async ({ data }): Promise<CheckoutQuoteResult> => {
    const [catalog, promotions, pricing] = await Promise.all([
      import("./catalog.server"),
      import("./promotions.server"),
      import("./pricing.server"),
    ]);
    const { products } = await catalog.loadCatalogue();

    let lines;
    try {
      lines = buildCheckoutLines(products, data.items);
    } catch (error) {
      if (error instanceof CheckoutError) throw new Error(error.message);
      throw error;
    }
    const subtotal = totalLines(lines);
    const categoryById = new Map(products.map((product) => [product.id, product.category]));

    const promo = await promotions.evaluateForCheckout({
      lines: lines.map((line) => ({
        productId: line.productId,
        category: categoryById.get(line.productId),
        unitAmount: line.unitAmount,
        quantity: line.quantity,
      })),
      subtotal,
      promoCode: data.promoCode ?? null,
      customerEmail: "",
    });
    const promoError =
      data.promoCode && promo.rejectedCode
        ? (promo.rejectionReason ?? "This discount code cannot be applied.")
        : null;
    const discount = promoError ? 0 : Math.min(promo.discount, subtotal);

    try {
      const quote = await pricing.quoteCheckoutWithConfig({
        subtotal,
        discount,
        itemQuantity: lines.reduce((sum, line) => sum + line.quantity, 0),
        location: {
          country: data.location.country,
          emirate: data.location.emirate,
          city: data.location.city,
        },
        selectedShippingRateId: data.shippingRateId || null,
      });
      return { quote, error: null, promoError };
    } catch (error) {
      if (error instanceof PricingError) return { quote: null, error: error.message, promoError };
      throw error;
    }
  });

/** Lets the checkout page describe the active payment path. */
export const getPaymentAvailability = createServerFn({ method: "GET" }).handler(
  async (): Promise<PaymentAvailability> => {
    const [payments, shopify] = await Promise.all([
      import("./payments.server"),
      import("./shopify.server"),
    ]);
    return {
      shopifyReady: shopify.isShopifyConfigured(),
      stripeReady: payments.isStripeConfigured(),
    };
  },
);

export type CheckoutStatusResult = {
  reference: string;
  status: OrderStatus;
  currency: string;
  subtotal: number;
  discount: number;
  total: number;
  paid: boolean;
};

const paymentRefSchema = z.object({
  sessionId: z.string().min(8).max(200),
});

const SETTLED_STATUSES: OrderStatus[] = [
  "paid",
  "fulfilled",
  "partially_refunded",
  "refunded",
  "disputed",
];

/**
 * Returns the minimal status of the order behind a Checkout Session. When the
 * webhook has not arrived yet it reconciles directly with Stripe server-side so
 * the customer sees the confirmation without waiting.
 */
export const getCheckoutStatus = createServerFn({ method: "POST" })
  .validator((data: unknown) => paymentRefSchema.parse(data))
  .handler(async ({ data }): Promise<CheckoutStatusResult | null> => {
    const orders = await import("./orders.server");
    const payments = await import("./payments.server");

    let order = await orders.getOrderByPaymentRef(data.sessionId);
    if (!order) return null;

    if (
      order.status === "pending" &&
      order.paymentMode === "stripe" &&
      payments.isStripeConfigured()
    ) {
      try {
        const session = await payments.retrieveStripeSession(data.sessionId);
        const sessionOrderId = session.metadata?.["order_id"] ?? session.client_reference_id;
        if (sessionOrderId === order.id) {
          if (session.status === "complete" && session.payment_status === "paid") {
            const updated = await orders.markOrderPaid({
              orderId: order.id,
              provider: "stripe",
              providerRef: session.id,
              paymentIntentId:
                typeof session.payment_intent === "string" ? session.payment_intent : null,
              ...(typeof session.amount_total === "number" ? { amount: session.amount_total } : {}),
              ...(typeof session.currency === "string" ? { currency: session.currency } : {}),
            });
            if (updated) order = updated;
            try {
              const email = await import("./email.server");
              await email.processEmailOutbox({ limit: 5 });
            } catch (error) {
              console.error("Email outbox processing failed after checkout confirmation", error);
            }
          } else if (session.status === "expired") {
            const updated = await orders.setOrderStatus(order.id, "expired", "stripe_session_expired");
            if (updated) order = updated;
          }
        }
      } catch (error) {
        console.error("Stripe session reconciliation failed", error);
      }
    }

    return {
      reference: order.reference,
      status: order.status,
      currency: order.currency,
      subtotal: order.subtotal,
      discount: order.discount,
      total: orders.orderTotal(order),
      paid: SETTLED_STATUSES.includes(order.status),
    };
  });
