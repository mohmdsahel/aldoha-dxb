import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  deleteCookie,
  getCookie,
  getRequestHeader,
  getRequestUrl,
  setCookie,
} from "@tanstack/react-start/server";
import { getDb, nowIso, transaction } from "./db.server";
import { hashPassword, passwordIssues, verifyPassword } from "./password";
import { can, isRole, type Permission, type Role } from "./rbac";
import { issueEmailVerificationInTransaction } from "./auth-recovery.server";
import { resolveEmailOrigin } from "./notifications.server";

export const SESSION_COOKIE = "aldoha_session";
const SESSION_DAYS = 30;

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  phone: string;
  role: Role;
  status: "active" | "suspended";
  stripeCustomerId: string | null;
  emailVerifiedAt: string | null;
  emailVerified: boolean;
  createdAt: string;
};

type UserRow = {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  phone: string;
  role: string;
  status: string;
  stripe_customer_id: string | null;
  email_verified_at: string | null;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
};

const toSessionUser = (row: UserRow): SessionUser => ({
  id: row.id,
  email: row.email,
  name: row.name,
  phone: row.phone,
  role: isRole(row.role) ? row.role : "customer",
  status: row.status === "suspended" ? "suspended" : "active",
  stripeCustomerId: row.stripe_customer_id,
  emailVerifiedAt: row.email_verified_at ?? null,
  emailVerified: Boolean(row.email_verified_at),
  createdAt: row.created_at,
});

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const isHttps = () => {
  const forwardedProto = getRequestHeader("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (forwardedProto === "https") return true;
  if (forwardedProto === "http") return false;
  try {
    const url = new URL(getRequestUrl());
    if (url.protocol === "https:") return true;
  } catch {
    // Fall through to environment checks.
  }
  const appOrigin = process.env["APP_ORIGIN"]?.trim();
  if (appOrigin) {
    try {
      return new URL(appOrigin).protocol === "https:";
    } catch {
      // Ignore malformed APP_ORIGIN here; commerce reports it.
    }
  }
  return process.env["NODE_ENV"] === "production";
};

const writeAudit = async (
  actor: string,
  action: string,
  entity: string,
  entityId: string | null,
  details?: Record<string, unknown>,
) => {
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

export { writeAudit };

const normalizeEmail = (email: string) => email.trim().toLowerCase();

let adminSeedPromise: Promise<void> | null = null;

const seedAdmin = async (): Promise<void> => {
  const email = process.env["ADMIN_EMAIL"]?.trim().toLowerCase();
  const password = process.env["ADMIN_PASSWORD"];
  if (!email || !password) return;
  const db = getDb();
  const issues = passwordIssues(password);
  const existing = await db
    .prepare("SELECT id, password_hash FROM users WHERE email = ?")
    .get<{ id: string; password_hash: string }>(email);
  if (existing) {
    if (!issues[0] && !verifyPassword(password, existing.password_hash)) {
      await db
        .prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?")
        .run(hashPassword(password), nowIso(), existing.id);
      await writeAudit("system", "user.admin_password_synced", "user", existing.id);
    }
    return;
  }
  if (issues[0]) {
    console.error(`ADMIN_PASSWORD does not meet policy; admin account not created: ${issues[0]}`);
    return;
  }
  const now = nowIso();
  const result = await db
    .prepare(
      `INSERT INTO users (id, email, password_hash, name, phone, role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, '', 'admin', 'active', ?, ?)
       ON CONFLICT (email) DO NOTHING`,
    )
    .run(randomUUID(), email, hashPassword(password), "Administrator", now, now);
  if (result.changes > 0) {
    await writeAudit("system", "user.seeded_admin", "user", email);
  }
};

/**
 * Creates the initial administrator from ADMIN_EMAIL / ADMIN_PASSWORD when
 * configured, and reconciles the password whenever the env value changes.
 */
export const ensureAdminSeed = (): Promise<void> => {
  if (!adminSeedPromise) {
    adminSeedPromise = seedAdmin().catch((error) => {
      adminSeedPromise = null;
      console.error("Could not seed bootstrap admin account; will retry on next request", error);
    });
  }
  return adminSeedPromise;
};

const createSession = async (userId: string): Promise<void> => {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await getDb()
    .prepare(
      `INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ip, user_agent)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      hashToken(token),
      userId,
      now.toISOString(),
      expires.toISOString(),
      getRequestHeader("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      getRequestHeader("user-agent")?.slice(0, 300) ?? null,
    );
  setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps(),
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
};

export const registerUser = async (input: {
  name: string;
  email: string;
  password: string;
  phone?: string | undefined;
}): Promise<SessionUser> => {
  await ensureAdminSeed();
  const issues = passwordIssues(input.password);
  if (issues[0]) throw new Error(issues[0]);
  const email = normalizeEmail(input.email);
  const db = getDb();
  const existing = await db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (existing) throw new Error("An account with this email already exists.");

  const id = randomUUID();
  const now = nowIso();
  const name = input.name.trim();
  await transaction(db, async () => {
    await db
      .prepare(
        `INSERT INTO users (id, email, password_hash, name, phone, role, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'customer', 'active', ?, ?)`,
      )
      .run(id, email, hashPassword(input.password), name, (input.phone ?? "").trim(), now, now);
    await issueEmailVerificationInTransaction(
      db,
      { id, email, name },
      { now: new Date(now), origin: resolveEmailOrigin() },
    );
  });

  await createSession(id);
  await writeAudit(`user:${id}`, "user.registered", "user", id);
  const row = (await db.prepare("SELECT * FROM users WHERE id = ?").get<UserRow>(id))!;
  return toSessionUser(row);
};

export const loginUser = async (input: { email: string; password: string }): Promise<SessionUser> => {
  await ensureAdminSeed();
  const email = normalizeEmail(input.email);
  const db = getDb();
  const row = await db.prepare("SELECT * FROM users WHERE email = ?").get<UserRow>(email);
  if (!row || !verifyPassword(input.password, row.password_hash)) {
    throw new Error("Invalid email or password.");
  }
  if (row.status === "suspended") throw new Error("This account has been suspended.");
  await db
    .prepare("UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?")
    .run(nowIso(), nowIso(), row.id);
  await createSession(row.id);
  await writeAudit(`user:${row.id}`, "user.login", "user", row.id);
  return toSessionUser(row);
};

export const logoutUser = async (): Promise<{ ok: true }> => {
  const token = getCookie(SESSION_COOKIE);
  if (token) {
    await getDb().prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
  }
  deleteCookie(SESSION_COOKIE, { path: "/" });
  return { ok: true };
};

export const getSessionUser = async (): Promise<SessionUser | null> => {
  await ensureAdminSeed();
  const token = getCookie(SESSION_COOKIE);
  if (!token) return null;
  const db = getDb();
  const row = await db
    .prepare(
      `SELECT u.*, s.expires_at FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .get<UserRow & { expires_at: string }>(hashToken(token));
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
    return null;
  }
  if (row.status === "suspended") return null;
  return toSessionUser(row);
};

export const requireUser = async (): Promise<SessionUser> => {
  const user = await getSessionUser();
  if (!user) throw new Error("Please sign in to continue.");
  return user;
};

export const requirePermission = async (permission: Permission): Promise<SessionUser> => {
  const user = await requireUser();
  if (!can(user.role, permission)) throw new Error("You do not have permission to do that.");
  return user;
};

export const clientIp = (): string =>
  getRequestHeader("x-forwarded-for")?.split(",")[0]?.trim() ||
  getRequestHeader("x-real-ip")?.trim() ||
  "";
