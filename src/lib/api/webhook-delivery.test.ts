import { describe, expect, it } from "vitest";
import { verifyWebhook } from "@/lib/webhook-signing";
import { attemptDelivery, deliveryHeaders, eventBody, MAX_ATTEMPTS, nextRetryAt, RETRY_DELAYS_SECONDS } from "./webhook-delivery";

const secret = "whsec_test_secret";
const t0 = new Date("2026-12-06T12:00:00Z");
const body = eventBody({ eventId: "evt_1", type: "message.created", data: { message: { id: "m1" } }, now: t0 });

describe("event webhook signing", () => {
  it("signs the exact body with Ostel-Signature, verifiable by receivers", () => {
    const h = deliveryHeaders({ secret, body, type: "message.created", eventId: "evt_1", now: t0 });
    expect(h["Ostel-Event"]).toBe("message.created");
    expect(h["Ostel-Delivery"]).toBe("evt_1");
    expect(verifyWebhook(secret, body, h["Ostel-Signature"], { now: t0.getTime() })).toBe(true);
    expect(verifyWebhook("whsec_other", body, h["Ostel-Signature"], { now: t0.getTime() })).toBe(false);
    expect(verifyWebhook(secret, body.replace("m1", "m2"), h["Ostel-Signature"], { now: t0.getTime() })).toBe(false);
  });

  it("body carries id, type, created and data", () => {
    expect(JSON.parse(body)).toEqual({ id: "evt_1", type: "message.created", created: Math.floor(t0.getTime() / 1000), data: { message: { id: "m1" } } });
  });
});

describe("retries", () => {
  it("backs off 1m, 5m, 30m, 2h, 6h then gives up", () => {
    const delays = Array.from({ length: MAX_ATTEMPTS }, (_, i) => nextRetryAt(i + 1, t0)).map((d) => (d ? (d.getTime() - t0.getTime()) / 1000 : null));
    expect(delays).toEqual([...RETRY_DELAYS_SECONDS, null]);
    expect(MAX_ATTEMPTS).toBe(6);
  });

  it("succeeds on 2xx", async () => {
    const out = await attemptDelivery({ delivery: { eventId: "evt_1", type: "message.created", body, attempts: 0 }, secret, now: t0, post: async () => ({ status: 204 }) });
    expect(out).toEqual({ status: "SUCCEEDED", attempts: 1, responseStatus: 204, error: null, nextAttemptAt: null });
  });

  it("schedules a retry on 5xx, redirects and network errors, and re-signs each attempt", async () => {
    const seen: { sig: string; body: string }[] = [];
    let delivery = { eventId: "evt_1", type: "message.created", body, attempts: 0 };
    let now = t0;
    const failures = [{ status: 500 }, { status: 302 }, { error: "connect ECONNREFUSED" }];
    for (const f of failures) {
      const out = await attemptDelivery({ delivery, secret, now, post: async (h, b) => (seen.push({ sig: h["Ostel-Signature"]!, body: b }), f) });
      expect(out.status).toBe("PENDING");
      expect(out.nextAttemptAt).toEqual(nextRetryAt(out.attempts, now));
      delivery = { ...delivery, attempts: out.attempts };
      now = out.nextAttemptAt!;
    }
    expect(seen.map((s) => s.body)).toEqual([body, body, body]);
    expect(new Set(seen.map((s) => s.sig)).size).toBe(3);
    // Every attempt verifies at the time it was sent.
    expect(verifyWebhook(secret, body, seen[2]!.sig, { now: now.getTime() - RETRY_DELAYS_SECONDS[2] * 1000 })).toBe(true);
  });

  it("thrown errors count as failures", async () => {
    const out = await attemptDelivery({ delivery: { eventId: "e", type: "t", body, attempts: 0 }, secret, now: t0, post: async () => { throw new Error("timeout"); } });
    expect(out).toMatchObject({ status: "PENDING", attempts: 1, error: "timeout", responseStatus: null });
  });

  it("marks FAILED after the last attempt", async () => {
    const out = await attemptDelivery({ delivery: { eventId: "e", type: "t", body, attempts: MAX_ATTEMPTS - 1 }, secret, now: t0, post: async () => ({ status: 410 }) });
    expect(out).toEqual({ status: "FAILED", attempts: MAX_ATTEMPTS, responseStatus: 410, error: "Responded 410", nextAttemptAt: null });
  });
});
