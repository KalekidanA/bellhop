import { randomInt } from "node:crypto";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { hmacToken } from "@/lib/tokens";
import { namedLimiter } from "@/lib/rate-limit";
import { agencyContextFor, onSmsCapReached } from "./context";
import { smsBody } from "./quota";
import { refundSms, reserveSms } from "./usage";
import { sendSms, SmsRejected } from "./twilio";
import { loadBrand } from "./branding";

const CODE_TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;
const codeHash = (userId: string, phone: string, code: string) => hmacToken(env().SESSION_SECRET, `phone:${userId}:${phone}:${code}`);

/** Counts one text against the pool, sends it, and gives it back if Twilio refused it. */
async function meteredSend(o: { agencyId: string; period: string; base: { sms: number }; workspaceId: string; refId: string; to: string; body: string }) {
  const r = await reserveSms({ ...o, base: o.base.sms });
  if (r === "exhausted") {
    await onSmsCapReached(o);
    return "exhausted" as const;
  }
  try {
    await sendSms(o.to, smsBody(o.body));
  } catch (e) {
    if (e instanceof SmsRejected) await refundSms(o);
    throw e;
  }
  return "sent" as const;
}

/** Texts a 6-digit code (uses one text from the agency's pool). */
export async function startPhoneVerification(userId: string, workspaceId: string, phone: string) {
  const agency = await agencyContextFor(workspaceId);
  if (!agency?.active) return { error: "Text alerts are part of the Business and Agency plans." };
  if (namedLimiter("sms:verify", [3, 1 / 1200]).take(userId)) return { error: "Too many codes. Try again in a few minutes." };
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await db.user.update({
    where: { id: userId },
    data: { pendingPhone: phone, phoneCodeHash: codeHash(userId, phone, code), phoneCodeExpiresAt: new Date(Date.now() + CODE_TTL_MS), phoneCodeAttempts: 0 },
  });
  const brand = await loadBrand(workspaceId);
  try {
    const r = await meteredSend({ agencyId: agency.agencyId, period: agency.period, base: agency.base, workspaceId, refId: `verify:${userId}:${Date.now()}`, to: phone, body: `${brand.name} code: ${code}. It expires in 10 minutes.` });
    if (r === "exhausted") return { error: agency.isBusiness ? "This month's texts are used up. Add a top-up on the billing page." : "This month's texts are used up. Ask your agency owner for a top-up." };
  } catch {
    return { error: "We couldn't text that number. Check it and try again." };
  }
  return { ok: true };
}

export async function confirmPhoneVerification(userId: string, code: string) {
  const u = await db.user.findUnique({ where: { id: userId }, select: { pendingPhone: true, phoneCodeHash: true, phoneCodeExpiresAt: true, phoneCodeAttempts: true } });
  if (!u?.pendingPhone || !u.phoneCodeHash || !u.phoneCodeExpiresAt || u.phoneCodeExpiresAt < new Date()) return { error: "That code expired. Send a new one." };
  if (u.phoneCodeAttempts >= MAX_ATTEMPTS) return { error: "Too many wrong codes. Send a new one." };
  if (codeHash(userId, u.pendingPhone, code.trim()) !== u.phoneCodeHash) {
    await db.user.update({ where: { id: userId }, data: { phoneCodeAttempts: { increment: 1 } } });
    return { error: "That code isn't right." };
  }
  await db.user.update({
    where: { id: userId },
    data: { phone: u.pendingPhone, phoneVerifiedAt: new Date(), pendingPhone: null, phoneCodeHash: null, phoneCodeExpiresAt: null, phoneCodeAttempts: 0 },
  });
  return { ok: true };
}

/** Job handler: one escalation text to one member. Over the cap it is skipped (email alerts still go). */
export async function deliverSms({ conversationId = "", userId = "", eventId = "", text = "" }: Record<string, string>) {
  const convo = await db.conversation.findUnique({ where: { id: conversationId }, select: { workspaceId: true } });
  const user = await db.user.findUnique({ where: { id: userId }, select: { phone: true, phoneVerifiedAt: true } });
  if (!convo || !user?.phone || !user.phoneVerifiedAt) return;
  const agency = await agencyContextFor(convo.workspaceId);
  if (!agency?.active) return;
  try {
    await meteredSend({ agencyId: agency.agencyId, period: agency.period, base: agency.base, workspaceId: convo.workspaceId, refId: `${eventId}:${userId}`, to: user.phone, body: text });
  } catch (e) {
    if (e instanceof SmsRejected) return; // Bad number etc.: not retried, not counted.
    throw e;
  }
}
