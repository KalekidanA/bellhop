import { describe, expect, it } from "vitest";
import { chunkText, estimateTokens, splitSections } from "./chunk";

const sentence = (i: number) => `Sentence number ${i} talks about espresso grind size and water temperature.`;
const longPara = (n: number, from = 0) => Array.from({ length: n }, (_, i) => sentence(from + i)).join(" ");

describe("splitSections", () => {
  it("tracks the heading path and pops on same/higher level", () => {
    const s = splitSections("intro\n# Guide\nA\n## Setup\nB\n### Install\nC\n## Usage\nD\n# FAQ\nE");
    expect(s.map((x) => [x.path.join(" > "), x.body])).toEqual([
      ["", "intro"],
      ["Guide", "A"],
      ["Guide > Setup", "B"],
      ["Guide > Setup > Install", "C"],
      ["Guide > Usage", "D"],
      ["FAQ", "E"],
    ]);
  });

  it("ignores # lines inside code fences", () => {
    const s = splitSections("# Code\n```\n# not a heading\n```\nafter");
    expect(s).toHaveLength(1);
    expect(s[0]!.body).toContain("# not a heading");
  });
});

describe("chunkText", () => {
  it("keeps short text as one chunk with its heading", () => {
    const c = chunkText("# Hours\nWe open at 7am.");
    expect(c).toEqual([{ heading: "Hours", content: "We open at 7am.", tokenCount: 4, position: 0 }]);
  });

  it("keeps every chunk at or under the token budget", () => {
    const c = chunkText(`# Big\n${longPara(200)}`);
    expect(c.length).toBeGreaterThan(5);
    for (const ch of c) expect(ch.tokenCount).toBeLessThanOrEqual(500);
    // Chunks should be reasonably full, not tiny.
    for (const ch of c.slice(0, -1)) expect(ch.tokenCount).toBeGreaterThan(400);
  });

  it("repeats ~60 tokens of overlap at the start of the next chunk", () => {
    const c = chunkText(longPara(200));
    for (let i = 1; i < c.length; i++) {
      const prev = c[i - 1]!.content;
      // The repeated part is the tail of the previous chunk, within the overlap budget.
      const parts = c[i]!.content.split("\n\n");
      let shared = "";
      for (let n = parts.length; n > 0 && !shared; n--) {
        const head = parts.slice(0, n).join("\n\n");
        if (prev.endsWith(head)) shared = head;
      }
      expect(estimateTokens(shared)).toBeGreaterThan(30);
      expect(estimateTokens(shared)).toBeLessThanOrEqual(60);
    }
  });

  it("loses no text: every sentence appears in some chunk", () => {
    const c = chunkText(longPara(120)).map((x) => x.content).join("\n");
    for (let i = 0; i < 120; i++) expect(c).toContain(sentence(i));
  });

  it("never mixes sections in one chunk and numbers positions in order", () => {
    const c = chunkText(`# A\n${longPara(60)}\n# B\nShort section.`);
    const b = c.filter((x) => x.heading === "B");
    expect(b).toEqual([expect.objectContaining({ content: "Short section." })]);
    expect(c.map((x) => x.position)).toEqual(c.map((_, i) => i));
  });

  it("splits a single huge word-run without spaces", () => {
    const c = chunkText("x".repeat(10_000));
    expect(c.length).toBeGreaterThan(1);
    for (const ch of c) expect(ch.tokenCount).toBeLessThanOrEqual(500);
  });

  it("honours custom sizes", () => {
    const c = chunkText(longPara(40), { maxTokens: 100, overlapTokens: 20 });
    for (const ch of c) expect(ch.tokenCount).toBeLessThanOrEqual(100);
  });
});
