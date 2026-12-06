import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { openString, sealString } from "@/lib/crypto";
import { newTotpSecret, verifyTotp } from "@/lib/totp";
import { hashBackupCode, looksLikeTotp, newBackupCodes } from "@/lib/two-factor-rules";

const aad = (userId: string) => `totp:${userId}`;
const secret = () => env().SESSION_SECRET;

/** Starts (or restarts) setup with a fresh secret; the current one keeps working until confirmed. */
export async function beginSetup(userId: string) {
  const totp = newTotpSecret();
  await db.user.update({ where: { id: userId }, data: { totpPendingSecret: sealString(totp, aad(userId)) } });
  return totp;
}

export async function pendingSecret(userId: string) {
  const u = await db.user.findUnique({ where: { id: userId }, select: { totpPendingSecret: true } });
  return u?.totpPendingSecret ? openString(u.totpPendingSecret, aad(userId)) : null;
}

async function replaceBackupCodes(userId: string) {
  const codes = newBackupCodes();
  await db.$transaction([
    db.backupCode.deleteMany({ where: { userId } }),
    db.backupCode.createMany({ data: codes.map((c) => ({ userId, codeHash: hashBackupCode(secret(), userId, c) })) }),
  ]);
  return codes;
}

/** Checks the first code from the app; on success turns two-step on and returns the 10 backup codes (shown once). */
export async function confirmSetup(userId: string, code: string, now = new Date()) {
  const totp = await pendingSecret(userId);
  if (!totp) return null;
  const step = verifyTotp(totp, code, { nowMs: now.getTime() });
  if (step === null) return null;
  await db.user.update({
    where: { id: userId },
    data: { totpSecret: sealString(totp, aad(userId)), totpPendingSecret: null, totpEnabledAt: now, totpLastStep: step, twoFactorDueAt: null },
  });
  return replaceBackupCodes(userId);
}

export const regenerateBackupCodes = (userId: string) => replaceBackupCodes(userId);

/** Accepts a 6-digit app code (each step once) or an unused backup code (single use). */
export async function verifySecondFactor(userId: string, code: string, now = new Date()): Promise<"totp" | "backup" | null> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { totpSecret: true, totpLastStep: true, totpEnabledAt: true } });
  if (!user?.totpSecret || !user.totpEnabledAt) return null;
  if (looksLikeTotp(code)) {
    const step = verifyTotp(openString(user.totpSecret, aad(userId)), code, { nowMs: now.getTime(), lastStep: user.totpLastStep });
    if (step === null) return null;
    // Conditional update: two requests racing with the same code can't both win.
    const { count } = await db.user.updateMany({
      where: { id: userId, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
      data: { totpLastStep: step },
    });
    return count === 1 ? "totp" : null;
  }
  if (code.length > 40) return null;
  const { count } = await db.backupCode.updateMany({
    where: { userId, codeHash: hashBackupCode(secret(), userId, code), usedAt: null },
    data: { usedAt: now },
  });
  return count === 1 ? "backup" : null;
}

export const backupCodesLeft = (userId: string) => db.backupCode.count({ where: { userId, usedAt: null } });

export async function disableTwoFactor(userId: string) {
  await db.$transaction([
    db.user.update({ where: { id: userId }, data: { totpSecret: null, totpPendingSecret: null, totpEnabledAt: null, totpLastStep: null } }),
    db.backupCode.deleteMany({ where: { userId } }),
  ]);
}
