import { db } from "@/lib/db";
import { AiUnavailableError, loadProviderCredential, recordAiError } from "@/lib/ai/credentials";
import { redactError } from "@/lib/ai/keys";
import { AiProviderError, embed, supportsEmbeddings } from "@/lib/ai/provider";
import { enqueueJob } from "@/lib/jobs";
import { getPlanLimits, remainingPages } from "@/lib/plan";
import { sha256 } from "@/lib/tokens";
import { chunkText } from "./chunk";
import { crawlSite, fetchPage, type Page } from "./crawl";

const EMBED_BATCH = 64;
const EMBED_DIMS = 1536;

async function pagesUsedByOthers(workspaceId: string, sourceId: string) {
  const agg = await db.knowledgeSource.aggregate({ where: { workspaceId, NOT: { id: sourceId } }, _sum: { pageCount: true } });
  return agg._sum.pageCount ?? 0;
}

/** Replace one page's chunks unless its text is unchanged. Returns true when it re-chunked. */
async function upsertPage(workspaceId: string, sourceId: string, page: { url: string | null; text: string }) {
  const text = page.text.replace(/\u0000/g, "");
  const hash = sha256(text);
  const existing = await db.knowledgeChunk.findFirst({ where: { sourceId, url: page.url }, select: { contentHash: true } });
  if (existing?.contentHash === hash) return false;
  const chunks = chunkText(text);
  await db.$transaction([
    db.knowledgeChunk.deleteMany({ where: { sourceId, url: page.url } }),
    db.knowledgeChunk.createMany({
      data: chunks.map((c) => ({ workspaceId, sourceId, url: page.url, heading: c.heading, content: c.content, tokenCount: c.tokenCount, position: c.position, contentHash: hash })),
    }),
  ]);
  return true;
}

export async function indexSource(sourceId: string) {
  const source = await db.knowledgeSource.findUnique({ where: { id: sourceId }, include: { workspace: { select: { plan: true } } } });
  if (!source) return;
  const limits = getPlanLimits(source.workspace);
  const cap = remainingPages(limits, await pagesUsedByOthers(source.workspaceId, source.id));
  const setStatus = (data: Parameters<typeof db.knowledgeSource.update>[0]["data"]) => db.knowledgeSource.update({ where: { id: source.id }, data });

  if (cap <= 0) {
    await setStatus({ status: "FAILED", pageCount: 0, error: `Plan limit reached (${limits.knowledgePages} pages). Upgrade to Pro for unlimited pages.` });
    return;
  }

  try {
    let pages: (Omit<Page, "url"> & { url: string | null })[];
    let truncated = false;
    if (source.type === "WEBSITE") {
      await setStatus({ status: "CRAWLING", error: null });
      const result = await crawlSite(source.url!, {
        maxPages: cap,
        onProgress: (n) => setStatus({ pageCount: n }).then(() => undefined),
      });
      pages = result.pages;
      truncated = result.truncated && result.pages.length >= cap;
    } else if (source.type === "PAGE") {
      await setStatus({ status: "CRAWLING", error: null });
      pages = [await fetchPage(source.url!)];
    } else {
      pages = [{ url: null, title: source.title ?? source.fileName ?? "Document", text: source.content ?? "" }];
    }

    await setStatus({ status: "INDEXING" });
    for (const page of pages) await upsertPage(source.workspaceId, source.id, page);
    const keep = pages.map((p) => p.url).filter((u): u is string => !!u);
    // Pages that disappeared from the site lose their chunks.
    if (keep.length) await db.knowledgeChunk.deleteMany({ where: { sourceId: source.id, url: { notIn: keep } } });

    await setStatus({
      status: "READY",
      pageCount: pages.length,
      title: pages[0]?.title ?? source.title,
      contentHash: sha256(pages.map((p) => sha256(p.text)).sort().join("")),
      indexedAt: new Date(),
      error: truncated && limits.knowledgePages !== Infinity ? `Stopped at the plan limit of ${limits.knowledgePages} pages. Upgrade to Pro to index more.` : null,
    });
  } catch (err) {
    await setStatus({ status: "FAILED", error: redactError(err) });
    return;
  }
  await enqueueJob("embed_workspace", { workspaceId: source.workspaceId });
}

const vectorLiteral = (v: number[]) => `[${v.join(",")}]`;

/**
 * Fill in missing embeddings when the workspace key supports them. No key, a spend cap, or an
 * Anthropic key just leaves chunks on full-text search; this runs again after the next index or key change.
 */
export async function embedWorkspace(workspaceId: string) {
  let cred;
  try {
    cred = await loadProviderCredential(workspaceId);
  } catch (err) {
    if (err instanceof AiUnavailableError) return;
    throw err;
  }
  if (!supportsEmbeddings(cred)) return;

  for (let batch = 0; batch < 500; batch++) {
    const rows = await db.$queryRaw<{ id: string; heading: string | null; content: string }[]>`
      SELECT id, heading, content FROM "KnowledgeChunk"
      WHERE "workspaceId" = ${workspaceId} AND embedding IS NULL
      ORDER BY "createdAt" LIMIT ${EMBED_BATCH}`;
    if (!rows.length) return;
    let vectors: number[][];
    try {
      vectors = await embed(cred, rows.map((r) => (r.heading ? `${r.heading}\n\n${r.content}` : r.content)));
      if (vectors.length !== rows.length || vectors.some((v) => v?.length !== EMBED_DIMS))
        throw new AiProviderError(`Embedding model returned unexpected dimensions (expected ${EMBED_DIMS}).`);
    } catch (err) {
      if (err instanceof AiProviderError) {
        await recordAiError(workspaceId, err);
        return;
      }
      throw err;
    }
    await db.$transaction(
      rows.map((r, i) => db.$executeRaw`UPDATE "KnowledgeChunk" SET embedding = ${vectorLiteral(vectors[i]!)}::vector WHERE id = ${r.id}`),
    );
  }
}

export const jobHandlers = {
  index_source: ({ sourceId }: Record<string, string>) => indexSource(sourceId!),
  embed_workspace: ({ workspaceId }: Record<string, string>) => embedWorkspace(workspaceId!),
};
