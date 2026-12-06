import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { totpCode } from "@/lib/totp";
import { backupCodesLeft, beginSetup, confirmSetup, disableTwoFactor, pendingSecret, regenerateBackupCodes, secondFactorLocked, verifySecondFactor } from "./two-factor";

// Runs against the real database (skipped when none is configured).
const hasDb = !!process.env.DATABASE_URL && !!process.env.ENCRYPTION_KEY;
let userId = "";

describe.skipIf(!hasDb)("two-step login (db)", () => {
  beforeAll(async () => {
    userId = (await db.user.create({ data: { email: `2fa-${Date.now()}@test.dev` } })).id;
  });
  afterAll(async () => {
    if (userId) await db.user.delete({ where: { id: userId } });
  });

  const t0 = new Date("2026-12-06T12:00:00Z").getTime();
  let secret = "";
  let codes: string[] = [];

  it("setup only turns on with a valid code, and returns 10 backup codes", async () => {
    secret = await beginSetup(userId);
    expect(await pendingSecret(userId)).toBe(secret);
    const stored = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(stored.totpPendingSecret).not.toContain(secret);
    expect(await confirmSetup(userId, "000000", new Date(t0))).toBeNull();
    codes = (await confirmSetup(userId, totpCode(secret, t0), new Date(t0)))!;
    expect(codes).toHaveLength(10);
    const u = await db.user.findUniqueOrThrow({ where: { id: userId } });
    expect(u.totpEnabledAt).not.toBeNull();
    expect(u.totpPendingSecret).toBeNull();
    expect(await backupCodesLeft(userId)).toBe(10);
    const rows = await db.backupCode.findMany({ where: { userId } });
    expect(rows.some((r) => codes.includes(r.codeHash))).toBe(false);
  });

  it("an app code works once (the setup code can't be replayed)", async () => {
    expect(await verifySecondFactor(userId, totpCode(secret, t0), new Date(t0))).toBeNull();
    const next = t0 + 30_000;
    expect(await verifySecondFactor(userId, totpCode(secret, next), new Date(next))).toBe("totp");
    expect(await verifySecondFactor(userId, totpCode(secret, next), new Date(next))).toBeNull();
  });

  it("two concurrent uses of one code: only one wins", async () => {
    const at = t0 + 120_000;
    const results = await Promise.all([1, 2, 3].map(() => verifySecondFactor(userId, totpCode(secret, at), new Date(at))));
    expect(results.filter((r) => r === "totp")).toHaveLength(1);
  });

  it("a backup code works exactly once", async () => {
    const code = codes[0]!;
    expect(await verifySecondFactor(userId, code.toUpperCase())).toBe("backup");
    expect(await verifySecondFactor(userId, code)).toBeNull();
    expect(await backupCodesLeft(userId)).toBe(9);
    expect(await verifySecondFactor(userId, "zzzzz-zzzzz")).toBeNull();
  });

  it("new backup codes cancel the old ones", async () => {
    const fresh = await regenerateBackupCodes(userId);
    expect(await verifySecondFactor(userId, codes[1]!)).toBeNull();
    expect(await verifySecondFactor(userId, fresh[0]!)).toBe("backup");
  });

  it("turning off clears everything", async () => {
    await disableTwoFactor(userId);
    expect(await verifySecondFactor(userId, totpCode(secret, Date.now()))).toBeNull();
    expect(await backupCodesLeft(userId)).toBe(0);
  });

  it("5 wrong codes in a row pause code entry, even for the right code, until the lock ends", async () => {
    const fresh = await beginSetup(userId);
    const at = Date.now();
    expect(await confirmSetup(userId, totpCode(fresh, at), new Date(at))).not.toBeNull();
    await db.user.update({ where: { id: userId }, data: { twoFactorFailures: 0, twoFactorLockedUntil: null } });
    for (let i = 0; i < 5; i++) expect(await verifySecondFactor(userId, "000000", new Date(at))).toBeNull();
    expect(await secondFactorLocked(userId, new Date(at))).toMatch(/15 minutes/);
    expect(await verifySecondFactor(userId, totpCode(fresh, at + 30_000), new Date(at + 30_000))).toBeNull();
    const later = at + 16 * 60_000;
    expect(await secondFactorLocked(userId, new Date(later))).toBeNull();
    expect(await verifySecondFactor(userId, totpCode(fresh, later), new Date(later))).toBe("totp");
    expect((await db.user.findUniqueOrThrow({ where: { id: userId } })).twoFactorFailures).toBe(0);
  });
});
