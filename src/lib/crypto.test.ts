import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, needsReencrypt, openString, sealString } from "./crypto";

const k1 = randomBytes(32).toString("base64");
const k2 = randomBytes(32).toString("base64");
const env1 = { ENCRYPTION_KEY: k1 } as unknown as NodeJS.ProcessEnv;

describe("AES-256-GCM secrets", () => {
  it("round-trips and uses a fresh 12-byte IV each time", () => {
    const a = encryptSecret("sk-test-123456", "ws1", env1);
    const b = encryptSecret("sk-test-123456", "ws1", env1);
    expect(a.iv).toHaveLength(12);
    expect(a.authTag).toHaveLength(16);
    expect(Buffer.from(a.iv).equals(Buffer.from(b.iv))).toBe(false);
    expect(Buffer.from(a.ciphertext).toString()).not.toContain("sk-test");
    expect(decryptSecret(a, "ws1", env1)).toBe("sk-test-123456");
  });

  it("rejects tampered ciphertext, a wrong tag, or another workspace's AAD", () => {
    const sealed = encryptSecret("secret", "ws1", env1);
    const flipped = new Uint8Array(sealed.ciphertext);
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    expect(() => decryptSecret({ ...sealed, ciphertext: flipped }, "ws1", env1)).toThrow();
    expect(() => decryptSecret({ ...sealed, authTag: new Uint8Array(16) }, "ws1", env1)).toThrow();
    expect(() => decryptSecret(sealed, "ws2", env1)).toThrow();
  });

  it("supports key rotation via versioned keys", () => {
    const old = encryptSecret("secret", "ws1", env1);
    const rotated = { ENCRYPTION_KEY: k2, ENCRYPTION_KEY_VERSION: "2", ENCRYPTION_KEY_V1: k1 } as unknown as NodeJS.ProcessEnv;
    expect(old.keyVersion).toBe(1);
    expect(needsReencrypt(old.keyVersion, rotated)).toBe(true);
    expect(decryptSecret(old, "ws1", rotated)).toBe("secret");
    const fresh = encryptSecret("secret", "ws1", rotated);
    expect(fresh.keyVersion).toBe(2);
    expect(() => decryptSecret(fresh, "ws1", env1)).toThrow(/version 2/);
  });

  it("refuses missing or short keys", () => {
    expect(() => encryptSecret("x", "a", {} as unknown as NodeJS.ProcessEnv)).toThrow(/not set/);
    expect(() => encryptSecret("x", "a", { ENCRYPTION_KEY: "c2hvcnQ=" } as unknown as NodeJS.ProcessEnv)).toThrow(/32 bytes/);
  });

  it("seals a secret into one string column and binds it to its AAD", () => {
    const sealed = sealString("whsec_abc", "alertsecret:ch1", env1);
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain("whsec");
    expect(openString(sealed, "alertsecret:ch1", env1)).toBe("whsec_abc");
    expect(() => openString(sealed, "alertsecret:ch2", env1)).toThrow();
    expect(() => openString("junk", "alertsecret:ch1", env1)).toThrow();
  });
});
