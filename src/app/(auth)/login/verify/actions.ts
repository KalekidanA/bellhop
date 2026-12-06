"use server";

import { redirect } from "next/navigation";
import { completeTwoFactor, destroySession, getPendingSession } from "@/lib/auth";
import { authRateLimited } from "@/lib/auth-limits";
import { sendEmail } from "@/lib/email";
import { env } from "@/lib/env";
import { safeNext } from "@/lib/safe-next";
import { secondFactorLocked, verifySecondFactor } from "@/lib/two-factor";
import type { FormState } from "../../actions";

export async function verifyLogin(_: FormState, form: FormData): Promise<FormState> {
  const session = await getPendingSession();
  if (!session) redirect("/login");
  const limited = await authRateLimited("twofactor", session.userId);
  if (limited) return { error: limited };
  const locked = await secondFactorLocked(session.userId);
  if (locked) return { error: locked };
  const code = String(form.get("code") ?? "").trim().slice(0, 64);
  const kind = code ? await verifySecondFactor(session.userId, code) : null;
  if (!kind) return { error: "That code didn't work. Use the newest code in your app, or one of your backup codes." };
  await completeTwoFactor(session.id, { remember: form.get("remember") === "on" });
  const next = safeNext(form.get("next"));
  redirect(kind === "backup" ? "/security?backup=used" : next);
}

/** Lost phone + backup codes: a support request from the account's own email address. */
export async function requestRecovery(): Promise<FormState> {
  const session = await getPendingSession();
  if (!session) redirect("/login");
  const limited = await authRateLimited("recovery", session.userId);
  if (limited) return { error: limited };
  const to = env().SUPPORT_EMAIL;
  if (!to) return { error: "Recovery requests aren't set up on this server. Contact your Ostel administrator." };
  const { email, name, id } = session.user;
  await sendEmail({
    to,
    subject: `Two-step recovery request: ${email}`,
    replyTo: email,
    text: `${name ?? ""} <${email}> (user ${id}) can't sign in: lost authenticator and backup codes.\n\nBefore resetting, confirm by replying to this address (the account's own email) and checking the request is real.\nReset with: npx tsx scripts/reset-two-step.ts ${email}`,
  });
  await sendEmail({
    to: email,
    subject: "We got your two-step recovery request",
    text: "Someone (hopefully you) asked to recover access to your account because the authenticator app and backup codes are lost.\n\nWe'll reply to this email address to confirm it's you before turning two-step login off. If this wasn't you, reply and tell us, and change your password.",
  });
  return { ok: "Request sent. We'll email you at your account address to confirm it's you, usually within one business day." };
}

export async function cancelTwoFactorLogin() {
  await destroySession();
  redirect("/login");
}
