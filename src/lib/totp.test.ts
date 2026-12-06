import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, hotp, newTotpSecret, otpauthUri, totpCode, totpStep, verifyTotp } from "./totp";

describe("RFC 6238 Appendix B (SHA-1, 8 digits)", () => {
  const key = Buffer.from("12345678901234567890");
  const vectors: [number, string][] = [
    [59, "94287082"],
    [1111111109, "07081804"],
    [1111111111, "14050471"],
    [1234567890, "89005924"],
    [2000000000, "69279037"],
    [20000000000, "65353130"],
  ];
  for (const [t, code] of vectors) it(`T=${t}`, () => expect(hotp(key, totpStep(t * 1000), 8)).toBe(code));
});

describe("RFC 4226 Appendix D (HOTP)", () => {
  it("first counters", () => {
    const key = Buffer.from("12345678901234567890");
    expect([0, 1, 2, 9].map((c) => hotp(key, c))).toEqual(["755224", "287082", "359152", "520489"]);
  });
});

describe("base32", () => {
  it("round-trips and matches the RFC 4648 example", () => {
    expect(base32Encode(Buffer.from("foobar"))).toBe("MZXW6YTBOI");
    expect(base32Decode("mzxw 6ytb oi").toString()).toBe("foobar");
    const s = newTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Encode(base32Decode(s))).toBe(s);
  });
});

describe("verifyTotp window", () => {
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  const now = 1_700_000_015_000;
  const at = (offsetSteps: number) => totpCode(secret, now + offsetSteps * 30_000);

  it("accepts the current step and ±1 step of drift", () => {
    expect(verifyTotp(secret, at(0), { nowMs: now })).toBe(totpStep(now));
    expect(verifyTotp(secret, at(-1), { nowMs: now })).toBe(totpStep(now) - 1);
    expect(verifyTotp(secret, at(1), { nowMs: now })).toBe(totpStep(now) + 1);
  });
  it("rejects codes two steps away, wrong codes and junk", () => {
    expect(verifyTotp(secret, at(-2), { nowMs: now })).toBeNull();
    expect(verifyTotp(secret, at(2), { nowMs: now })).toBeNull();
    expect(verifyTotp(secret, String((Number(at(0)) + 1) % 1e6).padStart(6, "0"), { nowMs: now })).toBeNull();
    expect(verifyTotp(secret, "12345", { nowMs: now })).toBeNull();
    expect(verifyTotp(secret, "abcdef", { nowMs: now })).toBeNull();
  });
  it("refuses replays at or before the last accepted step", () => {
    const step = totpStep(now);
    expect(verifyTotp(secret, at(0), { nowMs: now, lastStep: step })).toBeNull();
    expect(verifyTotp(secret, at(-1), { nowMs: now, lastStep: step - 1 })).toBeNull();
    expect(verifyTotp(secret, at(1), { nowMs: now, lastStep: step })).toBe(step + 1);
  });
  it("allows spaces in typed codes", () => {
    const c = at(0);
    expect(verifyTotp(secret, `${c.slice(0, 3)} ${c.slice(3)}`, { nowMs: now })).not.toBeNull();
  });
});

it("otpauth URI carries issuer, account and parameters", () => {
  const uri = otpauthUri("JBSWY3DPEHPK3PXP", "a@b.co", "Ostel");
  expect(uri).toBe("otpauth://totp/Ostel%3Aa%40b.co?secret=JBSWY3DPEHPK3PXP&issuer=Ostel&algorithm=SHA1&digits=6&period=30");
});
