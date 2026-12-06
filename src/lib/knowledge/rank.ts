export const WHOLE_KB_TOKEN_LIMIT = 30_000;
export const TOP_K = 6;
const RRF_K = 60;

export type RetrievedChunk = {
  id: string;
  sourceId: string;
  url: string | null;
  heading: string | null;
  content: string;
  tokenCount: number;
};

/** Reciprocal Rank Fusion: score(d) = Σ 1 / (k + rank). Ties keep first-seen order. */
export function rrfMerge(lists: string[][], limit = TOP_K, k = RRF_K): string[] {
  const scores = new Map<string, number>();
  for (const list of lists) list.forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + i + 1)));
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => id);
}

/** OR-of-terms tsquery input, so a question still matches chunks that contain only some of its words. */
export function toTsQuery(query: string): string | null {
  const words = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].filter((w) => w.length > 1).slice(0, 32);
  return words.length ? words.join(" | ") : null;
}

export type RetrievalStore = {
  totalTokens(): Promise<number>;
  all(): Promise<RetrievedChunk[]>;
  fullText(tsquery: string, limit: number): Promise<string[]>;
  hasEmbeddings(): Promise<boolean>;
  nearest(embedding: number[], limit: number): Promise<string[]>;
  byIds(ids: string[]): Promise<RetrievedChunk[]>;
};

export type Retrieval = { mode: "whole" | "search"; chunks: RetrievedChunk[] };

/**
 * Small KBs (≤ 30k tokens) go into context whole. Otherwise hybrid: full-text plus vector cosine
 * (when embeddings exist and the query can be embedded), fused with RRF, top 6.
 */
export async function retrieveWith(
  store: RetrievalStore,
  query: string,
  embedQuery?: (q: string) => Promise<number[] | null>,
  opts: { searchOnly?: boolean } = {},
): Promise<Retrieval> {
  if (!opts.searchOnly && (await store.totalTokens()) <= WHOLE_KB_TOKEN_LIMIT) return { mode: "whole", chunks: await store.all() };

  const candidates = TOP_K * 4;
  const tsq = toTsQuery(query);
  const [fts, vec] = await Promise.all([
    tsq ? store.fullText(tsq, candidates) : Promise.resolve([]),
    (async () => {
      if (!embedQuery || !(await store.hasEmbeddings())) return [];
      const e = await embedQuery(query).catch(() => null);
      return e ? store.nearest(e, candidates) : [];
    })(),
  ]);
  const ids = rrfMerge([fts, vec].filter((l) => l.length));
  const byId = new Map((await store.byIds(ids)).map((c) => [c.id, c]));
  return { mode: "search", chunks: ids.map((id) => byId.get(id)).filter((c): c is RetrievedChunk => !!c) };
}
