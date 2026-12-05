import { describe, expect, it } from "vitest";
import { ConfidenceFilter, parseConfidence, stripConfidence } from "./confidence";

function run(parts: string[]) {
  const f = new ConfidenceFilter();
  const visible = parts.map((p) => f.push(p)).join("") + f.flush();
  return { visible, text: f.text, confidence: f.confidence };
}

describe("confidence tag", () => {
  it("parses and clamps", () => {
    expect(parseConfidence("Hi [1]\n<confidence>0.83</confidence>")).toBe(0.83);
    expect(parseConfidence("<CONFIDENCE> .4 </CONFIDENCE>")).toBe(0.4);
    expect(parseConfidence("<confidence>7</confidence>")).toBe(1);
    expect(parseConfidence("<confidence>0.9")).toBe(0.9);
    expect(parseConfidence("no tag")).toBeNull();
    expect(stripConfidence("Answer.\n<confidence>0.2</confidence>")).toBe("Answer.");
  });

  it("never streams the tag, even split across chunks", () => {
    const r = run(["We ship to the US [1].", "\n<conf", "idence>0.", "9</confi", "dence>"]);
    expect(r.visible).toBe("We ship to the US [1].\n");
    expect(r.visible).not.toContain("<");
    expect(r.text).toBe("We ship to the US [1].");
    expect(r.confidence).toBe(0.9);
  });

  it("splits one character at a time", () => {
    const r = run([..."Yes.<confidence>0.7</confidence>"]);
    expect(r.visible).toBe("Yes.");
    expect(r.confidence).toBe(0.7);
  });

  it("releases held text that wasn't a tag", () => {
    const r = run(["a <con", "tact> b <", "c"]);
    expect(r.visible).toBe("a <contact> b <c");
    expect(r.confidence).toBeNull();
  });

  it("hides anything after the tag", () => {
    expect(run(["Hi<confidence>0.6</confidence> trailing"]).visible).toBe("Hi");
  });
});
