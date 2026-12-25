import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  GENERIC_RESET_MESSAGE,
  RESET_REQUEST_LIMIT,
  RESET_TOKEN_TTL_MINUTES,
  VERIFICATION_TOKEN_TTL_HOURS,
  issueEmailVerificationInTransaction,
  requestPasswordReset,
  resendVerificationEmailForUser,
  resetPasswordWithToken,
  verifyEmailWithToken,
} from "@/lib/auth-recovery.server";
import { openDb } from "@/lib/db.server";
import { hashPassword, verifyPassword } from "@/lib/password";
import { cleanupTestDatabase, createTestDatabase, type TestDatabase } from "./db-helper";

let pg: TestDatabase | undefined;
const ORIGIN = "https://shop.aldoha.test";
const T0 = new Date("2026-02-22T08:00:00.000Z");
const minutes = (base: Date, offset: number) => new Date(base.getTime() + offset * 60 * 1000);

const count = async (sql: string, ...params: Array<string | number>) => {
  const row = await openDb().prepare(sql).get<{ n: string }>(...params);
  return Number(row?.n ?? 0);
};

const createUser = async (
  email: string,
  options: { password?: string; role?: string; status?: string } = {},
) => {
  const id = randomUUID();
  const now = T0.toISOString();
  await openDb()
    .prepare(
      `INSERT INTO users (id, email, password_hash, name, phone, role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, '', ?, ?, ?, ?)`,
    )
    .run(
      id,
      email.toLowerCase(),
      hashPassword(options.password ?? "OldPass123"),
      "Test User",
      options.role ?? "customer",
      options.status ?? "active",
      now,
      now,
    );
  return id;
};

const insertSession = async (userId: string) => {
  await openDb()
    .prepare(
      `INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ip, user_agent)
       VALUES (?, ?, ?, ?, NULL, NULL)`,
    )
    .run(
      randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, ""),
      userId,
      T0.toISOString(),
      minutes(T0, 60 * 24 * 30).toISOString(),
    );
};

const latestOutbox = async (userId: string, template: string) => {
  const row = await openDb()
    .prepare(
      `SELECT id, to_email, subject, html, text, dedupe_key, status
       FROM email_outbox WHERE user_id = ? AND template = ?
       ORDER BY seq DESC LIMIT 1`,
    )
    .get<{
      id: string;
      to_email: string;
      subject: string;
      html: string;
      text: string;
      dedupe_key: string | null;
      status: string;
    }>(userId, template);
  if (!row) throw new Error(`Expected ${template} email for ${userId}`);
  return row;
};

const extractToken = (text: string, path: string): string => {
  const match = text.match(new RegExp(`${path.replace(/\//g, "\\/")}\\?token=([A-Za-z0-9_-]+)`));
  if (!match?.[1]) throw new Error(`Could not extract token from ${text}`);
  return match[1];
};

const issueVerificationEmail = (userId: string, email: string, now: Date) =>
  issueEmailVerificationInTransaction(
    openDb(),
    { id: userId, email, name: "Test User" },
    { now, origin: ORIGIN },
  );

beforeAll(async () => {
  pg = await createTestDatabase();
});

afterAll(async () => {
  await cleanupTestDatabase(pg);
});

describe("email verification", () => {
  it("issues a hashed single-use token and queues the verification email", async () => {
    const email = "verify-issue@example.com";
    const userId = await createUser(email);
    const issued = await issueVerificationEmail(userId, email, T0);
    const outgoing = await latestOutbox(userId, "email-verification");
    const token = extractToken(outgoing.text, "/verify-email");
    expect(outgoing.to_email).toBe(email);
    expect(outgoing.subject).toContain("Verify your email");
    expect(outgoing.status).toBe("queued");
    expect(outgoing.dedupe_key).toBe(`email-verification:${issued.tokenId}`);
    expect(outgoing.text).toContain(`${ORIGIN}/verify-email?token=${token}`);
    expect(outgoing.html).toContain(`${ORIGIN}/verify-email?token=${token}`);
    expect(new Date(issued.expiresAt).toISOString()).toBe(
      new Date(T0.getTime() + VERIFICATION_TOKEN_TTL_HOURS * 60 * 60 * 1000).toISOString(),
    );

    const row = await openDb()
      .prepare(
        "SELECT token_hash, email, expires_at, used_at FROM email_verification_tokens WHERE id = ?",
      )
      .get<{
        token_hash: string;
        email: string;
        expires_at: string;
        used_at: string | null;
      }>(issued.tokenId);
    expect(row!.token_hash).toHaveLength(64);
    expect(row!.token_hash).not.toBe(token);
    expect(row!.email).toBe(email);
    expect(row!.expires_at).toBe(issued.expiresAt);
    expect(row!.used_at).toBeNull();
  });

  it("verifies once, expires tokens and rejects mismatched recipients", async () => {
    const email = "verify-flow@example.com";
    const userId = await createUser(email);
    const issued = await issueVerificationEmail(userId, email, T0);
    const token = extractToken(
      (await latestOutbox(userId, "email-verification")).text,
      "/verify-email",
    );

    const verified = await verifyEmailWithToken({ token, now: minutes(T0, 30) });
    expect(verified).toEqual({ ok: true, email, userId });
    const user = await openDb()
      .prepare("SELECT email_verified_at FROM users WHERE id = ?")
      .get<{ email_verified_at: string | null }>(userId);
    expect(user!.email_verified_at).toBe(minutes(T0, 30).toISOString());
    const tokenRow = await openDb()
      .prepare("SELECT used_at FROM email_verification_tokens WHERE id = ?")
      .get<{ used_at: string | null }>(issued.tokenId);
    expect(tokenRow!.used_at).toBe(minutes(T0, 30).toISOString());
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM audit_logs WHERE entity_id = ? AND action = 'user.email_verified'",
        userId,
      ),
    ).toBe(1);

    await expect(verifyEmailWithToken({ token, now: minutes(T0, 31) })).rejects.toThrow(
      /invalid or has expired/,
    );
    await expect(verifyEmailWithToken({ token: "   ", now: T0 })).rejects.toThrow(
      /invalid or has expired/,
    );

    const mismatchEmail = "verify-mismatch@example.com";
    const mismatchUser = await createUser(mismatchEmail);
    const mismatchIssued = await issueVerificationEmail(mismatchUser, mismatchEmail, T0);
    const mismatchToken = extractToken(
      (await latestOutbox(mismatchUser, "email-verification")).text,
      "/verify-email",
    );
    await openDb()
      .prepare("UPDATE email_verification_tokens SET email = ? WHERE id = ?")
      .run("someone-else@example.com", mismatchIssued.tokenId);
    await expect(
      verifyEmailWithToken({ token: mismatchToken, now: minutes(T0, 5) }),
    ).rejects.toThrow(/invalid or has expired/);
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM users WHERE id = ? AND email_verified_at IS NOT NULL",
        mismatchUser,
      ),
    ).toBe(0);

    const expiredEmail = "verify-expired@example.com";
    const expiredUser = await createUser(expiredEmail);
    await issueVerificationEmail(expiredUser, expiredEmail, T0);
    const expiredToken = extractToken(
      (await latestOutbox(expiredUser, "email-verification")).text,
      "/verify-email",
    );
    const afterExpiry = new Date(
      T0.getTime() + (VERIFICATION_TOKEN_TTL_HOURS * 60 + 1) * 60 * 1000,
    );
    await expect(verifyEmailWithToken({ token: expiredToken, now: afterExpiry })).rejects.toThrow(
      /invalid or has expired/,
    );
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM users WHERE id = ? AND email_verified_at IS NOT NULL",
        expiredUser,
      ),
    ).toBe(0);
  });

  it("resends with rate limiting and invalidates earlier links", async () => {
    const email = "verify-resend@example.com";
    const userId = await createUser(email);
    await issueVerificationEmail(userId, email, T0);
    const firstToken = extractToken(
      (await latestOutbox(userId, "email-verification")).text,
      "/verify-email",
    );

    const resent = await resendVerificationEmailForUser({
      userId,
      origin: ORIGIN,
      now: minutes(T0, 1),
    });
    expect(resent).toMatchObject({ ok: true, alreadyVerified: false });
    expect(resent.message).toMatch(/Verification email sent/);
    await expect(
      verifyEmailWithToken({ token: firstToken, now: minutes(T0, 2) }),
    ).rejects.toThrow(/invalid or has expired/);

    const second = await resendVerificationEmailForUser({
      userId,
      origin: ORIGIN,
      now: minutes(T0, 2),
    });
    expect(second.alreadyVerified).toBe(false);
    await expect(
      resendVerificationEmailForUser({ userId, origin: ORIGIN, now: minutes(T0, 3) }),
    ).rejects.toThrow(/Too many verification emails/);
    expect(
      await count("SELECT COUNT(*) AS n FROM email_verification_tokens WHERE user_id = ?", userId),
    ).toBe(3);
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM email_outbox WHERE user_id = ? AND template = 'email-verification'",
        userId,
      ),
    ).toBe(3);

    const later = await resendVerificationEmailForUser({
      userId,
      origin: ORIGIN,
      now: minutes(T0, 20),
    });
    expect(later.alreadyVerified).toBe(false);

    const latestToken = extractToken(
      (await latestOutbox(userId, "email-verification")).text,
      "/verify-email",
    );
    await verifyEmailWithToken({ token: latestToken, now: minutes(T0, 21) });
    const already = await resendVerificationEmailForUser({
      userId,
      origin: ORIGIN,
      now: minutes(T0, 22),
    });
    expect(already).toEqual({
      ok: true,
      alreadyVerified: true,
      message: "Your email address is already verified.",
    });
  });
});

describe("password reset", () => {
  it("returns a generic response for unknown accounts and queues hashed tokens for known ones", async () => {
    const unknown = await requestPasswordReset({
      email: "nobody@example.com",
      ip: "203.0.113.5",
      origin: ORIGIN,
      now: T0,
    });
    expect(unknown).toEqual({ ok: true, message: GENERIC_RESET_MESSAGE });
    expect(
      await count("SELECT COUNT(*) AS n FROM email_outbox WHERE to_email = ?", "nobody@example.com"),
    ).toBe(0);

    const email = "reset-request@example.com";
    const userId = await createUser(email);
    const response = await requestPasswordReset({
      email: ` ${email.toUpperCase()} `,
      ip: "203.0.113.6",
      origin: ORIGIN,
      now: T0,
    });
    expect(response).toEqual({ ok: true, message: GENERIC_RESET_MESSAGE });
    const outgoing = await latestOutbox(userId, "password-reset");
    const token = extractToken(outgoing.text, "/reset-password");
    expect(outgoing.to_email).toBe(email);
    expect(outgoing.subject).toContain("Reset your password");
    expect(outgoing.text).toContain(`${ORIGIN}/reset-password?token=${token}`);
    expect(outgoing.dedupe_key).toMatch(/^password-reset:/);

    const tokenRow = await openDb()
      .prepare(
        "SELECT id, token_hash, expires_at, requested_ip, used_at FROM password_reset_tokens WHERE user_id = ? ORDER BY created_at DESC LIMIT 1",
      )
      .get<{
        id: string;
        token_hash: string;
        expires_at: string;
        requested_ip: string | null;
        used_at: string | null;
      }>(userId);
    expect(tokenRow!.token_hash).not.toBe(token);
    expect(tokenRow!.token_hash).toHaveLength(64);
    expect(tokenRow!.expires_at).toBe(minutes(T0, RESET_TOKEN_TTL_MINUTES).toISOString());
    expect(tokenRow!.requested_ip).toBe("203.0.113.6");
    expect(outgoing.dedupe_key).toBe(`password-reset:${tokenRow!.id}`);
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM audit_logs WHERE entity_id = ? AND action = 'user.password_reset_requested'",
        userId,
      ),
    ).toBe(1);

    await requestPasswordReset({ email, origin: ORIGIN, now: minutes(T0, 1) });
    const earlier = await openDb()
      .prepare("SELECT used_at FROM password_reset_tokens WHERE id = ?")
      .get<{ used_at: string | null }>(tokenRow!.id);
    expect(earlier!.used_at).toBe(minutes(T0, 1).toISOString());
  });

  it("rate limits reset requests per account", async () => {
    const email = "reset-limit@example.com";
    const userId = await createUser(email);
    for (let index = 0; index < RESET_REQUEST_LIMIT; index += 1) {
      const result = await requestPasswordReset({
        email,
        origin: ORIGIN,
        now: minutes(T0, index),
      });
      expect(result.message).toBe(GENERIC_RESET_MESSAGE);
    }
    const blocked = await requestPasswordReset({ email, origin: ORIGIN, now: minutes(T0, 3) });
    expect(blocked.message).toBe(GENERIC_RESET_MESSAGE);
    expect(
      await count("SELECT COUNT(*) AS n FROM password_reset_tokens WHERE user_id = ?", userId),
    ).toBe(RESET_REQUEST_LIMIT);
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM email_outbox WHERE user_id = ? AND template = 'password-reset'",
        userId,
      ),
    ).toBe(RESET_REQUEST_LIMIT);

    await requestPasswordReset({ email, origin: ORIGIN, now: minutes(T0, 16) });
    expect(
      await count("SELECT COUNT(*) AS n FROM password_reset_tokens WHERE user_id = ?", userId),
    ).toBe(RESET_REQUEST_LIMIT + 1);
  });

  it("resets the password once, revokes sessions and validates expiry and policy", async () => {
    const email = "reset-flow@example.com";
    const userId = await createUser(email, { password: "OldPass123" });
    await insertSession(userId);
    await insertSession(userId);
    expect(await count("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", userId)).toBe(2);

    await requestPasswordReset({ email, origin: ORIGIN, now: T0 });
    const token = extractToken(
      (await latestOutbox(userId, "password-reset")).text,
      "/reset-password",
    );
    const reset = await resetPasswordWithToken({
      token,
      newPassword: "NewPass456",
      now: minutes(T0, 5),
    });
    expect(reset).toEqual({ ok: true, userId });

    const stored = await openDb()
      .prepare("SELECT password_hash FROM users WHERE id = ?")
      .get<{ password_hash: string }>(userId);
    expect(verifyPassword("NewPass456", stored!.password_hash)).toBe(true);
    expect(verifyPassword("OldPass123", stored!.password_hash)).toBe(false);
    expect(await count("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", userId)).toBe(0);
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM audit_logs WHERE entity_id = ? AND action = 'user.password_reset'",
        userId,
      ),
    ).toBe(1);
    await expect(
      resetPasswordWithToken({ token, newPassword: "Another789", now: minutes(T0, 6) }),
    ).rejects.toThrow(/invalid or has expired/);
    await expect(
      resetPasswordWithToken({ token: "not-a-real-token", newPassword: "Another789", now: T0 }),
    ).rejects.toThrow(/invalid or has expired/);

    await requestPasswordReset({ email, origin: ORIGIN, now: minutes(T0, 7) });
    const secondToken = extractToken(
      (await latestOutbox(userId, "password-reset")).text,
      "/reset-password",
    );
    await expect(
      resetPasswordWithToken({ token: secondToken, newPassword: "short", now: minutes(T0, 8) }),
    ).rejects.toThrow(/at least 8 characters/);
    await expect(
      resetPasswordWithToken({
        token: secondToken,
        newPassword: "NewPass789",
        now: minutes(T0, 8),
      }),
    ).resolves.toBeTruthy();

    const expiredEmail = "reset-expired@example.com";
    const expiredUser = await createUser(expiredEmail, { password: "OldPass123" });
    await requestPasswordReset({ email: expiredEmail, origin: ORIGIN, now: T0 });
    const expiredToken = extractToken(
      (await latestOutbox(expiredUser, "password-reset")).text,
      "/reset-password",
    );
    await expect(
      resetPasswordWithToken({
        token: expiredToken,
        newPassword: "NewPass789",
        now: minutes(T0, RESET_TOKEN_TTL_MINUTES + 1),
      }),
    ).rejects.toThrow(/invalid or has expired/);
    const unchanged = await openDb()
      .prepare("SELECT password_hash FROM users WHERE id = ?")
      .get<{ password_hash: string }>(expiredUser);
    expect(verifyPassword("OldPass123", unchanged!.password_hash)).toBe(true);
  });
});
