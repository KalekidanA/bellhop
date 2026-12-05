import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { b64url, buildPushRequest, encryptPayload, generateVapidKeys, parseSubscription, sendPush, vapidAuthorization } from "./webpush";

const fromB64 = (s: string) => Buffer.from(s, "base64url");

function userAgent() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return { ecdh, sub: { endpoint: "https://push.example.net/send/abc", keys: { p256dh: b64url(ecdh.getPublicKey()), auth: b64url(auth) } }, auth };
}

/** Receiver side of RFC 8291 / RFC 8188, written independently of the sender. */
function decrypt(body: Buffer, ua: ReturnType<typeof userAgent>) {
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body[20]!;
  const asPublic = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);
  expect(rs).toBe(4096);
  const secret = ua.ecdh.computeSecret(asPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), ua.ecdh.getPublicKey(), asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", secret, ua.auth, keyInfo, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(ciphertext.subarray(-16));
  const record = Buffer.concat([d.update(ciphertext.subarray(0, -16)), d.final()]);
  let end = record.length - 1;
  while (end >= 0 && record[end] === 0) end--;
  expect(record[end]).toBe(2); // last-record delimiter
  return record.subarray(0, end).toString("utf8");
}

describe("web push encryption (aes128gcm)", () => {
  it("round-trips through an independent receiver", () => {
    const ua = userAgent();
    const body = encryptPayload(JSON.stringify({ title: "Hola", body: "¿Dónde está mi pedido?" }), ua.sub.keys);
    expect(JSON.parse(decrypt(body, ua))).toEqual({ title: "Hola", body: "¿Dónde está mi pedido?" });
  });

  it("uses a fresh key pair and salt per message", () => {
    const ua = userAgent();
    const a = encryptPayload("x", ua.sub.keys);
    const b = encryptPayload("x", ua.sub.keys);
    expect(a.subarray(0, 16).equals(b.subarray(0, 16))).toBe(false);
    expect(a.subarray(21, 86).equals(b.subarray(21, 86))).toBe(false);
  });

  it("refuses payloads that don't fit one record", () => {
    const ua = userAgent();
    expect(() => encryptPayload("x".repeat(4000), ua.sub.keys)).toThrow();
  });
});

describe("VAPID", () => {
  it("signs an ES256 JWT for the push service origin that verifies with the public key", () => {
    const keys = generateVapidKeys();
    const now = new Date("2026-12-05T12:00:00Z");
    const auth = vapidAuthorization("https://fcm.googleapis.com/fcm/send/xyz", { ...keys, subject: "mailto:hi@ostel.thalorlabs.app" }, now);
    const [, t, k] = auth.match(/^vapid t=([^,]+), k=(.+)$/)!;
    expect(k).toBe(keys.publicKey);
    const [h, p, s] = t!.split(".");
    expect(JSON.parse(fromB64(h!).toString())).toEqual({ typ: "JWT", alg: "ES256" });
    const claims = JSON.parse(fromB64(p!).toString());
    expect(claims).toEqual({ aud: "https://fcm.googleapis.com", exp: now.getTime() / 1000 + 12 * 3600, sub: "mailto:hi@ostel.thalorlabs.app" });
    const pub = fromB64(keys.publicKey);
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64url(pub.subarray(1, 33)), y: b64url(pub.subarray(33)) }, format: "jwk" });
    expect(verify("sha256", Buffer.from(`${h}.${p}`), { key, dsaEncoding: "ieee-p1363" }, fromB64(s!))).toBe(true);
  });

  it("builds the request headers a push service expects", () => {
    const ua = userAgent();
    const req = buildPushRequest(ua.sub, "{}", { ...generateVapidKeys(), subject: "mailto:a@b.co" }, { ttl: 3600, urgency: "high", topic: "convo_1" });
    expect(req.url).toBe(ua.sub.endpoint);
    expect(req.headers).toMatchObject({ "Content-Encoding": "aes128gcm", TTL: "3600", Urgency: "high", Topic: "convo_1" });
    expect(req.headers.Authorization).toMatch(/^vapid t=/);
  });
});

describe("subscriptions", () => {
  it("accepts a browser PushSubscription JSON and rejects junk", () => {
    const ua = userAgent();
    expect(parseSubscription({ ...ua.sub, expirationTime: null })).toEqual(ua.sub);
    expect(parseSubscription({ endpoint: "http://push.example.net/x", keys: ua.sub.keys })).toBeNull(); // not https
    expect(parseSubscription({ endpoint: "https://127.0.0.1/x", keys: ua.sub.keys })).toBeNull(); // not a public host name
    expect(parseSubscription({ endpoint: ua.sub.endpoint, keys: { p256dh: "short", auth: ua.sub.keys.auth } })).toBeNull();
    expect(parseSubscription(null)).toBeNull();
  });
});

describe("sendPush (mocked push service)", () => {
  const vapid = { ...generateVapidKeys(), subject: "mailto:a@b.co" };

  it("posts the encrypted body and reports success", async () => {
    const ua = userAgent();
    const fetchImpl = vi.fn(async () => new Response(null, { status: 201 }));
    expect(await sendPush(ua.sub, { title: "t", body: "b", url: "/inbox" }, vapid, fetchImpl)).toBe("sent");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(ua.sub.endpoint);
    expect(JSON.parse(decrypt(Buffer.from(init.body as Uint8Array), ua))).toMatchObject({ title: "t", url: "/inbox" });
  });

  it("reports expired subscriptions as gone (404/410) and throws on other failures so the job retries", async () => {
    const ua = userAgent();
    for (const status of [404, 410]) expect(await sendPush(ua.sub, { title: "t" }, vapid, async () => new Response(null, { status }))).toBe("gone");
    await expect(sendPush(ua.sub, { title: "t" }, vapid, async () => new Response(null, { status: 500 }))).rejects.toThrow(/500/);
  });
});
