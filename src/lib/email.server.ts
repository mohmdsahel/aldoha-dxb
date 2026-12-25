import { openDb, type Db } from "./db.server";

export type EmailOutboxStatus = "queued" | "sending" | "sent" | "failed";

export type OutgoingEmail = {
  to: string;
  toName?: string | undefined;
  subject: string;
  html: string;
  text: string;
};

export type EmailTransportResult = { id: string };
export type EmailTransport = (message: OutgoingEmail) => Promise<EmailTransportResult>;

export type EmailConfig = {
  apiKey: string;
  from: string;
  replyTo: string | null;
};

export type EmailConfigStatus = {
  configured: boolean;
  provider: "resend";
  from: string | null;
  replyTo: string | null;
  apiKeyConfigured: boolean;
  fromConfigured: boolean;
};

export type EmailOutboxRow = {
  id: string;
  template: string;
  toEmail: string;
  toName: string;
  subject: string;
  status: EmailOutboxStatus;
  provider: string;
  providerMessageId: string | null;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  nextAttemptAt: string;
  dedupeKey: string | null;
  orderId: string | null;
  orderReference: string | null;
  userId: string | null;
  createdAt: string;
  updatedAt: string;
  sentAt: string | null;
};

export type EmailProcessResult = {
  configured: boolean;
  processed: number;
  sent: number;
  failed: number;
  deferred: number;
  remainingQueued: number;
  errors: Array<{ id: string; toEmail: string; error: string }>;
};

export type EmailStats = EmailConfigStatus & {
  counts: Record<EmailOutboxStatus, number>;
  dueNow: number;
};

type Row = Record<string, unknown>;

const MAX_ATTEMPTS = 5;
const RETRY_BACKOFF_MINUTES = [1, 5, 30, 120, 360];
const STALE_SENDING_MS = 10 * 60 * 1000;

export const emailConfig = (): EmailConfig | null => {
  const apiKey = process.env["RESEND_API_KEY"]?.trim();
  const from = process.env["EMAIL_FROM"]?.trim();
  if (!apiKey || !from) return null;
  return {
    apiKey,
    from,
    replyTo: process.env["EMAIL_REPLY_TO"]?.trim() || null,
  };
};

export const isEmailConfigured = (): boolean => emailConfig() !== null;

export const getEmailConfigStatus = (): EmailConfigStatus => {
  const apiKey = process.env["RESEND_API_KEY"]?.trim() ?? "";
  const from = process.env["EMAIL_FROM"]?.trim() ?? "";
  return {
    configured: Boolean(apiKey && from),
    provider: "resend",
    from: from || null,
    replyTo: process.env["EMAIL_REPLY_TO"]?.trim() || null,
    apiKeyConfigured: Boolean(apiKey),
    fromConfigured: Boolean(from),
  };
};

export const sendViaResend = async (
  message: OutgoingEmail,
  config: EmailConfig,
): Promise<EmailTransportResult> => {
  const payload: Record<string, unknown> = {
    from: config.from,
    to: [message.to],
    subject: message.subject,
    html: message.html,
    text: message.text,
  };
  if (config.replyTo) payload["reply_to"] = config.replyTo;

  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "network error";
    throw new Error(`Could not reach Resend: ${reason}`);
  }

  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 300);
    throw new Error(`Resend rejected the email (${response.status}): ${detail || "no details"}`);
  }

  const body = (await response.json().catch(() => null)) as { id?: unknown } | null;
  const id = body && typeof body.id === "string" ? body.id : "";
  if (!id) throw new Error("Resend did not return a message ID.");
  return { id };
};

export const enqueueEmailInTransaction = async (
  db: Db,
  input: {
    template: string;
    toEmail: string;
    toName?: string | undefined;
    subject: string;
    html: string;
    text: string;
    dedupeKey?: string | undefined;
    orderId?: string | null | undefined;
    userId?: string | null | undefined;
    maxAttempts?: number | undefined;
    now?: Date | undefined;
  },
): Promise<{ id: string; queued: boolean }> => {
  const toEmail = input.toEmail.trim().toLowerCase();
  if (!toEmail || !toEmail.includes("@")) {
    throw new Error("Cannot queue an email without a valid recipient address.");
  }
  const now = input.now ?? new Date();
  const timestamp = now.toISOString();
  const existing = input.dedupeKey
    ? await db.prepare("SELECT id FROM email_outbox WHERE dedupe_key = ?").get<{ id: string }>(
        input.dedupeKey,
      )
    : undefined;
  if (existing) return { id: existing.id, queued: false };

  const id = randomOutboxId();
  const maxAttempts = Math.min(Math.max(input.maxAttempts ?? MAX_ATTEMPTS, 1), 20);
  const result = await db
    .prepare(
      `INSERT INTO email_outbox
        (id, template, to_email, to_name, subject, html, text, status, provider, attempts, max_attempts, next_attempt_at, dedupe_key, order_id, user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', 'resend', 0, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(dedupe_key) DO NOTHING`,
    )
    .run(
      id,
      input.template,
      toEmail,
      (input.toName ?? "").trim(),
      input.subject,
      input.html,
      input.text,
      maxAttempts,
      timestamp,
      input.dedupeKey ?? null,
      input.orderId ?? null,
      input.userId ?? null,
      timestamp,
      timestamp,
    );
  if (result.changes > 0) return { id, queued: true };
  if (input.dedupeKey) {
    const row = await db
      .prepare("SELECT id FROM email_outbox WHERE dedupe_key = ?")
      .get<{ id: string }>(input.dedupeKey);
    if (row) return { id: row.id, queued: false };
  }
  return { id, queued: false };
};

const randomOutboxId = (): string => {
  // Prefixed so outbox IDs are easy to spot in logs.
  const random = Math.random().toString(36).slice(2, 10);
  return `em_${Date.now().toString(36)}_${random}`;
};

const backoffMinutes = (attempts: number): number =>
  RETRY_BACKOFF_MINUTES[Math.min(Math.max(attempts - 1, 0), RETRY_BACKOFF_MINUTES.length - 1)] ??
  360;

const truncateError = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 500);
};

export const processEmailOutbox = async (options?: {
  limit?: number | undefined;
  now?: Date | undefined;
  transport?: EmailTransport | null | undefined;
}): Promise<EmailProcessResult> => {
  const db = openDb();
  const now = options?.now ?? new Date();
  const nowIsoValue = now.toISOString();
  const limit = Math.min(Math.max(options?.limit ?? 25, 1), 100);

  const resolvedTransport =
    options?.transport !== undefined
      ? options.transport
      : (() => {
          const config = emailConfig();
          return config ? (message: OutgoingEmail) => sendViaResend(message, config) : null;
        })();

  if (!resolvedTransport) {
    const remaining = await db
      .prepare("SELECT COUNT(*) AS n FROM email_outbox WHERE status = 'queued'")
      .get<{ n: string }>();
    return {
      configured: false,
      processed: 0,
      sent: 0,
      failed: 0,
      deferred: 0,
      remainingQueued: Number(remaining?.n ?? 0),
      errors: [],
    };
  }

  const staleCutoff = new Date(now.getTime() - STALE_SENDING_MS).toISOString();
  await db
    .prepare(
      `UPDATE email_outbox
       SET status = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'queued' END,
           last_error = CASE WHEN attempts >= max_attempts THEN 'Delivery timed out.' ELSE last_error END,
           next_attempt_at = ?,
           updated_at = ?
       WHERE status = 'sending' AND updated_at <= ?`,
    )
    .run(nowIsoValue, nowIsoValue, staleCutoff);

  const due = await db
    .prepare(
      `SELECT id, to_email, subject, html, text, attempts, max_attempts
       FROM email_outbox
       WHERE status = 'queued' AND next_attempt_at <= ?
       ORDER BY created_at ASC, seq ASC LIMIT ?`,
    )
    .all<{
      id: string;
      to_email: string;
      subject: string;
      html: string;
      text: string;
      attempts: number;
      max_attempts: number;
    }>(nowIsoValue, limit);

  let processed = 0;
  let sent = 0;
  let failed = 0;
  let deferred = 0;
  const errors: EmailProcessResult["errors"] = [];

  for (const row of due) {
    const claim = await db
      .prepare(
        `UPDATE email_outbox
         SET status = 'sending', attempts = attempts + 1, updated_at = ?
         WHERE id = ? AND status = 'queued'`,
      )
      .run(nowIsoValue, row.id);
    if (claim.changes === 0) continue;
    processed += 1;
    const attempts = Number(row.attempts) + 1;
    const maxAttempts = Number(row.max_attempts);
    try {
      const result = await resolvedTransport({
        to: row.to_email,
        subject: row.subject,
        html: row.html,
        text: row.text,
      });
      await db
        .prepare(
          `UPDATE email_outbox
           SET status = 'sent', provider_message_id = ?, last_error = NULL, sent_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(result.id.slice(0, 200), nowIsoValue, nowIsoValue, row.id);
      sent += 1;
    } catch (error) {
      const message = truncateError(error);
      errors.push({ id: row.id, toEmail: row.to_email, error: message });
      if (attempts >= maxAttempts) {
        await db
          .prepare(
            `UPDATE email_outbox
             SET status = 'failed', last_error = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(message, nowIsoValue, row.id);
        failed += 1;
      } else {
        const nextAttempt = new Date(
          now.getTime() + backoffMinutes(attempts) * 60 * 1000,
        ).toISOString();
        await db
          .prepare(
            `UPDATE email_outbox
             SET status = 'queued', last_error = ?, next_attempt_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(message, nextAttempt, nowIsoValue, row.id);
        deferred += 1;
      }
    }
  }

  const remaining = await db
    .prepare("SELECT COUNT(*) AS n FROM email_outbox WHERE status = 'queued'")
    .get<{ n: string }>();

  return {
    configured: true,
    processed,
    sent,
    failed,
    deferred,
    remainingQueued: Number(remaining?.n ?? 0),
    errors,
  };
};

const mapOutbox = (row: Row): EmailOutboxRow => ({
  id: String(row["id"]),
  template: String(row["template"]),
  toEmail: String(row["to_email"]),
  toName: String(row["to_name"] ?? ""),
  subject: String(row["subject"]),
  status: String(row["status"]) as EmailOutboxStatus,
  provider: String(row["provider"]),
  providerMessageId: row["provider_message_id"] ? String(row["provider_message_id"]) : null,
  attempts: Number(row["attempts"]),
  maxAttempts: Number(row["max_attempts"]),
  lastError: row["last_error"] ? String(row["last_error"]) : null,
  nextAttemptAt: String(row["next_attempt_at"]),
  dedupeKey: row["dedupe_key"] ? String(row["dedupe_key"]) : null,
  orderId: row["order_id"] ? String(row["order_id"]) : null,
  orderReference: row["order_reference"] ? String(row["order_reference"]) : null,
  userId: row["user_id"] ? String(row["user_id"]) : null,
  createdAt: String(row["created_at"]),
  updatedAt: String(row["updated_at"]),
  sentAt: row["sent_at"] ? String(row["sent_at"]) : null,
});

export const listEmailOutbox = async (filter?: {
  status?: string | undefined;
  limit?: number | undefined;
}): Promise<EmailOutboxRow[]> => {
  const statuses: EmailOutboxStatus[] = ["queued", "sending", "sent", "failed"];
  const status = statuses.includes(filter?.status as EmailOutboxStatus)
    ? (filter?.status as EmailOutboxStatus)
    : undefined;
  const limit = Math.min(Math.max(filter?.limit ?? 200, 1), 500);
  const rows = await openDb()
    .prepare(
      `SELECT e.id, e.template, e.to_email, e.to_name, e.subject, e.status, e.provider,
              e.provider_message_id, e.attempts, e.max_attempts, e.last_error, e.next_attempt_at,
              e.dedupe_key, e.order_id, o.reference AS order_reference, e.user_id, e.created_at,
              e.updated_at, e.sent_at
       FROM email_outbox e
       LEFT JOIN orders o ON o.id = e.order_id
       ${status ? "WHERE e.status = ?" : ""}
       ORDER BY e.created_at DESC LIMIT ?`,
    )
    .all<Row>(...(status ? [status, limit] : [limit]));
  return rows.map(mapOutbox);
};

export const getEmailStats = async (): Promise<EmailStats> => {
  const db = openDb();
  const counts: Record<EmailOutboxStatus, number> = { queued: 0, sending: 0, sent: 0, failed: 0 };
  const rows = await db
    .prepare("SELECT status, COUNT(*) AS n FROM email_outbox GROUP BY status")
    .all<{ status: string; n: string }>();
  for (const row of rows) {
    if (row.status in counts) counts[row.status as EmailOutboxStatus] = Number(row.n);
  }
  const due = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM email_outbox WHERE status = 'queued' AND next_attempt_at <= ?",
    )
    .get<{ n: string }>(new Date().toISOString());
  return {
    ...getEmailConfigStatus(),
    counts,
    dueNow: Number(due?.n ?? 0),
  };
};

export const resendEmailRow = async (id: string): Promise<void> => {
  const db = openDb();
  const row = await db
    .prepare("SELECT id, status FROM email_outbox WHERE id = ?")
    .get<{ id: string; status: string }>(id);
  if (!row) throw new Error("Email not found.");
  if (row.status === "sending") {
    throw new Error("This email is currently being sent. Try again in a moment.");
  }
  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE email_outbox
       SET status = 'queued', attempts = 0, last_error = NULL, next_attempt_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(now, now, id);
};

export const retryFailedEmailRows = async (): Promise<number> => {
  const now = new Date().toISOString();
  const result = await openDb()
    .prepare(
      `UPDATE email_outbox
       SET status = 'queued', attempts = 0, last_error = NULL, next_attempt_at = ?, updated_at = ?
       WHERE status = 'failed'`,
    )
    .run(now, now);
  return result.changes;
};
