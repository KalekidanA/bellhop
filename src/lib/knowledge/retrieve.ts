import { db } from "@/lib/db";
import { loadProviderCredential } from "@/lib/ai/credentials";
import { embed, supportsEmbeddings } from "@/lib/ai/provider";
import { retrieveWith, type Retrieval, type RetrievalStore, type RetrievedChunk } from "./rank";

const select = { id: true, sourceId: true, url: true, heading: true, content: true, tokenCount: true } as const;

export function dbStore(workspaceId: string): RetrievalStore {
  return {
    async totalTokens() {
      const agg = await db.knowledgeChunk.aggregate({ where: { workspaceId }, _sum: { tokenCount: true } });
      return agg._sum.tokenCount ?? 0;
    },
    all: () => db.knowledgeChunk.findMany({ where: { workspaceId }, select, orderBy: [{ sourceId: "asc" }, { url: "asc" }, { position: "asc" }] }),
    async fullText(tsquery, limit) {
      const rows = await db.$queryRaw<{ id: string }[]>`
        SELECT id FROM "KnowledgeChunk", to_tsquery('english', ${tsquery}) q
        WHERE "workspaceId" = ${workspaceId} AND tsv @@ q
        ORDER BY ts_rank(tsv, q) DESC LIMIT ${limit}`;
      return rows.map((r) => r.id);
    },
    async hasEmbeddings() {
      const rows = await db.$queryRaw<unknown[]>`
        SELECT 1 FROM "KnowledgeChunk" WHERE "workspaceId" = ${workspaceId} AND embedding IS NOT NULL LIMIT 1`;
      return rows.length > 0;
    },
    async nearest(embedding, limit) {
      const rows = await db.$queryRaw<{ id: string }[]>`
        SELECT id FROM "KnowledgeChunk"
        WHERE "workspaceId" = ${workspaceId} AND embedding IS NOT NULL
        ORDER BY embedding <=> ${`[${embedding.join(",")}]`}::vector LIMIT ${limit}`;
      return rows.map((r) => r.id);
    },
    byIds: (ids) => db.knowledgeChunk.findMany({ where: { workspaceId, id: { in: ids } }, select }),
  };
}

/**
 * Context for an answer: the whole KB when small, else hybrid top 6. Never throws on AI trouble.
 * `searchOnly` (Bellhop AI) always uses top-6 retrieval; query embeddings only ever use the workspace's own key.
 */
export function retrieve(workspaceId: string, query: string, opts: { searchOnly?: boolean } = {}): Promise<Retrieval> {
  return retrieveWith(
    dbStore(workspaceId),
    query,
    async (q) => {
      const cred = await loadProviderCredential(workspaceId);
      if (!supportsEmbeddings(cred)) return null;
      return (await embed(cred, [q]))[0] ?? null;
    },
    opts,
  );
}

export type { Retrieval, RetrievedChunk };
