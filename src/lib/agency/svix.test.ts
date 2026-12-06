import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifySvix } from "./svix";

const raw = Buffer.from("supersecretkey-supersecretkey-32");
const secret = `whsec_${raw.toString("base64")}`;
const body = JSON.stringify({ type: "email.received", data: { email_id: "e_1" } });
const now = 1_765_000_000_000;
const ts = String(now / 1000);
const sig = (b = body, t = ts, id = "msg_1", key = raw) => `v1,${createHmac("sha256", key).update(`${id}.${t}.${b}`).digest("base64")}`;

describe("verifySvix (Resend webhooks)", () => {
  it("accepts a valid signature, also among several", () => {
    expect(verifySvix(secret, body, { id: "msg_1", timestamp: ts, signature: sig() }, now)).toBe(true);
    expect(verifySvix(secret, body, { id: "msg_1", timestamp: ts, signature: `v1,AAAA ${sig()}` }, now)).toBe(true);
  });
  it("rejects tampering, wrong secret, wrong id, stale timestamps and missing headers", () => {
    expect(verifySvix(secret, body + " ", { id: "msg_1", timestamp: ts, signature: sig() }, now)).toBe(false);
    expect(verifySvix(secret, body, { id: "msg_1", timestamp: ts, signature: sig(body, ts, "msg_1", Buffer.from("other")) }, now)).toBe(false);
    expect(verifySvix(secret, body, { id: "msg_2", timestamp: ts, signature: sig() }, now)).toBe(false);
    const old = String(now / 1000 - 301);
    expect(verifySvix(secret, body, { id: "msg_1", timestamp: old, signature: sig(body, old) }, now)).toBe(false);
    expect(verifySvix(secret, body, { id: null, timestamp: ts, signature: sig() }, now)).toBe(false);
  });
});
