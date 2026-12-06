import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { openString, sealString } from "@/lib/crypto";
import { newTotpSecret, verifyTotp } from "@/lib/totp";
import { hashBackupCode, lockedMessage, lockoutMs, looksLikeTotp, newBackupCodes } from "@/lib/two-factor-rules";
import { sendEmail } from "@/lib/email";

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

/** Error to show when code entry is paused after repeated wrong codes, else null. */
export async function secondFactorLocked(userId: string, now = new Date()) {
  const u = await db.user.findUnique({ where: { id: userId }, select: { twoFactorLockedUntil: true } });
  return u?.twoFactorLockedUntil && u.twoFactorLockedUntil > now ? lockedMessage(u.twoFactorLockedUntil, now) : null;
}

/** Accepts a 6-digit app code (each step once) or an unused backup code (single use). Wrong codes count toward a lockout. */
export async function verifySecondFactor(userId: string, code: string, now = new Date()): Promise<"totp" | "backup" | null> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { totpSecret: true, totpLastStep: true, totpEnabledAt: true, twoFactorLockedUntil: true } });
  if (!user?.totpSecret || !user.totpEnabledAt) return null;
  if (user.twoFactorLockedUntil && user.twoFactorLockedUntil > now) return null;
  const kind = await checkSecondFactor(userId, user, code, now);
  if (kind) await db.user.update({ where: { id: userId }, data: { twoFactorFailures: 0, twoFactorLockedUntil: null } });
  else await recordFailure(userId, now);
  return kind;
}

async function recordFailure(userId: string, now: Date) {
  // Atomic increment, so concurrent guesses can't share one count.
  const { twoFactorFailures: failures, email } = await db.user.update({
    where: { id: userId },
    data: { twoFactorFailures: { increment: 1 } },
    select: { twoFactorFailures: true, email: true },
  });
  const ms = lockoutMs(failures);
  if (!ms) return;
  await db.user.update({ where: { id: userId }, data: { twoFactorLockedUntil: new Date(now.getTime() + ms) } });
  await sendEmail({
    to: email,
    subject: "Someone entered wrong sign-in codes",
    text: `There were ${failures} wrong two-step codes in a row on your Ostel account, so code entry is paused for a while.\n\nIf this was you, wait and try again with the newest code in your authenticator app. If it wasn't, someone may know your password: change it now, and contact support.`,
  }).catch((e) => console.error("[2fa] lock email failed", e instanceof Error ? e.message : e));
}

async function checkSecondFactor(
  userId: string,
  user: { totpSecret: string | null; totpLastStep: number | null },
  code: string,
  now: Date,
): Promise<"totp" | "backup" | null> {
  if (!user.totpSecret) return null;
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
