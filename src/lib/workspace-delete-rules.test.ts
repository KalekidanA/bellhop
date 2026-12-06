import { describe, expect, it } from "vitest";
import { confirmsName, deleteBlocker } from "./workspace-delete-rules";

const ws = (o: Partial<Parameters<typeof deleteBlocker>[0]> = {}) => ({ stripeSubscriptionId: null, subscriptionStatus: null, clientCount: 0, ...o });

describe("deleteBlocker", () => {
  it("allows a free workspace or one whose plan has ended", () => {
    expect(deleteBlocker(ws())).toBeNull();
    expect(deleteBlocker(ws({ stripeSubscriptionId: "sub_1", subscriptionStatus: "canceled" }))).toBeNull();
    expect(deleteBlocker(ws({ stripeSubscriptionId: "sub_1", subscriptionStatus: "incomplete_expired" }))).toBeNull();
  });
  it("blocks while a subscription can still bill", () => {
    for (const s of ["active", "trialing", "past_due", "unpaid", "incomplete", null])
      expect(deleteBlocker(ws({ stripeSubscriptionId: "sub_1", subscriptionStatus: s }))).toMatch(/Cancel your plan/);
  });
  it("blocks an agency that still has clients", () => {
    expect(deleteBlocker(ws({ clientCount: 2 }))).toMatch(/2 client workspaces/);
  });
});

describe("confirmsName", () => {
  it("matches trimmed, case-insensitive", () => {
    expect(confirmsName("  acme CO ", "Acme Co")).toBe(true);
    expect(confirmsName("acme", "Acme Co")).toBe(false);
    expect(confirmsName(null, "Acme Co")).toBe(false);
  });
});
