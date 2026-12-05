import { describe, expect, it } from "vitest";
import { groupQuestions, normalizeQuestion, questionTerms } from "./unanswered-group";

const at = (min: number) => new Date(Date.UTC(2026, 11, 1, 12, min));

describe("normalizeQuestion", () => {
  it("lowercases, drops punctuation and extra spaces", () => {
    expect(normalizeQuestion("  Do you DELIVER on Sundays?!  ")).toBe("do you deliver on sundays");
  });
});

describe("questionTerms", () => {
  it("drops filler words and folds simple plurals", () => {
    expect(questionTerms("Do you deliver on Sundays?")).toEqual(["deliver", "sunday"]);
  });
});

describe("groupQuestions", () => {
  it("groups the same question asked with different punctuation and case", () => {
    const groups = groupQuestions([
      { id: "a", question: "Do you deliver on Sundays?", at: at(1) },
      { id: "b", question: "do you deliver on sundays", at: at(2) },
      { id: "c", question: "What is your refund policy?", at: at(3) },
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({ count: 2, ids: ["a", "b"] });
    expect(groups[1]).toMatchObject({ count: 1, ids: ["c"] });
  });

  it("groups similar wording by shared search terms (FTS lexemes when given)", () => {
    const groups = groupQuestions([
      { id: "a", question: "Do you deliver on Sunday?", at: at(1), lexemes: ["deliv", "sunday"] },
      { id: "b", question: "Can you deliver Sundays?", at: at(2), lexemes: ["deliv", "sunday"] },
      { id: "c", question: "Is delivery available on a Sunday?", at: at(3), lexemes: ["deliveri", "avail", "sunday"] },
      { id: "d", question: "Do you have parking?", at: at(4), lexemes: ["park"] },
    ]);
    expect(groups[0]!.ids.sort()).toEqual(["a", "b"]);
    expect(groups.map((g) => g.count)).toEqual([2, 1, 1]);
  });

  it("counts, sorts by count then most recent, and shows the newest wording", () => {
    const groups = groupQuestions([
      { id: "1", question: "Parking?", at: at(1) },
      { id: "2", question: "Opening hours?", at: at(2) },
      { id: "3", question: "opening hours", at: at(5) },
      { id: "4", question: "Gift cards?", at: at(9) },
    ]);
    expect(groups.map((g) => [g.text, g.count])).toEqual([
      ["opening hours", 2],
      ["Gift cards?", 1],
      ["Parking?", 1],
    ]);
    expect(groups[0]!.lastAt).toEqual(at(5));
  });

  it("never merges unrelated questions that share one common word", () => {
    const groups = groupQuestions([
      { id: "a", question: "What are your prices for haircuts?", at: at(1) },
      { id: "b", question: "What are your prices for coloring and highlights?", at: at(2) },
    ]);
    expect(groups).toHaveLength(2);
  });

  it("ignores empty questions", () => {
    expect(groupQuestions([{ id: "a", question: "  ?! ", at: at(1) }])).toEqual([]);
  });
});
