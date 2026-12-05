import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkoutLink, parseStripeEvent, subscriptionState, verifyStripeSignature } from "./stripe-events";

const secret = "whsec_test_secret";
const body = JSON.stringify({ id: "evt_1", type: "customer.subscription.updated", created: 1_765_000_000, data: { object: {} } });
const sign = (t: number, payload = body, key = secret) => `t=${t},v1=${createHmac("sha256", key).update(`${t}.${payload}`).digest("hex")}`;
const now = 1_765_000_000_000;
const t = now / 1000;

describe("verifyStripeSignature", () => {
  it("accepts a valid signature on the raw body", () => {
    expect(verifyStripeSignature(secret, body, sign(t), now)).toBe(true);
  });
  it("accepts when one of several v1 signatures matches (secret rotation)", () => {
    const other = sign(t, body, "whsec_old").split(",")[1];
    expect(verifyStripeSignature(secret, body, `${sign(t)},${other}`, now)).toBe(true);
    expect(verifyStripeSignature(secret, body, `t=${t},${other},v0=abc`, now)).toBe(false);
  });
  it("rejects a tampered body, wrong secret, or re-serialized JSON", () => {
    expect(verifyStripeSignature(secret, body.replace("evt_1", "evt_2"), sign(t), now)).toBe(false);
    expect(verifyStripeSignature(secret, body, sign(t, body, "whsec_other"), now)).toBe(false);
    expect(verifyStripeSignature(secret, JSON.stringify(JSON.parse(body), null, 2), sign(t), now)).toBe(false);
  });
  it("rejects stale or future timestamps outside 5 minutes", () => {
    expect(verifyStripeSignature(secret, body, sign(t - 301), now)).toBe(false);
    expect(verifyStripeSignature(secret, body, sign(t + 301), now)).toBe(false);
    expect(verifyStripeSignature(secret, body, sign(t - 299), now)).toBe(true);
  });
  it("rejects missing or garbage headers", () => {
    expect(verifyStripeSignature(secret, body, null, now)).toBe(false);
    expect(verifyStripeSignature(secret, body, "", now)).toBe(false);
    expect(verifyStripeSignature(secret, body, `t=${t}`, now)).toBe(false);
    expect(verifyStripeSignature(secret, body, `v1=${"a".repeat(64)}`, now)).toBe(false);
  });
});

describe("parseStripeEvent", () => {
  it("parses events and rejects junk", () => {
    expect(parseStripeEvent(body)?.id).toBe("evt_1");
    expect(parseStripeEvent("not json")).toBeNull();
    expect(parseStripeEvent(JSON.stringify({ id: "evt", type: "x", created: 1 }))).toBeNull();
  });
});

describe("subscriptionState", () => {
  const sub = (o: Record<string, unknown>) => ({ id: "sub_1", customer: "cus_1", metadata: { workspaceId: "ws_1" }, ...o });
  it("active → PRO with period end from items (basil)", () => {
    const s = subscriptionState(sub({ status: "active", items: { data: [{ current_period_end: 1_767_000_000 }] } }));
    expect(s).toMatchObject({ plan: "PRO", status: "active", workspaceId: "ws_1", customerId: "cus_1", cancelAtPeriodEnd: false });
    expect(s?.renewsAt?.getTime()).toBe(1_767_000_000_000);
  });
  it("reads the legacy top-level period end and expanded customer", () => {
    const s = subscriptionState(sub({ status: "trialing", current_period_end: 1_767_000_000, customer: { id: "cus_9" } }));
    expect(s).toMatchObject({ plan: "PRO", customerId: "cus_9" });
    expect(s?.renewsAt?.getTime()).toBe(1_767_000_000_000);
  });
  it("past_due keeps Pro; canceled, unpaid and incomplete drop to Free", () => {
    expect(subscriptionState(sub({ status: "past_due" }))?.plan).toBe("PRO");
    for (const status of ["canceled", "unpaid", "incomplete", "incomplete_expired", "paused"]) {
      expect(subscriptionState(sub({ status }))?.plan).toBe("FREE");
    }
  });
  it("flags scheduled cancellation", () => {
    expect(subscriptionState(sub({ status: "active", cancel_at_period_end: true }))?.cancelAtPeriodEnd).toBe(true);
    expect(subscriptionState(sub({ status: "active", cancel_at: 1_767_000_000 }))?.cancelAtPeriodEnd).toBe(true);
  });
  it("returns null without id or status", () => {
    expect(subscriptionState({ status: "active" })).toBeNull();
    expect(subscriptionState({ id: "sub_1" })).toBeNull();
  });
});

describe("checkoutLink", () => {
  const session = { mode: "subscription", client_reference_id: "ws_1", customer: "cus_1", subscription: "sub_1", status: "complete", payment_status: "paid" };
  it("links a paid subscription checkout", () => {
    expect(checkoutLink(session)).toEqual({ workspaceId: "ws_1", subscriptionId: "sub_1", customerId: "cus_1", paid: true });
  });
  it("ignores other modes and incomplete sessions", () => {
    expect(checkoutLink({ ...session, mode: "payment" })).toBeNull();
    expect(checkoutLink({ ...session, subscription: null })).toBeNull();
    expect(checkoutLink({ ...session, payment_status: "unpaid" })?.paid).toBe(false);
  });
});
