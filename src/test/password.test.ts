import { describe, expect, it } from "vitest";
import { hashPassword, passwordIssues, verifyPassword } from "@/lib/password";

describe("password hashing", () => {
  it("hashes and verifies a password", () => {
    const hash = hashPassword("CorrectHorse9");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(hash).not.toContain("CorrectHorse9");
    expect(verifyPassword("CorrectHorse9", hash)).toBe(true);
  });

  it("rejects the wrong password and malformed hashes", () => {
    const hash = hashPassword("CorrectHorse9");
    expect(verifyPassword("wrong-password1", hash)).toBe(false);
    expect(verifyPassword("CorrectHorse9", "not-a-hash")).toBe(false);
  });

  it("produces unique salts", () => {
    expect(hashPassword("SamePass1")).not.toBe(hashPassword("SamePass1"));
  });

  it("validates password strength", () => {
    expect(passwordIssues("short")).toEqual(
      expect.arrayContaining([
        "Password must be at least 8 characters.",
        "Password must contain at least one letter and one number.",
      ]),
    );
    expect(passwordIssues("longenough")).toContain(
      "Password must contain at least one letter and one number.",
    );
    expect(passwordIssues("GoodPass9")).toEqual([]);
  });
});
