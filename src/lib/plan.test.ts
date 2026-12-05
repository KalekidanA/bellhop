import { describe, expect, it } from "vitest";
import { canAddWidget, getPlanLimits, remainingPages, widgetActive } from "./plan";

describe("getPlanLimits", () => {
  it("Free: 1 widget, 20 knowledge pages, badge forced", () => {
    expect(getPlanLimits({ plan: "FREE" })).toEqual({ widgets: 1, knowledgePages: 20, removeBadge: false, slackAlerts: false });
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
