import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto";

/**
 * Web Push without a dependency: VAPID (RFC 8292) JWT signing + aes128gcm payload encryption
 * (RFC 8291 over RFC 8188), one record, with node:crypto.
 */

export type PushKeys = { p256dh: string; auth: string };
export type PushSubscriptionJson = { endpoint: string; keys: PushKeys };
export type VapidConfig = { publicKey: string; privateKey: string; subject: string };
export type PushPayload = { title: string; body?: string; url?: string; tag?: string };
type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const RECORD_SIZE = 4096;
const MAX_PLAINTEXT = RECORD_SIZE - 16 - 1 - 86; // tag, delimiter, header headroom

export const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const fromB64 = (s: string) => Buffer.from(s, "base64url");

export function generateVapidKeys() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { publicKey: b64url(ecdh.getPublicKey()), privateKey: b64url(ecdh.getPrivateKey()) };
}

export function encryptPayload(payload: string | Uint8Array, keys: PushKeys) {
  const plaintext = typeof payload === "string" ? Buffer.from(payload, "utf8") : Buffer.from(payload);
  if (plaintext.length > MAX_PLAINTEXT) throw new Error("Push payload too large.");
  const uaPublic = fromB64(keys.p256dh);
  const authSecret = fromB64(keys.auth);
  const as = createECDH("prime256v1");
  as.generateKeys();
  const asPublic = as.getPublicKey();
  const secret = as.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", secret, authSecret, keyInfo, 32));
  const salt = randomBytes(16);
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, body]);
}

export function vapidAuthorization(endpoint: string, vapid: VapidConfig, now = new Date()) {
  const pub = fromB64(vapid.publicKey);
  const key = createPrivateKey({
    key: { kty: "EC", crv: "P-256", d: vapid.privateKey, x: b64url(pub.subarray(1, 33)), y: b64url(pub.subarray(33, 65)) },
    format: "jwk",
  });
  const enc = (o: object) => b64url(Buffer.from(JSON.stringify(o)));
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now.getTime() / 1000) + 12 * 3600, sub: vapid.subject };
  const unsigned = `${enc({ typ: "JWT", alg: "ES256" })}.${enc(claims)}`;
  const sig = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${b64url(sig)}, k=${vapid.publicKey}`;
}

export function buildPushRequest(
  sub: PushSubscriptionJson,
  payload: string,
  vapid: VapidConfig,
  opts: { ttl?: number; urgency?: "normal" | "high"; topic?: string; now?: Date } = {},
) {
  const headers: Record<string, string> = {
    Authorization: vapidAuthorization(sub.endpoint, vapid, opts.now),
    "Content-Encoding": "aes128gcm",
    "Content-Type": "application/octet-stream",
    TTL: String(opts.ttl ?? 24 * 3600),
    Urgency: opts.urgency ?? "high",
  };
  // Topic: a newer notification for the same chat replaces an undelivered older one (max 32 url-safe chars).
  if (opts.topic) headers.Topic = opts.topic.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
  return { url: sub.endpoint, headers, body: encryptPayload(payload, sub.keys) };
}

const IP_HOST = /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\])$/i;

/** Validates a browser `PushSubscription.toJSON()`; null when unusable. */
export function parseSubscription(input: unknown): PushSubscriptionJson | null {
  if (!input || typeof input !== "object") return null;
  const { endpoint, keys } = input as { endpoint?: unknown; keys?: Partial<PushKeys> };
  if (typeof endpoint !== "string" || endpoint.length > 1000 || !keys) return null;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || IP_HOST.test(url.hostname) || !url.hostname.includes(".") || url.hostname.endsWith(".localhost")) return null;
  const { p256dh, auth } = keys;
  if (typeof p256dh !== "string" || typeof auth !== "string") return null;
  const pub = fromB64(p256dh);
  if (pub.length !== 65 || pub[0] !== 4 || fromB64(auth).length !== 16) return null;
  return { endpoint: url.toString(), keys: { p256dh, auth } };
}

/** One delivery. "gone" = the browser unsubscribed (delete it); other failures throw so the job retries. */
export async function sendPush(sub: PushSubscriptionJson, payload: PushPayload, vapid: VapidConfig, fetchImpl: FetchLike = fetch) {
  const req = buildPushRequest(sub, JSON.stringify(payload), vapid, { topic: payload.tag });
  const res = await fetchImpl(req.url, { method: "POST", headers: req.headers, body: new Uint8Array(req.body), redirect: "manual", signal: AbortSignal.timeout(10_000) });
  await res.body?.cancel();
  if (res.status === 404 || res.status === 410) return "gone" as const;
  if (res.status < 200 || res.status >= 300) throw new Error(`Push service responded ${res.status}.`);
  return "sent" as const;
}
