import { describe, expect, it } from "vitest";
import { BUSINESS_CATEGORIES } from "./profile";
import { applyStarter, DEFAULT_GREETING, getStarter, parseQuickQuestions, STARTERS, starterForCategory } from "./starters";

describe("industry starters", () => {
  it("has the ~10 industries plus a general one, each with 3–4 short quick questions", () => {
    expect(STARTERS.map((s) => s.id)).toEqual([
      "restaurant", "salon", "home_services", "online_store", "clinic", "law_accounting", "real_estate", "fitness", "education", "software", "other",
    ]);
    for (const s of STARTERS) {
      expect(s.quickQuestions.length).toBeGreaterThanOrEqual(3);
      expect(s.quickQuestions.length).toBeLessThanOrEqual(4);
      expect(parseQuickQuestions(s.quickQuestions)).toEqual(s.quickQuestions);
      expect(s.greeting.length).toBeLessThan(120);
      expect(s.systemPrompt.length).toBeLessThan(2000);
    }
  });

  it("maps every /welcome business category to a starter", () => {
    expect(starterForCategory("restaurant").id).toBe("restaurant");
    expect(starterForCategory("beauty").id).toBe("salon");
    expect(starterForCategory("health").id).toBe("clinic");
    expect(starterForCategory("fitness").id).toBe("fitness");
    expect(starterForCategory("agency").id).toBe("other");
    expect(starterForCategory(undefined).id).toBe("other");
    for (const c of BUSINESS_CATEGORIES) expect(starterForCategory(c.value)).toBeTruthy();
  });

  it("'suggest' (from /welcome) fills only what the owner hasn't written", () => {
    const salon = getStarter("salon")!;
    const fresh = applyStarter({ greeting: DEFAULT_GREETING, systemPrompt: null, quickQuestions: [] }, salon, "suggest");
    expect(fresh).toEqual({ greeting: salon.greeting, systemPrompt: salon.systemPrompt, quickQuestions: salon.quickQuestions, starter: "salon" });
    const own = applyStarter({ greeting: "Welcome to Mia's!", systemPrompt: "Use emoji.", quickQuestions: ["Parking?"] }, salon, "suggest");
    expect(own).toEqual({ greeting: "Welcome to Mia's!", systemPrompt: "Use emoji.", quickQuestions: ["Parking?"], starter: "salon" });
  });

  it("'replace' (picked on the Widget page) sets all three", () => {
    const gym = getStarter("fitness")!;
    expect(applyStarter({ greeting: "Hey", systemPrompt: "x", quickQuestions: ["a"] }, gym, "replace")).toEqual({
      greeting: gym.greeting,
      systemPrompt: gym.systemPrompt,
      quickQuestions: gym.quickQuestions,
      starter: "fitness",
    });
  });

  it("parses quick questions: one per line, trimmed, deduped, at most 4 of 80 characters", () => {
    expect(parseQuickQuestions("  Hours? \n\nHours?\nParking?\nPrices?\nMenu?\nExtra?")).toEqual(["Hours?", "Parking?", "Prices?", "Menu?"]);
    expect(parseQuickQuestions("x".repeat(200))[0]).toHaveLength(80);
    expect(parseQuickQuestions("")).toEqual([]);
  });
});
