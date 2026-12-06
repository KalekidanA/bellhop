import { describe, expect, it } from "vitest";
import { pct, previousMonth, topQuestions } from "./report-math";

describe("monthly report", () => {
  it("covers the previous calendar month", () => {
    expect(previousMonth(new Date("2027-01-03T00:00:00Z"))).toMatchObject({ key: "2026-12", label: "December 2026" });
    expect(previousMonth(new Date("2026-12-31T23:00:00Z")).key).toBe("2026-11");
  });
  it("groups top questions loosely and percentages safely", () => {
    const top = topQuestions(["What are your hours?", "what are your hours", "Do you ship?", "", "What are your hours?!"]);
    expect(top[0]).toEqual({ text: "What are your hours?", n: 3 });
    expect(top).toHaveLength(2);
    expect(pct(1, 3)).toBe(33);
    expect(pct(1, 0)).toBe(0);
  });
});
