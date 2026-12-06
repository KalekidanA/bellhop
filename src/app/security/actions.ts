"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { markSteppedUp, requireUser } from "@/lib/auth";
import { authRateLimited } from "@/lib/auth-limits";
import { db } from "@/lib/db";
import { safeNext } from "@/lib/safe-next";
import { beginSetup, confirmSetup, disableTwoFactor, regenerateBackupCodes, secondFactorLocked, verifySecondFactor } from "@/lib/two-factor";
import { deviceCookieName, twoFactorRequired } from "@/lib/two-factor-rules";

export type SecurityState = { error?: string; ok?: string; codes?: string[] } | undefined;

const BAD_CODE = "That code didn't work. Use the newest code in your app, or a backup code.";

async function checkCode(userId: string, form: FormData) {
  const limited = await authRateLimited("twofactor", userId);
  if (limited) return limited;
  const locked = await secondFactorLocked(userId);
  if (locked) return locked;
  const code = String(form.get("code") ?? "").trim().slice(0, 64);
  return code && (await verifySecondFactor(userId, code)) ? null : BAD_CODE;
}

async function isRequired(userId: string) {
  const memberships = await db.membership.findMany({ where: { userId }, select: { role: true, workspace: { select: { plan: true } } } });
  return twoFactorRequired(memberships);
}

/** First setup, or moving to a new phone (which needs a current code). */
export async function startSetup(_: SecurityState, form: FormData): Promise<SecurityState> {
  const { user } = await requireUser();
  if (user.totpEnabledAt) {
    const error = await checkCode(user.id, form);
    if (error) return { error };
  }
  await beginSetup(user.id);
  redirect("/security");
}

export async function cancelSetup() {
  const { user } = await requireUser();
  await db.user.update({ where: { id: user.id }, data: { totpPendingSecret: null } });
  redirect("/security");
}

export async function confirmSetupAction(_: SecurityState, form: FormData): Promise<SecurityState> {
  const session = await requireUser();
  const limited = await authRateLimited("twofactor", session.userId);
  if (limited) return { error: limited };
  const codes = await confirmSetup(session.userId, String(form.get("code") ?? "").trim().slice(0, 20));
  if (!codes) return { error: "That code didn't match. Check the app shows Ostel, then type the newest 6-digit code." };
  await markSteppedUp(session.id);
  return { ok: "Two-step login is on.", codes };
}

export async function regenerateCodes(_: SecurityState, form: FormData): Promise<SecurityState> {
  const { user } = await requireUser();
  const error = await checkCode(user.id, form);
  if (error) return { error };
  return { ok: "New backup codes made. The old ones no longer work.", codes: await regenerateBackupCodes(user.id) };
}

export async function turnOff(_: SecurityState, form: FormData): Promise<SecurityState> {
  const { user } = await requireUser();
  if (await isRequired(user.id)) return { error: "Owners of paid workspaces must keep two-step login on. You can move it to a new phone instead." };
  const error = await checkCode(user.id, form);
  if (error) return { error };
  await disableTwoFactor(user.id);
  (await cookies()).delete(deviceCookieName(user.id));
  revalidatePath("/security");
  return { ok: "Two-step login is off." };
}

/** Re-enter a code before AI keys, billing changes and API keys. */
export async function stepUp(_: SecurityState, form: FormData): Promise<SecurityState> {
  const session = await requireUser();
  const error = await checkCode(session.userId, form);
  if (error) return { error };
  await markSteppedUp(session.id);
  redirect(safeNext(form.get("next")));
}
