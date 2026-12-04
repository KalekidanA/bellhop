import { describe, expect, it } from "vitest";
import { aiMayAnswer, escalationForAnswer, isDontKnow, isHumanRequest } from "./rules";

describe("escalation rules", () => {
  it("escalates below 0.5 confidence", () => {
    expect(escalationForAnswer({ text: "Sure [1].", confidence: 0.49 })).toBe("low_confidence");
    expect(escalationForAnswer({ text: "Sure [1].", confidence: 0.5 })).toBeNull();
    expect(escalationForAnswer({ text: "Sure [1].", confidence: null })).toBeNull();
  });

  it('escalates on "I don\'t know" even with high confidence', () => {
    expect(escalationForAnswer({ text: "I don't know that, sorry.", confidence: 0.9 })).toBe("low_confidence");
    for (const t of ["I’m not sure about that.", "I couldn't find that in our docs.", "That isn't covered in our help pages."]) {
      expect(isDontKnow(t.replace("’", "'"))).toBe(true);
    }
    expect(isDontKnow("You know, we ship daily [1].")).toBe(false);
  });

  it("escalates refusals", () => {
    expect(escalationForAnswer({ text: "", confidence: null, refused: true })).toBe("refused");
  });

  it("detects a visitor asking for a human", () => {
    for (const t of ["Can I talk to a human?", "speak with a real person please", "connect me to someone", "agent", "Human please", "Transfer me to a representative"]) {
      expect(isHumanRequest(t), t).toBe(true);
    }
    for (const t of ["How do humans brew coffee?", "Is your agent program open?", "Do you ship to Canada?", "I want to talk about pricing"]) {
      expect(isHumanRequest(t), t).toBe(false);
    }
  });

  it("stops the AI once a human is involved", () => {
    expect(aiMayAnswer("AI_HANDLING")).toBe(true);
    expect(aiMayAnswer("RESOLVED")).toBe(true);
    expect(aiMayAnswer("NEEDS_HUMAN")).toBe(false);
    expect(aiMayAnswer("HUMAN_HANDLING")).toBe(false);
  });
});
