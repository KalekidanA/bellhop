import { describe, expect, it } from "vitest";
import { afterSignupPath, parseFitAnswers, parsePlanParam, recommendPlan, signupPlanNote } from "./plan-fit";

describe("plan helper (3 questions → one plan)", () => {
  it("manages client websites → Agency, whatever else", () => {
    expect(recommendPlan({ clients: "yes", aiIncluded: "no", branding: "no" }).plan).toBe("AGENCY");
    expect(recommendPlan({ clients: "yes", aiIncluded: "yes", branding: "yes" }).plan).toBe("AGENCY");
  });
  it("wants AI included without setup → Business", () => {
    expect(recommendPlan({ clients: "no", aiIncluded: "yes", branding: "no" }).plan).toBe("BUSINESS");
  });
  it("wants own branding and emails → Business", () => {
    expect(recommendPlan({ clients: "no", aiIncluded: "no", branding: "yes" }).plan).toBe("BUSINESS");
  });
  it("none of those → Free (start free, Pro later)", () => {
    expect(recommendPlan({ clients: "no", aiIncluded: "no", branding: "no" }).plan).toBe("FREE");
    expect(recommendPlan({}).plan).toBe("FREE");
  });
  it("always gives a one-sentence why", () => {
    for (const a of [{ clients: "yes" }, { aiIncluded: "yes" }, { branding: "yes" }, {}] as const) {
      const why = recommendPlan(a).why;
      expect(why.length).toBeGreaterThan(10);
      expect(why.trim().split(/[.!?](\s|$)/).filter((s) => s.trim()).length).toBe(1);
    }
  });
  it("reads answers from the no-JS form's query string; nothing answered → null", () => {
    expect(parseFitAnswers({ clients: "yes", ai: "no", brand: "junk" })).toEqual({ clients: "yes", aiIncluded: "no", branding: undefined });
    expect(parseFitAnswers({})).toBeNull();
    expect(parseFitAnswers({ ref: "abc" })).toBeNull();
  });
});

describe("?plan= carried through signup", () => {
  it("accepts known plans in any case, rejects others", () => {
    expect(parsePlanParam("business")).toBe("BUSINESS");
    expect(parsePlanParam("AGENCY")).toBe("AGENCY");
    expect(parsePlanParam("pro")).toBe("PRO");
    expect(parsePlanParam("free")).toBe("FREE");
    expect(parsePlanParam("enterprise")).toBeNull();
    expect(parsePlanParam(undefined)).toBeNull();
    expect(parsePlanParam(["pro"])).toBeNull();
  });
  it("tells the person how the plan they picked works", () => {
    expect(signupPlanNote("BUSINESS")).toBe("You'll start free and can upgrade to Business in one click after setup.");
    expect(signupPlanNote("FREE")).toMatch(/free/i);
    expect(signupPlanNote(null)).toBeNull();
  });
  it("goes to the welcome screen with the plan after signup", () => {
    expect(afterSignupPath("BUSINESS")).toBe("/welcome?plan=BUSINESS");
    expect(afterSignupPath(null)).toBe("/welcome");
    expect(afterSignupPath("PRO", "https://bakery.example/")).toBe("/welcome?plan=PRO&site=https%3A%2F%2Fbakery.example%2F");
  });
});
