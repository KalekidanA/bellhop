import { describe, expect, it } from "vitest";
import { BUSINESS_CATEGORIES, parseProfile, starterGreeting, suggestPlanForProfile } from "./profile";

describe("signup profile", () => {
  it("saves only known answers; everything is optional", () => {
    expect(parseProfile({})).toEqual({});
    const p = parseProfile({ website: "example.com/", category: "restaurant", teamSize: "2-5", visitors: "1k-10k", usesAi: "no", extra: "x" });
    expect(p).toEqual({ website: "https://example.com/", category: "restaurant", teamSize: "2-5", visitors: "1k-10k", usesAi: "no" });
    expect(parseProfile({ category: "nonsense", teamSize: "100", website: "not a site" })).toEqual({});
  });
  it("keeps the plan the visitor picked on the pricing page", () => {
    expect(parseProfile({ plan: "business" })).toEqual({ pickedPlan: "BUSINESS" });
  });
  it("has about 10 categories plus Other", () => {
    expect(BUSINESS_CATEGORIES.length).toBeGreaterThanOrEqual(10);
    expect(BUSINESS_CATEGORIES.at(-1)!.value).toBe("other");
  });
});

describe("plan suggestion", () => {
  it("manages clients → Agency", () => {
    expect(suggestPlanForProfile({ category: "agency" })?.plan).toBe("AGENCY");
  });
  it("50k+ visitors → Business", () => {
    expect(suggestPlanForProfile({ visitors: "50k+", usesAi: "yes" })?.plan).toBe("BUSINESS");
  });
  it("no AI account (or not sure) → Business", () => {
    expect(suggestPlanForProfile({ usesAi: "no" })?.plan).toBe("BUSINESS");
    expect(suggestPlanForProfile({ usesAi: "not_sure" })?.plan).toBe("BUSINESS");
  });
  it("otherwise no suggestion (Free is fine)", () => {
    expect(suggestPlanForProfile({ usesAi: "yes", visitors: "1k-10k" })).toBeNull();
    expect(suggestPlanForProfile({})).toBeNull();
  });
  it("no suggestion for a plan they already have or above", () => {
    expect(suggestPlanForProfile({ usesAi: "no" }, "BUSINESS")).toBeNull();
    expect(suggestPlanForProfile({ usesAi: "no" }, "AGENCY")).toBeNull();
    expect(suggestPlanForProfile({ category: "agency" }, "BUSINESS")?.plan).toBe("AGENCY");
  });
});

describe("starter greeting", () => {
  it("fits the business category, with a friendly default", () => {
    expect(starterGreeting("restaurant")).toMatch(/table|menu|hours/i);
    expect(starterGreeting(undefined)).toBe("Hi! How can we help today?");
    for (const c of BUSINESS_CATEGORIES) expect(starterGreeting(c.value).length).toBeLessThan(120);
  });
});
