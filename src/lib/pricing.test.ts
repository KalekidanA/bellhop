import { describe, expect, it } from "vitest";
import { allowanceNote, PLAN_CARDS, PLAN_TERMS, resetDate } from "./pricing";

describe("plain-language plan cards", () => {
  it("every plan (Free included) has a 'Best for' line and 4–6 bullets", () => {
    for (const plan of ["FREE", "PRO", "BUSINESS", "AGENCY"] as const) {
      expect(PLAN_CARDS[plan].bestFor.length).toBeGreaterThan(10);
      expect(PLAN_CARDS[plan].bullets.length).toBeGreaterThanOrEqual(4);
      expect(PLAN_CARDS[plan].bullets.length).toBeLessThanOrEqual(6);
    }
    expect(PLAN_CARDS.FREE.bestFor).toBe("Trying Ostel on one website, no card needed.");
  });
  it("shows the new allowances as typical chats", () => {
    expect(PLAN_CARDS.BUSINESS.bullets.join(" ")).toContain("about 2,000 typical chats a month");
    expect(PLAN_CARDS.AGENCY.bullets.join(" ")).toContain("about 5,000 typical chats a month");
  });
  it("explains every term in one sentence", () => {
    const terms = PLAN_TERMS.map((t) => t.term.toLowerCase());
    for (const t of ["team seats", "knowledge pages", "ai key", "badge", "white-label", "sending domain", "custom domain", "escalation texts", "client workspaces"])
      expect(terms).toContain(t);
  });
  it("allowance copy and reset date", () => {
    expect(allowanceNote(2_000)).toBe(
      "About 2,000 typical chats a month. Very long chats or automated/bulk use count more, so heavy use can reach the allowance sooner.",
    );
    expect(resetDate(new Date("2026-12-14T00:00:00Z"))).toBe("December 14");
  });
});
