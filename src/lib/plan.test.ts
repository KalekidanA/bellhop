import { describe, expect, it } from "vitest";
import { canAddClient, canAddHostname, canAddWidget, clientActive, clientLimit, getPlanLimits, remainingPages, widgetActive } from "./plan";

describe("getPlanLimits", () => {
  it("Free: 1 widget, 20 knowledge pages, badge forced", () => {
    expect(getPlanLimits({ plan: "FREE" })).toMatchObject({ widgets: 1, knowledgePages: 20, removeBadge: false, slackAlerts: false, clientWorkspaces: 0 });
  });
  it("Pro: unlimited", () => {
    const pro = getPlanLimits({ plan: "PRO" });
    expect(pro.knowledgePages).toBe(Infinity);
    expect(pro.removeBadge).toBe(true);
  });
  it("remainingPages never goes negative", () => {
    const free = getPlanLimits({ plan: "FREE" });
    expect(remainingPages(free, 12)).toBe(8);
    expect(remainingPages(free, 25)).toBe(0);
    expect(remainingPages(getPlanLimits({ plan: "PRO" }), 10_000)).toBe(Infinity);
  });
});

describe("widget gating", () => {
  const free = getPlanLimits({ plan: "FREE" });
  const pro = getPlanLimits({ plan: "PRO" });
  it("Free can add only the first widget; Pro any number", () => {
    expect(canAddWidget(free, 0)).toBe(true);
    expect(canAddWidget(free, 1)).toBe(false);
    expect(canAddWidget(pro, 500)).toBe(true);
  });
  it("after a downgrade only the oldest widget keeps serving", () => {
    expect(widgetActive(free, 0)).toBe(true);
    expect(widgetActive(free, 1)).toBe(false);
    expect(widgetActive(pro, 99)).toBe(true);
  });
  it("unknown plans fall back to Free", () => {
    expect(getPlanLimits({ plan: "ENTERPRISE" as never })).toEqual(free);
  });
});

describe("Agency gating", () => {
  const free = getPlanLimits({ plan: "FREE" });
  const pro = getPlanLimits({ plan: "PRO" });
  const agency = getPlanLimits({ plan: "AGENCY" });
  it("Agency includes everything in Pro", () => {
    for (const k of ["widgets", "knowledgePages", "removeBadge", "slackAlerts"] as const) expect(agency[k]).toBe(pro[k]);
  });
  it("15 client workspaces included, paid extras add on top", () => {
    expect(clientLimit(agency, 0)).toBe(15);
    expect(canAddClient(agency, 0, 14)).toBe(true);
    expect(canAddClient(agency, 0, 15)).toBe(false);
    expect(canAddClient(agency, 2, 16)).toBe(true);
    expect(canAddClient(agency, 2, 17)).toBe(false);
    expect(clientLimit(agency, -4)).toBe(15);
  });
  it("Pro and Free have no clients, even with leftover extra seats", () => {
    expect(clientLimit(pro, 5)).toBe(0);
    expect(canAddClient(free, 3, 0)).toBe(false);
  });
  it("after a downgrade, clients beyond the plan pause (oldest first keep running)", () => {
    expect(clientActive(agency, 0, 14)).toBe(true);
    expect(clientActive(agency, 0, 15)).toBe(false);
    expect(clientActive(agency, 1, 15)).toBe(true);
    expect(clientActive(pro, 3, 0)).toBe(false);
  });
  it("white-label only on Agency", () => {
    expect(agency.whiteLabel).toBe(true);
    expect(pro.whiteLabel).toBe(false);
    expect(free.whiteLabel).toBe(false);
  });
  it("max 5 custom hostnames, Agency only", () => {
    expect(canAddHostname(agency, 4)).toBe(true);
    expect(canAddHostname(agency, 5)).toBe(false);
    expect(canAddHostname(pro, 0)).toBe(false);
  });
  it("included AI and SMS caps", () => {
    expect(agency).toMatchObject({ includedAiConversations: 5_000, includedAiCostMicros: 15_000_000, smsPerMonth: 300 });
    expect(pro.includedAiConversations).toBe(0);
  });
});
