import "server-only";
import type { Plan } from "@/generated/prisma/enums";
import { db } from "@/lib/db";
import { enqueueJob } from "@/lib/jobs";
import { getPlanLimits, remainingPages } from "@/lib/plan";
import { normalizeUrl } from "./crawl";

// Adding knowledge sources, shared by the Knowledge page and the REST API.

type Ws = { id: string; plan: Plan };
export type AddSourceResult = { ok: true; source: { id: string }; existed: boolean } | { ok: false; error: string };

export async function pagesLeft(workspace: Ws, excludeSourceId?: string) {
  const agg = await db.knowledgeSource.aggregate({
    where: { workspaceId: workspace.id, ...(excludeSourceId ? { NOT: { id: excludeSourceId } } : {}) },
    _sum: { pageCount: true },
  });
  return remainingPages(getPlanLimits(workspace), agg._sum.pageCount ?? 0);
}

export const limitMessage = (workspace: { plan: Plan }) =>
  `You've used all ${getPlanLimits(workspace).knowledgePages} knowledge pages on the Free plan. Remove a source or upgrade to Pro.`;

export async function queueSource(sourceId: string) {
  await db.knowledgeSource.update({ where: { id: sourceId }, data: { status: "QUEUED", error: null } });
  await enqueueJob("index_source", { sourceId });
}

/** A website (crawl) or single page. Re-adding the same URL re-indexes it. */
export async function addUrlSource(workspace: Ws, rawUrl: string, scope: "website" | "page"): Promise<AddSourceResult> {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2000) return { ok: false, error: "Enter a URL." };
  const url = normalizeUrl(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  if (!url || (!new URL(url).hostname.includes(".") && process.env.ALLOW_PRIVATE_CRAWL !== "1")) return { ok: false, error: "That doesn't look like a website URL." };
  const type = scope === "page" ? "PAGE" : "WEBSITE";
  const existing = await db.knowledgeSource.findFirst({ where: { workspaceId: workspace.id, type, url } });
  if ((await pagesLeft(workspace, existing?.id)) <= 0) return { ok: false, error: limitMessage(workspace) };
  const source = existing ?? (await db.knowledgeSource.create({ data: { workspaceId: workspace.id, type, url } }));
  await queueSource(source.id);
  return { ok: true, source, existed: !!existing };
}

export const MAX_TEXT_SOURCE_CHARS = 50_000;

/** A plain-text note (counts as one knowledge page). */
export async function addTextSource(workspace: Ws, title: string, text: string): Promise<AddSourceResult> {
  const t = title.replace(/\s+/g, " ").trim().slice(0, 200);
  const body = text.trim();
  if (!t || !body) return { ok: false, error: "Give the text a title and some content." };
  if (body.length > MAX_TEXT_SOURCE_CHARS) return { ok: false, error: `Keep text under ${MAX_TEXT_SOURCE_CHARS.toLocaleString("en-US")} characters.` };
  if ((await pagesLeft(workspace)) <= 0) return { ok: false, error: limitMessage(workspace) };
  const source = await db.knowledgeSource.create({ data: { workspaceId: workspace.id, type: "TEXT", title: t, content: `# ${t}\n\n${body}` } });
  await queueSource(source.id);
  return { ok: true, source, existed: false };
}
