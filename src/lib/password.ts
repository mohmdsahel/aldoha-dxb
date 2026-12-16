import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const KEY_LENGTH = 64;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;

export const hashPassword = (password: string): string => {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, KEY_LENGTH, SCRYPT_PARAMS).toString("hex");
  return `scrypt$${salt}$${derived}`;
};

export const verifyPassword = (password: string, stored: string): boolean => {
  const [scheme, salt, expectedHex] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !expectedHex) return false;
  try {
    const expected = Buffer.from(expectedHex, "hex");
    const actual = scryptSync(password, salt, expected.length, SCRYPT_PARAMS);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
};

export const passwordIssues = (password: string): string[] => {
  const issues: string[] = [];
  if (password.length < 8) issues.push("Password must be at least 8 characters.");
  if (password.length > 200) issues.push("Password is too long.");
  if (!/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
    issues.push("Password must contain at least one letter and one number.");
  }
  return issues;
};
