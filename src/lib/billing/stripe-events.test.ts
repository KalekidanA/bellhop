import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { checkoutLink, foundingAfter, parseStripeEvent, planForItems, planSwitchParams, priceFor, subscriptionState, topupFromCheckout, verifyStripeSignature } from "./stripe-events";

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
    expect(checkoutLink(session)).toEqual({ workspaceId: "ws_1", subscriptionId: "sub_1", customerId: "cus_1", plan: "PRO", founding: false, paid: true });
  });
  it("ignores other modes and incomplete sessions", () => {
    expect(checkoutLink({ ...session, mode: "payment" })).toBeNull();
    expect(checkoutLink({ ...session, subscription: null })).toBeNull();
    expect(checkoutLink({ ...session, payment_status: "unpaid" })?.paid).toBe(false);
  });
});

describe("price id → plan", () => {
  const prices = { pro: "price_pro", agency: "price_agency", extraClient: "price_extra" };
  const sub = (items: unknown[], status = "active") => ({ id: "sub_1", status, customer: "cus_1", items: { data: items } });
  it("maps the Agency price to AGENCY and the Pro price to PRO", () => {
    expect(subscriptionState(sub([{ price: { id: "price_agency" }, quantity: 1 }]), prices)?.plan).toBe("AGENCY");
    expect(subscriptionState(sub([{ price: { id: "price_pro" }, quantity: 1 }]), prices)?.plan).toBe("PRO");
    expect(planForItems([{ price: "price_agency" }], prices)).toBe("AGENCY");
  });
  it("reads paid extra client seats from the add-on item", () => {
    const s = subscriptionState(sub([{ price: { id: "price_agency" } }, { id: "si_extra", price: { id: "price_extra" }, quantity: 3 }]), prices);
    expect(s).toMatchObject({ plan: "AGENCY", extraClients: 3, extraClientItemId: "si_extra" });
  });
  it("canceled Agency drops to Free with no extras", () => {
    const s = subscriptionState(sub([{ price: { id: "price_agency" } }, { price: { id: "price_extra" }, quantity: 3 }], "canceled"), prices);
    expect(s).toMatchObject({ plan: "FREE", extraClients: 0 });
  });
  it("checkout metadata picks the plan to activate", () => {
    const base = { mode: "subscription", client_reference_id: "ws_1", subscription: "sub_1", customer: "cus_1", status: "complete", payment_status: "paid" };
    expect(checkoutLink({ ...base, metadata: { plan: "AGENCY" } })?.plan).toBe("AGENCY");
    expect(checkoutLink(base)?.plan).toBe("PRO");
  });
});

describe("topupFromCheckout", () => {
  const s = (o: Record<string, unknown>) => ({ id: "cs_1", mode: "payment", payment_status: "paid", metadata: { topup: "ai", workspaceId: "ag_1" }, ...o });
  it("recognises paid AI and SMS top-ups", () => {
    expect(topupFromCheckout(s({}))).toEqual({ agencyId: "ag_1", kind: "AI_TOPUP", sessionId: "cs_1" });
    expect(topupFromCheckout(s({ metadata: { topup: "sms", workspaceId: "ag_1" } }))?.kind).toBe("SMS_TOPUP");
  });
  it("ignores unpaid, subscription and unknown sessions", () => {
    expect(topupFromCheckout(s({ payment_status: "unpaid" }))).toBeNull();
    expect(topupFromCheckout(s({ mode: "subscription" }))).toBeNull();
    expect(topupFromCheckout(s({ metadata: { topup: "gold", workspaceId: "ag_1" } }))).toBeNull();
  });
});

describe("all 7 price ids → plan + founding", () => {
  const prices = {
    pro: "p_pro",
    business: "p_biz",
    agency: "p_ag",
    proFounding: "p_pro_f",
    businessFounding: "p_biz_f",
    agencyFounding: "p_ag_f",
    extraClient: "p_extra",
  };
  const sub = (items: unknown[], status = "active") => ({ id: "sub_1", status, customer: "cus_1", items: { data: items } });
  const one = (price: string) => [{ id: "si_base", price: { id: price }, quantity: 1 }];
  it.each([
    ["p_pro", "PRO", false],
    ["p_pro_f", "PRO", true],
    ["p_biz", "BUSINESS", false],
    ["p_biz_f", "BUSINESS", true],
    ["p_ag", "AGENCY", false],
    ["p_ag_f", "AGENCY", true],
  ] as const)("%s → %s (founding %s)", (price, plan, founding) => {
    expect(subscriptionState(sub(one(price)), prices)).toMatchObject({ plan, founding, baseItemId: "si_base" });
    expect(planForItems(one(price), prices)).toBe(plan);
  });
  it("the extra-client add-on rides along with a founding Agency price", () => {
    const s = subscriptionState(sub([...one("p_ag_f"), { id: "si_x", price: { id: "p_extra" }, quantity: 2 }]), prices);
    expect(s).toMatchObject({ plan: "AGENCY", founding: true, extraClients: 2, baseItemId: "si_base" });
  });
  it("priceFor picks the founding price only for founding members", () => {
    expect(priceFor("BUSINESS", true, prices)).toBe("p_biz_f");
    expect(priceFor("BUSINESS", false, prices)).toBe("p_biz");
    expect(priceFor("AGENCY", true, prices)).toBe("p_ag_f");
    expect(priceFor("PRO", false, prices)).toBe("p_pro");
    // A missing founding price never silently becomes a regular-price checkout for a founding member.
    expect(priceFor("PRO", true, { ...prices, proFounding: undefined })).toBeUndefined();
  });
  it("switching plans keeps founding status (swaps to that plan's founding price)", () => {
    const params = planSwitchParams({ baseItemId: "si_base", extraClientItemId: null, target: "BUSINESS", founding: true, prices });
    expect(params).toMatchObject({ "items[0][id]": "si_base", "items[0][price]": "p_biz_f", proration_behavior: "create_prorations" });
    expect(planSwitchParams({ baseItemId: "si_base", extraClientItemId: null, target: "AGENCY", founding: false, prices })["items[0][price]"]).toBe("p_ag");
  });
  it("leaving Agency removes the extra-client add-on", () => {
    const params = planSwitchParams({ baseItemId: "si_base", extraClientItemId: "si_x", target: "PRO", founding: true, prices });
    expect(params).toMatchObject({ "items[0][price]": "p_pro_f", "items[1][id]": "si_x", "items[1][deleted]": "true" });
  });
  it("founding status is kept on a plan switch and lost on cancel", () => {
    const switched = subscriptionState(sub(one("p_biz_f")), prices)!;
    expect(foundingAfter(switched, true)).toBe(true);
    const canceled = subscriptionState(sub(one("p_biz_f"), "canceled"), prices)!;
    expect(canceled.plan).toBe("FREE");
    expect(foundingAfter(canceled, true)).toBe(false);
    // A founding price without a confirmed place (shouldn't happen) is not founding.
    expect(foundingAfter(switched, false)).toBe(false);
    // Regular price after resubscribing: not founding.
    expect(foundingAfter(subscriptionState(sub(one("p_pro")), prices)!, true)).toBe(false);
  });
  it("checkout metadata carries Business and the founding flag", () => {
    const base = { mode: "subscription", client_reference_id: "ws_1", subscription: "sub_1", customer: "cus_1", status: "complete", payment_status: "paid" };
    expect(checkoutLink({ ...base, metadata: { plan: "BUSINESS", founding: "1" } })).toMatchObject({ plan: "BUSINESS", founding: true });
    expect(checkoutLink({ ...base, metadata: { plan: "PRO" } })).toMatchObject({ plan: "PRO", founding: false });
  });
});
