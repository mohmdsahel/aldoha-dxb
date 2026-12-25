import { createFileRoute } from "@tanstack/react-router";

type StripeSessionObject = {
  id?: string;
  mode?: string;
  payment_status?: string;
  status?: string;
  payment_intent?: string | null;
  setup_intent?: string | null;
  amount_total?: number | null;
  currency?: string | null;
  metadata?: Record<string, string> | null;
  client_reference_id?: string | null;
};

type StripeRefundObject = {
  id?: string;
  payment_intent?: string | null;
  amount?: number;
  currency?: string | null;
  status?: string | null;
  reason?: string | null;
};

type StripeChargeObject = {
  id?: string;
  payment_intent?: string | null;
  amount_refunded?: number;
  currency?: string | null;
  refunds?: { data?: StripeRefundObject[] } | null;
};

type StripeDisputeObject = {
  id?: string;
  payment_intent?: string | null;
  amount?: number;
  currency?: string | null;
  status?: string | null;
  reason?: string | null;
  evidence_details?: { due_by?: number | null } | null;
  created?: number | null;
};

type StripeEvent = {
  id?: string;
  type?: string;
  data?: { object?: Record<string, unknown> };
};

const handleSessionPaid = async (session: StripeSessionObject) => {
  const orders = await import("@/lib/orders.server");
  if (!session.id) return;

  const metadataOrderId = session.metadata?.["order_id"];
  const order =
    (typeof metadataOrderId === "string" ? await orders.getOrder(metadataOrderId) : null) ??
    (await orders.getOrderByPaymentRef(session.id));

  if (!order) {
    console.error(`Stripe webhook: no order found for session ${session.id}`);
    return;
  }
  if (order.paymentRef && order.paymentRef !== session.id) {
    console.error(`Stripe webhook: session ${session.id} does not match order ${order.id}`);
    return;
  }
  if (!order.paymentRef) {
    await orders.setOrderPaymentRef(order.id, session.id);
  }

  await orders.markOrderPaid({
    orderId: order.id,
    provider: "stripe",
    providerRef: session.id,
    paymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : null,
    ...(typeof session.amount_total === "number" ? { amount: session.amount_total } : {}),
    ...(typeof session.currency === "string" ? { currency: session.currency } : {}),
  });
};

const handleSetupCompleted = async (session: StripeSessionObject) => {
  const userId = session.metadata?.["user_id"];
  if (!userId || !session.setup_intent) return;
  const payments = await import("@/lib/payments.server");
  const { getDb, nowIso } = await import("@/lib/db.server");
  const { randomUUID } = await import("node:crypto");

  const setupIntent = await payments.retrieveStripeSetupIntent(session.setup_intent);
  const paymentMethodId = setupIntent.payment_method;
  if (!paymentMethodId) return;
  const method = await payments.retrieveStripePaymentMethod(paymentMethodId);
  const db = getDb();
  const count = await db
    .prepare("SELECT COUNT(*) AS n FROM payment_methods WHERE user_id = ?")
    .get<{ n: string }>(userId);
  const existing = await db
    .prepare("SELECT id FROM payment_methods WHERE provider_ref = ?")
    .get<{ id: string }>(method.id);
  if (existing) return;
  await db.prepare(
    `INSERT INTO payment_methods (id, user_id, provider, provider_ref, brand, last4, exp_month, exp_year, is_default, created_at)
     VALUES (?, ?, 'stripe', ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    randomUUID(),
    userId,
    method.id,
    method.card?.brand ?? method.type ?? "card",
    method.card?.last4 ?? null,
    method.card?.exp_month ?? null,
    method.card?.exp_year ?? null,
    Number(count?.n ?? 0) === 0 ? 1 : 0,
    nowIso(),
  );
  await db.prepare(
    `INSERT INTO audit_logs (id, actor, action, entity, entity_id, details, created_at)
     VALUES (?, ?, 'payment_method.added', 'payment_method', ?, ?, ?)`,
  ).run(
    randomUUID(),
    `user:${userId}`,
    method.id,
    JSON.stringify({ brand: method.card?.brand ?? method.type, last4: method.card?.last4 }),
    nowIso(),
  );
};

const handleSessionStatus = async (session: StripeSessionObject, status: "failed" | "expired") => {
  const orders = await import("@/lib/orders.server");
  if (!session.id) return;
  const order = await orders.getOrderByPaymentRef(session.id);
  if (order && order.status === "pending") {
    await orders.setOrderStatus(order.id, status, `stripe_session_${status}`);
  }
};

export const Route = createFileRoute("/api/webhooks/stripe")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const payments = await import("@/lib/payments.server");
        const orders = await import("@/lib/orders.server");
        const returns = await import("@/lib/returns.server");

        const secret = payments.stripeWebhookSecret();
        if (!secret) {
          return Response.json({ error: "Webhook not configured" }, { status: 503 });
        }

        const payload = await request.text();
        const signature = request.headers.get("stripe-signature");
        if (!payments.verifyStripeSignature(payload, signature, secret)) {
          return Response.json({ error: "Invalid signature" }, { status: 400 });
        }

        let event: StripeEvent;
        try {
          event = JSON.parse(payload) as StripeEvent;
        } catch {
          return Response.json({ error: "Invalid payload" }, { status: 400 });
        }
        if (!event.id || !event.type) {
          return Response.json({ error: "Invalid event" }, { status: 400 });
        }

        if (await orders.hasProcessedWebhook("stripe", event.id)) {
          return Response.json({ received: true, duplicate: true });
        }

        try {
          const object = event.data?.object ?? {};
          const session = object as StripeSessionObject;
          switch (event.type) {
            case "checkout.session.completed":
              if (session.mode === "setup") {
                await handleSetupCompleted(session);
              } else if (session.payment_status === "paid") {
                await handleSessionPaid(session);
              }
              break;
            case "checkout.session.async_payment_succeeded":
              await handleSessionPaid(session);
              break;
            case "checkout.session.async_payment_failed":
              await handleSessionStatus(session, "failed");
              break;
            case "checkout.session.expired":
              await handleSessionStatus(session, "expired");
              break;
            case "refund.created":
            case "refund.updated":
              await returns.syncRefundFromProvider(object as StripeRefundObject);
              break;
            case "charge.refunded": {
              const charge = object as StripeChargeObject;
              for (const refund of charge.refunds?.data ?? []) {
                await returns.syncRefundFromProvider(refund);
              }
              break;
            }
            case "charge.dispute.created":
            case "charge.dispute.updated":
            case "charge.dispute.closed":
              await returns.syncDisputeFromProvider(object as StripeDisputeObject);
              break;
            default:
              break;
          }
          await orders.recordWebhookEvent("stripe", event.id, event.type);
        } catch (error) {
          console.error(`Failed to process Stripe webhook ${event.type}`, error);
          // Non-2xx makes Stripe retry the delivery later.
          return Response.json({ error: "Processing failed" }, { status: 500 });
        }

        try {
          const email = await import("@/lib/email.server");
          await email.processEmailOutbox({ limit: 10 });
        } catch (error) {
          console.error("Email outbox processing failed after Stripe webhook", error);
        }

        return Response.json({ received: true });
      },
    },
  },
});
