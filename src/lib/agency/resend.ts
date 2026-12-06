import { env } from "@/lib/env";
import { resendBase } from "@/lib/email";

// Minimal Resend client for Agency features (domains API + inbound). Assumed shapes are logged in DECISIONS.md.

export class ResendError extends Error {}

async function call<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  const key = env().RESEND_API_KEY;
  if (!key) throw new ResendError("Email isn't configured on this server (RESEND_API_KEY).");
  const res = await fetch(`${resendBase()}${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw new ResendError(json.message ?? `Resend returned ${res.status}.`);
  return json;
}

export type DnsRecord = { record?: string; name: string; type: string; value: string; priority?: number; status?: string; ttl?: string };
export type ResendDomain = { id: string; name: string; status: string; records?: DnsRecord[] };

export const createDomain = (name: string) => call<ResendDomain>("POST", "/domains", { name });
export const getDomain = (id: string) => call<ResendDomain>("GET", `/domains/${encodeURIComponent(id)}`);
export const verifyDomain = (id: string) => call<{ id: string }>("POST", `/domains/${encodeURIComponent(id)}/verify`);
export const deleteDomain = (id: string) => call<{ id: string }>("DELETE", `/domains/${encodeURIComponent(id)}`);

export type ReceivedEmail = { id?: string; from?: string; to?: string[]; subject?: string; text?: string | null; html?: string | null; headers?: Record<string, string> | null; message_id?: string };

/** Full body of an inbound email (the webhook only carries metadata). */
export const getReceivedEmail = (id: string) => call<ReceivedEmail>("GET", `/emails/receiving/${encodeURIComponent(id)}`);
