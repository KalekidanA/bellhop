import type { RetrievalStore, RetrievedChunk } from "@/lib/knowledge/rank";

/** How many of the query's terms (from `toTsQuery`) appear in a chunk, heading counted twice. */
export function termScore(terms: string[], chunk: Pick<RetrievedChunk, "heading" | "content">) {
  const body = chunk.content.toLowerCase();
  const head = (chunk.heading ?? "").toLowerCase();
  return terms.reduce((s, t) => s + (body.includes(t) ? 1 : 0) + (head.includes(t) ? 2 : 0), 0);
}

/** Retrieval over chunks held in memory (the landing demo keeps no DB rows). */
export function memoryStore(chunks: RetrievedChunk[]): RetrievalStore {
  const byId = new Map(chunks.map((c) => [c.id, c]));
  return {
    totalTokens: async () => chunks.reduce((s, c) => s + c.tokenCount, 0),
    all: async () => chunks,
    async fullText(tsquery, limit) {
      const terms = tsquery.split(" | ").filter(Boolean);
      return chunks
        .map((c, i) => ({ id: c.id, i, s: termScore(terms, c) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s || a.i - b.i)
        .slice(0, limit)
        .map((x) => x.id);
    },
    hasEmbeddings: async () => false,
    nearest: async () => [],
    byIds: async (ids) => ids.map((id) => byId.get(id)).filter((c): c is RetrievedChunk => !!c),
  };
}
