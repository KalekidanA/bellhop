import { env } from "@/lib/env";

/** Minimal Twilio Messages API client. Dev/test: BELLHOP_FAKE_TWILIO_URL points it at a fake server. */
const base = () =>
  (process.env.NODE_ENV !== "production" && process.env.BELLHOP_FAKE_TWILIO_URL?.replace(/\/$/, "")) || "https://api.twilio.com";

export const twilioConfigured = () => !!(env().TWILIO_ACCOUNT_SID && env().TWILIO_AUTH_TOKEN && env().TWILIO_FROM);

/** Thrown when Twilio rejected the request (4xx): nothing was sent, so nothing is billed. */
export class SmsRejected extends Error {}

export async function sendSms(to: string, body: string) {
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_FROM: from } = env();
  if (!sid || !token || !from) throw new SmsRejected("SMS isn't configured on this server.");
  const res = await fetch(`${base()}/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ To: to, From: from, Body: body }),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status >= 400 && res.status < 500) throw new SmsRejected(`Twilio rejected the text (${res.status}).`);
  if (!res.ok) throw new Error(`Twilio returned ${res.status}.`);
}

/** E.164, e.g. +15551234567. */
export const normalizePhone = (input: string) => {
  const p = input.replace(/[\s().-]/g, "");
  return /^\+[1-9]\d{7,14}$/.test(p) ? p : null;
};
