import { describe, expect, it, vi } from "vitest";
import { retrieveWith, rrfMerge, toTsQuery, type RetrievalStore, type RetrievedChunk } from "./rank";

const chunk = (id: string, tokenCount = 100): RetrievedChunk => ({ id, sourceId: "s", url: null, heading: null, content: id, tokenCount });

function store(over: Partial<RetrievalStore> = {}): RetrievalStore {
  return {
    totalTokens: async () => 50_000,
    all: async () => [chunk("a"), chunk("b")],
    fullText: async () => ["f1", "both", "f2"],
    hasEmbeddings: async () => true,
    nearest: async () => ["v1", "both", "v2"],
    byIds: async (ids) => ids.map((id) => chunk(id)),
    ...over,
  };
}

describe("rrfMerge", () => {
  it("ranks items found by both lists first", () => {
    expect(rrfMerge([["a", "b", "c"], ["c", "d"]])[0]).toBe("c");
  });
  it("uses 1/(k+rank) and keeps first-seen order on ties", () => {
    expect(rrfMerge([["a", "b"], ["b", "a"]])).toEqual(["a", "b"]);
    expect(rrfMerge([["x"], ["y"]])).toEqual(["x", "y"]);
  });
  it("caps at 6 by default", () => {
    const ids = Array.from({ length: 20 }, (_, i) => `c${i}`);
    expect(rrfMerge([ids])).toEqual(ids.slice(0, 6));
  });
  it("handles a single or empty list", () => {
    expect(rrfMerge([])).toEqual([]);
    expect(rrfMerge([["only"]])).toEqual(["only"]);
  });
});

describe("toTsQuery", () => {
  it("ORs lowercased unique words and drops punctuation", () => {
    expect(toTsQuery("What are your HOURS? hours!")).toBe("what | are | your | hours");
    expect(toTsQuery("can't & | !")).toBe("can");
    expect(toTsQuery("?!")).toBeNull();
  });
});

describe("retrieveWith", () => {
  it("returns the whole KB when it is ≤ 30k tokens, without searching", async () => {
    const s = store({ totalTokens: async () => 30_000, fullText: vi.fn(), nearest: vi.fn() });
    const embed = vi.fn();
    const r = await retrieveWith(s, "hours", embed);
    expect(r.mode).toBe("whole");
    expect(r.chunks.map((c) => c.id)).toEqual(["a", "b"]);
    expect(s.fullText).not.toHaveBeenCalled();
    expect(embed).not.toHaveBeenCalled();
  });

  it("over 30k tokens: fuses full-text and vector results with RRF", async () => {
    const r = await retrieveWith(store(), "hours", async () => [0.1, 0.2]);
    expect(r.mode).toBe("search");
    expect(r.chunks[0]!.id).toBe("both");
    expect(r.chunks).toHaveLength(5);
  });

  it("falls back to full-text only without embeddings, a key, or when embedding fails", async () => {
    const ftsOnly = ["f1", "both", "f2"];
    expect((await retrieveWith(store({ hasEmbeddings: async () => false }), "hours", async () => [1])).chunks.map((c) => c.id)).toEqual(ftsOnly);
    expect((await retrieveWith(store(), "hours")).chunks.map((c) => c.id)).toEqual(ftsOnly);
    const failing = async () => {
      throw new Error("AI down");
    };
    expect((await retrieveWith(store(), "hours", failing)).chunks.map((c) => c.id)).toEqual(ftsOnly);
  });

  it("drops ids that no longer exist", async () => {
    const r = await retrieveWith(store({ byIds: async () => [chunk("both")] }), "hours", async () => [1]);
    expect(r.chunks.map((c) => c.id)).toEqual(["both"]);
  });
});
