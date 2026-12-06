import { describe, expect, it } from "vitest";
import { lastFullWeek, weekFromKey, weeklyEmail, type WeeklyInput } from "./weekly-email";

const week = weekFromKey("2026-11-30")!;
const base: WeeklyInput = {
  workspaceName: "Rosa's Bakery",
  week,
  stats: { conversations: 40, aiAnswered: 31, toTeam: 9 },
  top: [
    { text: "When do you open?", n: 9 },
    { text: "Do you deliver?", n: 5 },
    { text: "Gluten free?", n: 3 },
    { text: "Parking?", n: 2 },
    { text: "Gift cards?", n: 2 },
    { text: "Sixth <question>", n: 1 },
  ],
  unanswered: { text: "Do you cater weddings?", count: 3 },
  appUrl: "https://ostel.thalorlabs.app",
  brand: null,
};

describe("weekly summary window", () => {
  it("covers the last full Monday–Monday week (UTC)", () => {
    expect(lastFullWeek(new Date("2026-12-07T09:00:00Z"))).toMatchObject({ key: "2026-11-30" }); // a Monday
    expect(lastFullWeek(new Date("2026-12-06T23:59:00Z"))).toMatchObject({ key: "2026-11-23" }); // the Sunday before
    expect(week.to.toISOString()).toBe("2026-12-07T00:00:00.000Z");
    expect(weekFromKey("2026-12-01")).toBeNull(); // not a Monday
  });
});

describe("weekly summary email", () => {
  it("says what the AI answered, what went to the team, the top 5 questions and the top unanswered one", () => {
    const m = weeklyEmail(base);
    expect(m.subject).toBe("Your week: 31 chats answered by AI");
    expect(m.text).toContain("40 chats this week (Nov 30 – Dec 6). The AI answered 31 on its own and sent 9 to your team.");
    expect(m.text).toContain("1. When do you open? (9)");
    expect(m.text).toContain("5. Gift cards? (2)");
    expect(m.text).not.toContain("Sixth");
    expect(m.text).toContain("“Do you cater weddings?”");
    expect(m.text).toContain("asked 3 times");
    expect(m.text).toContain("Add the answer: https://ostel.thalorlabs.app/unanswered");
    expect(m.html).toContain('href="https://ostel.thalorlabs.app/unanswered"');
    expect(m.html).toContain("Settings");
    expect(m.text).toContain("https://ostel.thalorlabs.app/settings#weekly");
  });

  it("is mobile friendly and escapes visitor text", () => {
    const m = weeklyEmail({ ...base, top: [{ text: "<script>x</script>", n: 2 }] });
    expect(m.html).toContain("max-width:560px");
    expect(m.html).toContain("font-size:16px");
    expect(m.html).not.toContain("<script>");
    expect(m.html).toContain("&lt;script&gt;");
  });

  it("leaves out empty sections and uses singular words", () => {
    const m = weeklyEmail({ ...base, stats: { conversations: 1, aiAnswered: 1, toTeam: 0 }, top: [], unanswered: null });
    expect(m.subject).toBe("Your week: 1 chat answered by AI");
    expect(m.text).toContain("1 chat this week");
    expect(m.text).not.toContain("asked most");
    expect(m.text).not.toContain("couldn't answer");
  });

  it("white-label: the agency's brand and color, never the Ostel name", () => {
    const m = weeklyEmail({ ...base, brand: { name: "Bright Web Co", color: "#112233" } });
    expect(m.text).toContain("— Bright Web Co");
    expect(m.html).toContain("#112233");
    expect(`${m.subject}${m.text}${m.html}`.replace(/ostel\.thalorlabs\.app/g, "")).not.toMatch(/ostel/i);
  });
});
