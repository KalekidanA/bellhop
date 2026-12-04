import { describe, expect, it } from "vitest";
import { getPlanLimits, remainingPages } from "./plan";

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
