import { describe, expect, it } from "vitest";
import { hashPassword, hmacToken, randomToken, referralCode, verifyPassword } from "./tokens";

describe("password hashing", () => {
  it("verifies the right password and rejects others", async () => {
    const stored = await hashPassword("correct horse battery");
    expect(stored.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("correct horse battery", stored)).toBe(true);
    expect(await verifyPassword("wrong", stored)).toBe(false);
  });

  it("salts each hash", async () => {
    expect(await hashPassword("same")).not.toBe(await hashPassword("same"));
  });

  it("rejects malformed hashes", async () => {
    expect(await verifyPassword("x", "garbage")).toBe(false);
    expect(await verifyPassword("x", "bcrypt$1$2$3$a$b")).toBe(false);
  });
});

describe("tokens", () => {
  it("generates unique url-safe tokens", () => {
    const a = randomToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomToken()).not.toBe(a);
  });

  it("hmac depends on the secret", () => {
    expect(hmacToken("s1", "t")).not.toBe(hmacToken("s2", "t"));
    expect(hmacToken("s1", "t")).toBe(hmacToken("s1", "t"));
  });

  it("referral codes avoid ambiguous characters", () => {
    for (let i = 0; i < 50; i++) expect(referralCode()).toMatch(/^[a-hjkmnp-z2-9]{8}$/);
  });
});
