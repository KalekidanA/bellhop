import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { newWebhookSecret, signWebhook, verifyWebhook } from "./webhook-signing";

const secret = "whsec_test_secret";
const body = JSON.stringify({ id: "evt_1", type: "conversation.needs_human" });
const t = 1_800_000_000;
const now = t * 1000;

describe("webhook signing", () => {
  it("produces t=…,v1=<HMAC-SHA256 of '<t>.<body>'>", () => {
    const expected = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
    expect(signWebhook(secret, body, t)).toBe(`t=${t},v1=${expected}`);
  });

  it("verifies its own signature", () => {
    expect(verifyWebhook(secret, body, signWebhook(secret, body, t), { now })).toBe(true);
  });

  it("rejects a changed body, wrong secret or tampered timestamp", () => {
    const header = signWebhook(secret, body, t);
    expect(verifyWebhook(secret, body + " ", header, { now })).toBe(false);
    expect(verifyWebhook("whsec_other", body, header, { now })).toBe(false);
    expect(verifyWebhook(secret, body, header.replace(`t=${t}`, `t=${t + 1}`), { now })).toBe(false);
  });

  it("rejects stale or future timestamps outside the tolerance", () => {
    const header = signWebhook(secret, body, t);
    expect(verifyWebhook(secret, body, header, { now: now + 301_000 })).toBe(false);
    expect(verifyWebhook(secret, body, header, { now: now - 301_000 })).toBe(false);
    expect(verifyWebhook(secret, body, header, { now: now + 299_000 })).toBe(true);
  });

  it("accepts any matching v1 during rotation and ignores junk", () => {
    const good = signWebhook(secret, body, t).split(",")[1];
    expect(verifyWebhook(secret, body, `t=${t},v1=${"0".repeat(64)},${good}`, { now })).toBe(true);
    for (const h of [null, "", "garbage", `t=${t}`, `v1=${"a".repeat(64)}`, `t=abc,${good}`, `t=${t},v1=zz`]) {
      expect(verifyWebhook(secret, body, h, { now })).toBe(false);
    }
  });

  it("makes distinct url-safe secrets", () => {
    const a = newWebhookSecret();
    expect(a).toMatch(/^whsec_[\w-]{43}$/);
    expect(a).not.toBe(newWebhookSecret());
  });
});
