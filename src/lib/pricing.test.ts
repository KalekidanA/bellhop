import { describe, expect, it } from "vitest";
import { AI_TOPUP_LABEL, aiAlertEmail, creditsLabel, creditsNote, creditsUsed, PLAN_CARDS, PLAN_TERMS, resetDate } from "./pricing";

describe("plain-language plan cards", () => {
  it("every plan (Free included) has a 'Best for' line and 4–6 bullets", () => {
    for (const plan of ["FREE", "PRO", "BUSINESS", "AGENCY"] as const) {
      expect(PLAN_CARDS[plan].bestFor.length).toBeGreaterThan(10);
      expect(PLAN_CARDS[plan].bullets.length).toBeGreaterThanOrEqual(4);
      expect(PLAN_CARDS[plan].bullets.length).toBeLessThanOrEqual(6);
    }
    expect(PLAN_CARDS.FREE.bestFor).toBe("Trying Ostel on one website, no card needed.");
  });
  it("shows the included AI as AI credits", () => {
    expect(PLAN_CARDS.BUSINESS.bullets.join(" ")).toContain("2,000 AI credits/month");
    expect(PLAN_CARDS.AGENCY.bullets.join(" ")).toContain("5,500 AI credits/month");
  });
  it("explains every term in one sentence", () => {
    const terms = PLAN_TERMS.map((t) => t.term.toLowerCase());
    for (const t of ["ai credits", "team seats", "knowledge pages", "ai key", "badge", "white-label", "sending domain", "custom domain", "escalation texts", "client workspaces"])
      expect(terms).toContain(t);
  });
  it("credits copy and reset date", () => {
    expect(creditsNote(2_000)).toBe("2,000 AI credits/month — about 2,000 chats. Longer chats use a little more.");
    expect(creditsLabel(5_000)).toBe("5,000 AI credits/month");
    expect(creditsUsed(1_240, 2_000)).toBe("1,240 of 2,000 AI credits used");
    expect(AI_TOPUP_LABEL).toBe("+3,000 AI credits for $25");
    expect(PLAN_TERMS.find((t) => t.term === "AI credits")!.meaning).toBe(
      "1 credit ≈ 1 typical chat. Very long or complex chats use 2–3. ≈ 20 million tokens of AI processing a month on Business.",
    );
    expect(resetDate(new Date("2026-12-14T00:00:00Z"))).toBe("December 14");
  });
  it("never shows dollars or tokens for the allowance (except the one tokens note)", () => {
    const noMoney = (s: string) => {
      expect(s).not.toMatch(/\$/);
      expect(s).not.toMatch(/token/i);
    };
    noMoney(creditsNote(2_000));
    noMoney(creditsUsed(10, 5_000));
    for (const plan of ["BUSINESS", "AGENCY"] as const) for (const b of PLAN_CARDS[plan].bullets.filter((b) => /AI/.test(b))) noMoney(b);
    for (const t of PLAN_TERMS.filter((t) => t.term !== "AI credits")) expect(t.meaning).not.toMatch(/token/i);
    expect(PLAN_TERMS.find((t) => t.term === "AI credits")!.meaning).not.toMatch(/\$/);
    for (const isBusiness of [true, false]) {
      const e80 = aiAlertEmail({ level: 80, isBusiness, credits: 2_000, reset: "January 5" });
      noMoney(e80.subject);
      noMoney(e80.body);
      const e100 = aiAlertEmail({ level: 100, isBusiness, credits: 2_000, reset: "January 5" });
      noMoney(e100.subject);
      noMoney(e100.body);
      // The only price is the top-up's own.
      expect(e100.options!.map((o) => o.text).join(" ")).toContain(AI_TOPUP_LABEL);
    }
  });
});
