import { describe, expect, it } from "vitest";
import { shortcutFor, stepIndex } from "./inbox-shortcuts";

const press = (key: string, o: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; inField: boolean }> = {}) =>
  shortcutFor({ key, metaKey: false, ctrlKey: false, altKey: false, inField: false, ...o });

describe("inbox shortcuts", () => {
  it("maps j/k/r/e/a/h/?", () => {
    expect(["j", "k", "r", "e", "a", "h", "?"].map((k) => press(k))).toEqual(["next", "prev", "reply", "resolve", "assign_me", "hand_back", "help"]);
    expect(press("x")).toBeNull();
    expect(press("J")).toBeNull();
  });

  it("ignores typing in fields and modifier combos", () => {
    expect(press("e", { inField: true })).toBeNull();
    expect(press("r", { metaKey: true })).toBeNull();
    expect(press("k", { ctrlKey: true })).toBeNull();
  });

  it("steps through the list without wrapping", () => {
    expect(stepIndex(-1, 3, 1)).toBe(0);
    expect(stepIndex(-1, 3, -1)).toBe(2);
    expect(stepIndex(2, 3, 1)).toBe(2);
    expect(stepIndex(0, 3, -1)).toBe(0);
    expect(stepIndex(1, 3, 1)).toBe(2);
    expect(stepIndex(0, 0, 1)).toBe(-1);
  });
});
