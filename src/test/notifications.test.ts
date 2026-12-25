import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb } from "@/lib/db.server";
import {
  emailVerificationEmail,
  orderCancelledEmail,
  orderConfirmationEmail,
  passwordResetEmail,
  refundIssuedEmail,
  returnUpdateEmail,
  shipmentDeliveredEmail,
  shipmentShippedEmail,
  type EmailSeller,
} from "@/lib/email-templates";
import {
  emailConfig,
  enqueueEmailInTransaction,
  getEmailConfigStatus,
  getEmailStats,
  isEmailConfigured,
  listEmailOutbox,
  processEmailOutbox,
  resendEmailRow,
  retryFailedEmailRows,
  sendViaResend,
  type EmailTransport,
  type OutgoingEmail,
} from "@/lib/email.server";
import { createOrder, markOrderPaid } from "@/lib/orders.server";
import { formatMoneyMinor } from "@/lib/pricing";
import { saveTaxSettings } from "@/lib/pricing.server";
import { cleanupTestDatabase, createTestDatabase, type TestDatabase } from "./db-helper";

let pg: TestDatabase | undefined;
let product: { id: string; sku: string; name: string };

const seller: EmailSeller = {
  name: "Al Doha General Trading LLC",
  email: "orders@aldohageneral.ae",
  phone: "+971 50 123 4567",
  address: "Office 123, Deira, Dubai, UAE",
};

const rowById = async (id: string) => {
  const row = await openDb()
    .prepare("SELECT * FROM email_outbox WHERE id = ?")
    .get<{
      id: string;
      status: string;
      attempts: number;
      max_attempts: number;
      last_error: string | null;
      next_attempt_at: string;
      provider_message_id: string | null;
      sent_at: string | null;
      to_email: string;
    }>(id);
  if (!row) throw new Error(`Expected email outbox row ${id}`);
  return row;
};

const countOutbox = async () => {
  const row = await openDb()
    .prepare("SELECT COUNT(*) AS n FROM email_outbox")
    .get<{ n: string }>();
  return Number(row?.n ?? 0);
};

const jsonResponse = (body: unknown, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  }) as unknown as Response;

beforeAll(async () => {
  process.env["APP_ORIGIN"] = "https://shop.aldoha.test";
  pg = await createTestDatabase();
  const db = openDb();
  const row = await db
    .prepare("SELECT id, sku, name FROM products LIMIT 1")
    .get<{ id: string; sku: string; name: string }>();
  if (!row) throw new Error("Expected seeded products");
  product = row;
  await saveTaxSettings(
    {
      vatEnabled: true,
      vatRateBp: 500,
      pricesIncludeVat: true,
      sellerName: seller.name,
      sellerTrn: "100000000000003",
      sellerAddress: seller.address,
      sellerEmail: seller.email,
      sellerPhone: seller.phone,
    },
    "test",
  );
});

beforeEach(async () => {
  await openDb().prepare("DELETE FROM email_outbox").run();
  delete process.env["RESEND_API_KEY"];
  delete process.env["EMAIL_FROM"];
  delete process.env["EMAIL_REPLY_TO"];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await cleanupTestDatabase(pg);
  delete process.env["APP_ORIGIN"];
});

describe("transactional email templates", () => {
  it("escapes user content and renders order confirmation details", () => {
    const content = orderConfirmationEmail({
      customerName: "Aisha <script>alert(1)</script>",
      orderReference: "AD-20261222-TEST01",
      currency: "AED",
      lines: [
        {
          name: "Floor Mat <b>Pro</b>",
          options: { Color: "Black & Gold" },
          quantity: 2,
          lineTotal: 10000,
        },
      ],
      subtotal: 10000,
      discount: 0,
      shippingName: "Standard delivery",
      shippingAmount: 2500,
      taxRateBp: 500,
      taxAmount: 595,
      taxInclusive: true,
      total: 12500,
      deliveryAddress: "Aisha\n123 Street\nDubai, United Arab Emirates",
      notes: "Ring bell & knock <now>",
      invoiceNumber: "INV-2026-000001",
      invoiceUrl: "https://shop.aldoha.test/documents/inv-1",
      orderUrl: "https://shop.aldoha.test/account?tab=orders",
      seller,
    });
    expect(content.subject).toContain("AD-20261222-TEST01");
    expect(content.html).not.toMatch(/<script>/);
    expect(content.html).not.toContain("<b>Pro</b>");
    expect(content.html).toContain("&lt;script&gt;");
    expect(content.html).toContain("Black &amp; Gold");
    expect(content.html).toContain("Ring bell &amp; knock &lt;now&gt;");
    expect(content.html).toContain("INV-2026-000001");
    expect(content.html).toContain("https://shop.aldoha.test/documents/inv-1");
    expect(content.text).toContain("- Floor Mat <b>Pro</b> (Color: Black & Gold) × 2");
    expect(content.text).toContain(`Total: ${formatMoneyMinor(12500, "AED")}`);
    expect(content.text).toContain("Tax invoice: INV-2026-000001");
    expect(content.text).toContain("Invoice: https://shop.aldoha.test/documents/inv-1");
  });

  it("renders shipment, cancellation, refund and return updates", () => {
    const shipped = shipmentShippedEmail({
      customerName: "Omar",
      orderReference: "AD-20261222-SHIP01",
      shipmentReference: "SHP-20261222-ABC123",
      carrier: "DHL",
      service: "Express",
      trackingNumber: "TRK-1",
      trackingUrl: "https://track.example/TRK-1?a=1&b=2",
      items: [{ name: "Mud Flap", options: { Position: "Rear" }, quantity: 2 }],
      remainingItems: 1,
      orderUrl: "https://shop.aldoha.test/account?tab=orders",
      seller,
    });
    expect(shipped.subject).toContain("has shipped");
    expect(shipped.html).toContain("DHL — Express");
    expect(shipped.html).toContain("TRK-1");
    expect(shipped.html).toContain("Track shipment");
    expect(shipped.html).toContain("https://track.example/TRK-1?a=1&amp;b=2");
    expect(shipped.html).toContain("1 item(s) from your order will follow");
    expect(shipped.text).toContain("- Mud Flap (Position: Rear) × 2");

    const delivered = shipmentDeliveredEmail({
      customerName: "Omar",
      orderReference: "AD-20261222-SHIP01",
      shipmentReference: "SHP-20261222-ABC123",
      seller,
    });
    expect(delivered.subject).toContain("delivered");
    expect(delivered.html).toContain("has been delivered");

    const cancelled = orderCancelledEmail({
      customerName: "Omar",
      orderReference: "AD-20261222-CANCEL1",
      reason: "Customer <request>",
      currency: "AED",
      refundAmount: 12500,
      restocked: true,
      orderUrl: "https://shop.aldoha.test/account?tab=orders",
      seller,
    });
    expect(cancelled.subject).toContain("cancelled");
    expect(cancelled.html).toContain("Customer &lt;request&gt;");
    expect(cancelled.html).toContain(formatMoneyMinor(12500, "AED"));
    expect(cancelled.html).toContain("returned to our stock");
    expect(cancelled.text).toContain("Reason: Customer <request>");

    const refund = refundIssuedEmail({
      customerName: "Omar",
      orderReference: "AD-20261222-CANCEL1",
      currency: "AED",
      amount: 12500,
      reason: "Order cancelled",
      creditNoteNumber: "CN-2026-000001",
      creditNoteUrl: "https://shop.aldoha.test/documents/cn-1",
      seller,
    });
    expect(refund.subject).toContain("Refund issued");
    expect(refund.html).toContain("CN-2026-000001");
    expect(refund.html).toContain("https://shop.aldoha.test/documents/cn-1");
    expect(refund.text).toContain(`Refund amount: ${formatMoneyMinor(12500, "AED")}`);

    const approved = returnUpdateEmail({
      customerName: "Omar",
      orderReference: "AD-20261222-CANCEL1",
      returnReference: "RET-20261222-0001",
      status: "approved",
      adminNote: "Send it back <today>",
      items: [{ name: "Mud Flap", quantity: 1 }],
      seller,
    });
    expect(approved.subject).toContain("Return RET-20261222-0001 approved");
    expect(approved.html).toContain("Send it back &lt;today&gt;");
    expect(approved.html).toContain("Mud Flap × 1");

    const unknown = returnUpdateEmail({
      customerName: "Omar",
      orderReference: "AD-20261222-CANCEL1",
      returnReference: "RET-20261222-0001",
      status: "inspecting",
      items: [],
      seller,
    });
    expect(unknown.html).toContain("The status of your return has been updated.");
  });

  it("renders password reset and email verification links", () => {
    const reset = passwordResetEmail({
      customerName: "Omar",
      resetUrl: "https://shop.aldoha.test/reset-password?token=abc&x=1",
      expiresMinutes: 60,
      seller,
    });
    expect(reset.subject).toContain("Reset your password");
    expect(reset.html).toContain("valid for 60 minutes");
    expect(reset.html).toContain("https://shop.aldoha.test/reset-password?token=abc&amp;x=1");
    expect(reset.text).toContain("https://shop.aldoha.test/reset-password?token=abc&x=1");

    const verify = emailVerificationEmail({
      customerName: "Omar",
      verifyUrl: "https://shop.aldoha.test/verify-email?token=xyz",
      expiresHours: 24,
      seller,
    });
    expect(verify.subject).toContain("Verify your email");
    expect(verify.html).toContain("valid for 24 hours");
    expect(verify.text).toContain("https://shop.aldoha.test/verify-email?token=xyz");
  });
});

describe("email configuration and Resend transport", () => {
  it("reports configuration from environment variables", () => {
    expect(isEmailConfigured()).toBe(false);
    expect(emailConfig()).toBeNull();
    expect(getEmailConfigStatus()).toMatchObject({
      configured: false,
      provider: "resend",
      apiKeyConfigured: false,
      fromConfigured: false,
    });

    process.env["RESEND_API_KEY"] = "re_test_key";
    expect(isEmailConfigured()).toBe(false);

    process.env["EMAIL_FROM"] = "Al Doha <orders@aldohageneral.ae>";
    process.env["EMAIL_REPLY_TO"] = "support@aldohageneral.ae";
    expect(isEmailConfigured()).toBe(true);
    expect(emailConfig()).toEqual({
      apiKey: "re_test_key",
      from: "Al Doha <orders@aldohageneral.ae>",
      replyTo: "support@aldohageneral.ae",
    });
    expect(getEmailConfigStatus()).toEqual({
      configured: true,
      provider: "resend",
      from: "Al Doha <orders@aldohageneral.ae>",
      replyTo: "support@aldohageneral.ae",
      apiKeyConfigured: true,
      fromConfigured: true,
    });
  });

  it("posts the expected payload to Resend and surfaces provider errors", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ id: "re_msg_1" }));
    vi.stubGlobal("fetch", fetchMock);
    const message: OutgoingEmail = {
      to: "buyer@example.com",
      subject: "Order confirmed",
      html: "<p>Hello</p>",
      text: "Hello",
    };
    const result = await sendViaResend(message, {
      apiKey: "re_test_key",
      from: "Al Doha <orders@aldohageneral.ae>",
      replyTo: "support@aldohageneral.ae",
    });
    expect(result).toEqual({ id: "re_msg_1" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer re_test_key");
    expect(JSON.parse(String(init.body))).toEqual({
      from: "Al Doha <orders@aldohageneral.ae>",
      to: ["buyer@example.com"],
      subject: "Order confirmed",
      html: "<p>Hello</p>",
      text: "Hello",
      reply_to: "support@aldohageneral.ae",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ message: "Invalid `from` field" }, 422)),
    );
    await expect(
      sendViaResend(message, { apiKey: "re_test_key", from: "bad", replyTo: null }),
    ).rejects.toThrow(/Resend rejected the email \(422\)/);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ECONNRESET");
      }),
    );
    await expect(
      sendViaResend(message, { apiKey: "re_test_key", from: "bad", replyTo: null }),
    ).rejects.toThrow(/Could not reach Resend: ECONNRESET/);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({})),
    );
    await expect(
      sendViaResend(message, { apiKey: "re_test_key", from: "bad", replyTo: null }),
    ).rejects.toThrow(/did not return a message ID/);
  });
});

describe("email outbox", () => {
  it("deduplicates enqueue keys and lowercases recipients", async () => {
    const db = openDb();
    const now = new Date("2026-12-22T10:00:00.000Z");
    const first = await enqueueEmailInTransaction(db, {
      template: "order-confirmation",
      toEmail: " Buyer@Example.com ",
      toName: "Buyer",
      subject: "Hi",
      html: "<p>Hi</p>",
      text: "Hi",
      dedupeKey: "order-confirmed:o1",
      now,
    });
    const second = await enqueueEmailInTransaction(db, {
      template: "order-confirmation",
      toEmail: "buyer@example.com",
      subject: "Hi again",
      html: "<p>Hi</p>",
      text: "Hi",
      dedupeKey: "order-confirmed:o1",
      now,
    });
    expect(first.queued).toBe(true);
    expect(second).toEqual({ id: first.id, queued: false });
    expect(await countOutbox()).toBe(1);
    expect((await rowById(first.id)).to_email).toBe("buyer@example.com");
    await expect(
      enqueueEmailInTransaction(db, {
        template: "bad",
        toEmail: "not-an-email",
        subject: "x",
        html: "x",
        text: "x",
      }),
    ).rejects.toThrow(/valid recipient/);
  });

  it("leaves emails queued while Resend is unconfigured", async () => {
    const db = openDb();
    await enqueueEmailInTransaction(db, {
      template: "test",
      toEmail: "a@example.com",
      subject: "A",
      html: "A",
      text: "A",
    });
    await enqueueEmailInTransaction(db, {
      template: "test",
      toEmail: "b@example.com",
      subject: "B",
      html: "B",
      text: "B",
    });
    const result = await processEmailOutbox({ limit: 10 });
    expect(result).toMatchObject({
      configured: false,
      processed: 0,
      sent: 0,
      remainingQueued: 2,
    });
    const nullTransport = await processEmailOutbox({ transport: null });
    expect(nullTransport.configured).toBe(false);
    expect(await countOutbox()).toBe(2);
    expect(await listEmailOutbox({ status: "queued" })).toHaveLength(2);
  });

  it("sends due emails once and records provider ids", async () => {
    const db = openDb();
    const now = new Date("2026-12-22T10:00:00.000Z");
    const { id } = await enqueueEmailInTransaction(db, {
      template: "test",
      toEmail: "a@example.com",
      subject: "Hello",
      html: "<p>Hello</p>",
      text: "Hello",
      now,
    });
    const transport: EmailTransport = vi.fn(async (message) => ({
      id: `resend_${message.to}`,
    }));
    const result = await processEmailOutbox({ transport, now, limit: 10 });
    expect(result).toMatchObject({
      configured: true,
      processed: 1,
      sent: 1,
      failed: 0,
      deferred: 0,
      remainingQueued: 0,
      errors: [],
    });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith({
      to: "a@example.com",
      subject: "Hello",
      html: "<p>Hello</p>",
      text: "Hello",
    });
    const sentRow = await rowById(id);
    expect(sentRow.status).toBe("sent");
    expect(sentRow.attempts).toBe(1);
    expect(sentRow.provider_message_id).toBe("resend_a@example.com");
    expect(new Date(sentRow.sent_at!).toISOString()).toBe(now.toISOString());

    const secondRun = await processEmailOutbox({ transport, now, limit: 10 });
    expect(secondRun.processed).toBe(0);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("defers failures with exponential backoff and stops at max attempts", async () => {
    const db = openDb();
    const t0 = new Date("2026-12-22T10:00:00.000Z");
    const { id } = await enqueueEmailInTransaction(db, {
      template: "test",
      toEmail: "a@example.com",
      subject: "Hello",
      html: "Hello",
      text: "Hello",
      maxAttempts: 2,
      now: t0,
    });
    const failing: EmailTransport = vi.fn(async () => {
      throw new Error("Resend rejected the email (500): upstream down");
    });

    const first = await processEmailOutbox({ transport: failing, now: t0 });
    expect(first).toMatchObject({ processed: 1, sent: 0, deferred: 1, failed: 0 });
    expect(first.errors[0]?.error).toContain("(500)");
    const deferredRow = await rowById(id);
    expect(deferredRow.status).toBe("queued");
    expect(deferredRow.attempts).toBe(1);
    expect(deferredRow.last_error).toContain("upstream down");
    expect(new Date(deferredRow.next_attempt_at).toISOString()).toBe("2026-12-22T10:01:00.000Z");

    const tooSoon = await processEmailOutbox({
      transport: failing,
      now: new Date("2026-12-22T10:00:30.000Z"),
    });
    expect(tooSoon.processed).toBe(0);
    expect(failing).toHaveBeenCalledTimes(1);

    const final = await processEmailOutbox({
      transport: failing,
      now: new Date("2026-12-22T10:02:00.000Z"),
    });
    expect(final).toMatchObject({ processed: 1, sent: 0, deferred: 0, failed: 1 });
    const failedRow = await rowById(id);
    expect(failedRow.status).toBe("failed");
    expect(failedRow.attempts).toBe(2);

    expect((await listEmailOutbox({ status: "failed" })).map((row) => row.id)).toEqual([id]);
    expect((await getEmailStats()).counts.failed).toBe(1);
  });

  it("recovers stale sending rows and retries failed rows", async () => {
    const db = openDb();
    const now = new Date("2026-12-22T10:00:00.000Z");
    const stale = await enqueueEmailInTransaction(db, {
      template: "test",
      toEmail: "stale@example.com",
      subject: "Stale",
      html: "Stale",
      text: "Stale",
      now: new Date("2026-12-22T09:00:00.000Z"),
    });
    await db
      .prepare(
        "UPDATE email_outbox SET status = 'sending', attempts = 1, updated_at = ?, next_attempt_at = ? WHERE id = ?",
      )
      .run("2026-12-22T09:30:00.000Z", "2026-12-22T09:30:00.000Z", stale.id);
    const transport: EmailTransport = vi.fn(async () => ({ id: "resend_recovered" }));
    const recovered = await processEmailOutbox({ transport, now });
    expect(recovered).toMatchObject({ processed: 1, sent: 1 });
    expect((await rowById(stale.id)).status).toBe("sent");

    const exhausted = await enqueueEmailInTransaction(db, {
      template: "test",
      toEmail: "exhausted@example.com",
      subject: "Exhausted",
      html: "Exhausted",
      text: "Exhausted",
      maxAttempts: 1,
      now: new Date("2026-12-22T09:00:00.000Z"),
    });
    await db
      .prepare(
        "UPDATE email_outbox SET status = 'sending', attempts = 1, max_attempts = 1, updated_at = ? WHERE id = ?",
      )
      .run("2026-12-22T09:30:00.000Z", exhausted.id);
    const afterStale = await processEmailOutbox({
      transport,
      now: new Date("2026-12-22T10:05:00.000Z"),
    });
    expect(afterStale.processed).toBe(0);
    expect((await rowById(exhausted.id)).status).toBe("failed");
    expect((await rowById(exhausted.id)).last_error).toBe("Delivery timed out.");

    await db.prepare("UPDATE email_outbox SET status = 'failed' WHERE id = ?").run(stale.id);
    await db.prepare("UPDATE email_outbox SET status = 'failed' WHERE id = ?").run(exhausted.id);
    expect(await retryFailedEmailRows()).toBe(2);
    expect(await listEmailOutbox({ status: "queued" })).toHaveLength(2);
    expect((await rowById(exhausted.id)).attempts).toBe(0);
    expect((await rowById(exhausted.id)).last_error).toBeNull();
  });

  it("resends individual rows and guards concurrent sending", async () => {
    const db = openDb();
    const { id } = await enqueueEmailInTransaction(db, {
      template: "test",
      toEmail: "a@example.com",
      subject: "Hello",
      html: "Hello",
      text: "Hello",
    });
    await db
      .prepare(
        "UPDATE email_outbox SET status = 'failed', attempts = 5, last_error = 'boom' WHERE id = ?",
      )
      .run(id);
    await resendEmailRow(id);
    const reset = await rowById(id);
    expect(reset.status).toBe("queued");
    expect(reset.attempts).toBe(0);
    expect(reset.last_error).toBeNull();

    await db.prepare("UPDATE email_outbox SET status = 'sending' WHERE id = ?").run(id);
    await expect(resendEmailRow(id)).rejects.toThrow(/currently being sent/);
    await expect(resendEmailRow("missing")).rejects.toThrow(/Email not found/);
  });

  it("reports due counts in stats", async () => {
    const db = openDb();
    const now = new Date();
    await enqueueEmailInTransaction(db, {
      template: "test",
      toEmail: "due@example.com",
      subject: "Due",
      html: "Due",
      text: "Due",
      now,
    });
    const later = await enqueueEmailInTransaction(db, {
      template: "test",
      toEmail: "later@example.com",
      subject: "Later",
      html: "Later",
      text: "Later",
      now,
    });
    await db
      .prepare("UPDATE email_outbox SET next_attempt_at = ? WHERE id = ?")
      .run(new Date(now.getTime() + 60 * 60 * 1000).toISOString(), later.id);
    const stats = await getEmailStats();
    expect(stats.counts.queued).toBe(2);
    expect(stats.dueNow).toBe(1);
    expect(stats.configured).toBe(false);
  });

  it("queues a single order confirmation when an order is paid", async () => {
    const order = await createOrder({
      customer: {
        name: "Confirmation Buyer",
        email: "Confirmation@Example.com",
        phone: "+971501234567",
        address: "123 Test Street, Deira",
        city: "Dubai",
        country: "United Arab Emirates",
        emirate: "Dubai",
        notes: "",
      },
      lines: [
        {
          productId: product.id,
          sku: product.sku,
          name: product.name,
          options: { Color: "Black" },
          unitAmount: 5000,
          quantity: 2,
        },
      ],
      subtotal: 10000,
      shippingAmount: 2500,
      currency: "AED",
      paymentMode: "stripe",
    });
    const paid = await markOrderPaid({
      orderId: order.id,
      provider: "stripe",
      providerRef: `cs_conf_${order.id}`,
      paymentIntentId: `pi_conf_${order.id}`,
      amount: 12500,
      currency: "aed",
    });
    expect(paid?.status).toBe("paid");
    await markOrderPaid({
      orderId: order.id,
      provider: "stripe",
      providerRef: `cs_conf_${order.id}`,
      paymentIntentId: `pi_conf_${order.id}`,
      amount: 12500,
      currency: "aed",
    });

    const rows = await listEmailOutbox({ status: "queued" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      template: "order-confirmation",
      toEmail: "confirmation@example.com",
      orderId: order.id,
      orderReference: paid?.reference,
      dedupeKey: `order-confirmed:${order.id}`,
    });
    expect(rows[0]?.subject).toContain(paid!.reference);

    const sent = await processEmailOutbox({
      transport: vi.fn(async () => ({ id: "resend_confirmation" })),
    });
    expect(sent.sent).toBe(1);
    expect((await listEmailOutbox({ status: "sent" }))[0]?.providerMessageId).toBe(
      "resend_confirmation",
    );
  });
});
