import { createHash, randomBytes, randomUUID } from "node:crypto";
import { getDb, nowIso, transaction, type Db } from "./db.server";
import { hashPassword, passwordIssues } from "./password";
import {
  enqueueEmailVerificationInTransaction,
  enqueuePasswordResetEmailInTransaction,
} from "./notifications.server";

export const RESET_TOKEN_TTL_MINUTES = 60;
export const VERIFICATION_TOKEN_TTL_HOURS = 24;
export const RESET_REQUEST_WINDOW_MINUTES = 15;
export const RESET_REQUEST_LIMIT = 3;
export const VERIFICATION_REQUEST_WINDOW_MINUTES = 15;
export const VERIFICATION_REQUEST_LIMIT = 3;

const GENERIC_RESET_MESSAGE =
  "If an account exists for that email, we've sent a password reset link. Check your inbox and spam folder.";

const hashTokenValue = (token: string): string => createHash("sha256").update(token).digest("hex");

const generateToken = (): string => randomBytes(32).toString("base64url");

const writeAuditRow = async (
  actor: string,
  action: string,
  entity: string,
  entityId: string | null,
  details?: Record<string, unknown>,
): Promise<void> => {
  await getDb()
    .prepare(
      `INSERT INTO audit_logs (id, actor, action, entity, entity_id, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      randomUUID(),
      actor,
      action,
      entity,
      entityId,
      details ? JSON.stringify(details) : null,
      nowIso(),
    );
};

type TokenUser = { id: string; email: string; name: string };

export const issueEmailVerificationInTransaction = async (
  db: Db,
  user: TokenUser,
  options?: { now?: Date | undefined; origin?: string | undefined },
): Promise<{ tokenId: string; expiresAt: string }> => {
  const now = options?.now ?? new Date();
  const timestamp = now.toISOString();
  await db
    .prepare(
      "UPDATE email_verification_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL",
    )
    .run(timestamp, user.id);
  const tokenId = randomUUID();
  const token = generateToken();
  const expiresAt = new Date(
    now.getTime() + VERIFICATION_TOKEN_TTL_HOURS * 60 * 60 * 1000,
  ).toISOString();
  await db
    .prepare(
      `INSERT INTO email_verification_tokens (id, user_id, email, token_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(tokenId, user.id, user.email.toLowerCase(), hashTokenValue(token), expiresAt, timestamp);
  await enqueueEmailVerificationInTransaction(
    db,
    user,
    { tokenId, token, expiresHours: VERIFICATION_TOKEN_TTL_HOURS },
    { now, origin: options?.origin },
  );
  return { tokenId, expiresAt };
};

export const requestPasswordReset = async (input: {
  email: string;
  ip?: string | undefined;
  origin?: string | undefined;
  now?: Date | undefined;
}): Promise<{ ok: true; message: string }> => {
  const email = input.email.trim().toLowerCase();
  const db = getDb();
  const now = input.now ?? new Date();
  const timestamp = now.toISOString();
  const user = await db
    .prepare("SELECT id, email, name, status FROM users WHERE email = ?")
    .get<{ id: string; email: string; name: string; status: string }>(email);
  if (!user || user.status !== "active") {
    return { ok: true, message: GENERIC_RESET_MESSAGE };
  }

  const windowStart = new Date(
    now.getTime() - RESET_REQUEST_WINDOW_MINUTES * 60 * 1000,
  ).toISOString();
  const recent = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM password_reset_tokens WHERE user_id = ? AND created_at >= ?",
    )
    .get<{ n: string }>(user.id, windowStart);
  if (Number(recent?.n ?? 0) >= RESET_REQUEST_LIMIT) {
    return { ok: true, message: GENERIC_RESET_MESSAGE };
  }

  await transaction(db, async () => {
    await db
      .prepare(
        "UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL",
      )
      .run(timestamp, user.id);
    const tokenId = randomUUID();
    const token = generateToken();
    const expiresAt = new Date(now.getTime() + RESET_TOKEN_TTL_MINUTES * 60 * 1000).toISOString();
    await db
      .prepare(
        `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, requested_ip, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(tokenId, user.id, hashTokenValue(token), expiresAt, input.ip ?? null, timestamp);
    await enqueuePasswordResetEmailInTransaction(
      db,
      { id: user.id, email: user.email, name: user.name },
      { tokenId, token, expiresMinutes: RESET_TOKEN_TTL_MINUTES },
      { now, origin: input.origin },
    );
    await writeAuditRow(`user:${user.id}`, "user.password_reset_requested", "user", user.id, {
      ip: input.ip ?? null,
    });
  });

  return { ok: true, message: GENERIC_RESET_MESSAGE };
};

export const resetPasswordWithToken = async (input: {
  token: string;
  newPassword: string;
  now?: Date | undefined;
}): Promise<{ ok: true; userId: string }> => {
  const issues = passwordIssues(input.newPassword);
  if (issues[0]) throw new Error(issues[0]);
  const invalidMessage = "This password reset link is invalid or has expired.";
  const token = input.token.trim();
  if (!token) throw new Error(invalidMessage);
  const db = getDb();
  const now = input.now ?? new Date();
  const timestamp = now.toISOString();
  const row = await db
    .prepare(
      `SELECT t.id, t.user_id, t.expires_at, t.used_at, u.status
       FROM password_reset_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?`,
    )
    .get<{ id: string; user_id: string; expires_at: string; used_at: string | null; status: string }>(
      hashTokenValue(token),
    );
  if (!row || row.used_at || new Date(row.expires_at).getTime() <= now.getTime()) {
    throw new Error(invalidMessage);
  }
  if (row.status !== "active") {
    throw new Error("This account is unavailable. Please contact support.");
  }

  await transaction(db, async () => {
    await db
      .prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?")
      .run(hashPassword(input.newPassword), timestamp, row.user_id);
    await db
      .prepare("UPDATE password_reset_tokens SET used_at = ? WHERE id = ?")
      .run(timestamp, row.id);
    await db
      .prepare(
        "UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL",
      )
      .run(timestamp, row.user_id);
    await db.prepare("DELETE FROM sessions WHERE user_id = ?").run(row.user_id);
    await writeAuditRow(`user:${row.user_id}`, "user.password_reset", "user", row.user_id, {
      sessionsRevoked: true,
    });
  });

  return { ok: true, userId: row.user_id };
};

export const verifyEmailWithToken = async (input: {
  token: string;
  now?: Date | undefined;
}): Promise<{ ok: true; email: string; userId: string }> => {
  const invalidMessage = "This verification link is invalid or has expired.";
  const token = input.token.trim();
  if (!token) throw new Error(invalidMessage);
  const db = getDb();
  const now = input.now ?? new Date();
  const timestamp = now.toISOString();
  const row = await db
    .prepare(
      `SELECT t.id, t.user_id, t.email, t.expires_at, t.used_at, u.email AS user_email, u.status
       FROM email_verification_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?`,
    )
    .get<{
      id: string;
      user_id: string;
      email: string;
      expires_at: string;
      used_at: string | null;
      user_email: string;
      status: string;
    }>(hashTokenValue(token));
  if (
    !row ||
    row.used_at ||
    new Date(row.expires_at).getTime() <= now.getTime() ||
    row.email.toLowerCase() !== row.user_email.toLowerCase()
  ) {
    throw new Error(invalidMessage);
  }
  if (row.status !== "active") {
    throw new Error("This account is unavailable. Please contact support.");
  }

  await transaction(db, async () => {
    await db
      .prepare(
        `UPDATE users
         SET email_verified_at = COALESCE(email_verified_at, ?), updated_at = ?
         WHERE id = ?`,
      )
      .run(timestamp, timestamp, row.user_id);
    await db
      .prepare("UPDATE email_verification_tokens SET used_at = ? WHERE id = ?")
      .run(timestamp, row.id);
    await db
      .prepare(
        "UPDATE email_verification_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL",
      )
      .run(timestamp, row.user_id);
    await writeAuditRow(`user:${row.user_id}`, "user.email_verified", "user", row.user_id, {
      email: row.user_email,
    });
  });

  return { ok: true, email: row.user_email, userId: row.user_id };
};

export const resendVerificationEmailForUser = async (input: {
  userId: string;
  origin?: string | undefined;
  now?: Date | undefined;
}): Promise<{ ok: true; alreadyVerified: boolean; message: string }> => {
  const db = getDb();
  const now = input.now ?? new Date();
  const user = await db
    .prepare("SELECT id, email, name, status, email_verified_at FROM users WHERE id = ?")
    .get<{
      id: string;
      email: string;
      name: string;
      status: string;
      email_verified_at: string | null;
    }>(input.userId);
  if (!user) throw new Error("Account not found.");
  if (user.status !== "active") {
    throw new Error("This account is unavailable. Please contact support.");
  }
  if (user.email_verified_at) {
    return {
      ok: true,
      alreadyVerified: true,
      message: "Your email address is already verified.",
    };
  }
  const windowStart = new Date(
    now.getTime() - VERIFICATION_REQUEST_WINDOW_MINUTES * 60 * 1000,
  ).toISOString();
  const recent = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM email_verification_tokens WHERE user_id = ? AND created_at >= ?",
    )
    .get<{ n: string }>(user.id, windowStart);
  if (Number(recent?.n ?? 0) >= VERIFICATION_REQUEST_LIMIT) {
    throw new Error("Too many verification emails requested. Please try again later.");
  }

  await transaction(db, async () => {
    await issueEmailVerificationInTransaction(
      db,
      { id: user.id, email: user.email, name: user.name },
      { now, origin: input.origin },
    );
    await writeAuditRow(`user:${user.id}`, "user.email_verification_requested", "user", user.id);
  });
  return {
    ok: true,
    alreadyVerified: false,
    message: "Verification email sent. Please check your inbox.",
  };
};

export { GENERIC_RESET_MESSAGE };
