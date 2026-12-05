"use server";

import type { Plan } from "@/generated/prisma/enums";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getCurrentWorkspace, requireRole } from "@/lib/auth";
import { db } from "@/lib/db";
import { enqueueJob } from "@/lib/jobs";
import { getPlanLimits, remainingPages } from "@/lib/plan";
import { extractFileText, fileType, MAX_UPLOAD_BYTES } from "@/lib/knowledge/files";
import { normalizeUrl } from "@/lib/knowledge/crawl";
import { retrieve } from "@/lib/knowledge/retrieve";
import type { FormState } from "../../(auth)/actions";

async function pagesLeft(workspace: { id: string; plan: Plan }, excludeSourceId?: string) {
  const agg = await db.knowledgeSource.aggregate({
    where: { workspaceId: workspace.id, ...(excludeSourceId ? { NOT: { id: excludeSourceId } } : {}) },
    _sum: { pageCount: true },
  });
  return remainingPages(getPlanLimits(workspace), agg._sum.pageCount ?? 0);
}

const limitMessage = (workspace: { plan: Plan }) =>
  `You've used all ${getPlanLimits(workspace).knowledgePages} knowledge pages on the Free plan. Remove a source or upgrade to Pro.`;

async function queue(sourceId: string) {
  await db.knowledgeSource.update({ where: { id: sourceId }, data: { status: "QUEUED", error: null } });
  await enqueueJob("index_source", { sourceId });
  revalidatePath("/knowledge");
}

const urlSchema = z.string().trim().min(1, "Enter a URL.").max(2000);

export async function addWebsite(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireRole("ADMIN");
  const parsed = urlSchema.safeParse(form.get("url"));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const raw = /^https?:\/\//i.test(parsed.data) ? parsed.data : `https://${parsed.data}`;
  const url = normalizeUrl(raw);
  if (!url || (!new URL(url).hostname.includes(".") && process.env.ALLOW_PRIVATE_CRAWL !== "1")) return { error: "That doesn't look like a website URL." };
  const type = form.get("scope") === "page" ? "PAGE" : "WEBSITE";

  const existing = await db.knowledgeSource.findFirst({ where: { workspaceId: workspace.id, type, url } });
  if ((await pagesLeft(workspace, existing?.id)) <= 0) return { error: limitMessage(workspace) };
  const source = existing ?? (await db.knowledgeSource.create({ data: { workspaceId: workspace.id, type, url } }));
  await queue(source.id);
  return { ok: existing ? "Already added — re-indexing it now." : type === "WEBSITE" ? "Crawling your site…" : "Indexing the page…" };
}

export async function uploadFile(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireRole("ADMIN");
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a file to upload." };
  if (file.size > MAX_UPLOAD_BYTES) return { error: "Files must be 10 MB or smaller." };
  const type = fileType(file.name);
  if (!type) return { error: "Upload a PDF, Markdown (.md) or text (.txt) file." };
  const fileName = file.name.slice(0, 200);

  const existing = await db.knowledgeSource.findFirst({ where: { workspaceId: workspace.id, type, fileName } });
  if ((await pagesLeft(workspace, existing?.id)) <= 0) return { error: limitMessage(workspace) };

  let content: string;
  try {
    content = await extractFileText(type, new Uint8Array(await file.arrayBuffer()));
  } catch (err) {
    return { error: err instanceof Error && /limited|too long/.test(err.message) ? err.message : "We couldn't read that file." };
  }
  if (!content) return { error: "That file has no text we can read (scanned PDFs aren't supported yet)." };

  const source = existing
    ? await db.knowledgeSource.update({ where: { id: existing.id }, data: { content } })
    : await db.knowledgeSource.create({ data: { workspaceId: workspace.id, type, fileName, title: fileName, content } });
  await queue(source.id);
  return { ok: existing ? `Updated ${fileName}.` : `Added ${fileName}.` };
}

const idSchema = z.string().min(1).max(64);

export async function reindexSource(form: FormData) {
  const { workspace } = await requireRole("ADMIN");
  const id = idSchema.parse(form.get("id"));
  const source = await db.knowledgeSource.findFirst({ where: { id, workspaceId: workspace.id }, select: { id: true } });
  if (source) await queue(source.id);
}

export async function deleteSource(form: FormData) {
  const { workspace } = await requireRole("ADMIN");
  const id = idSchema.parse(form.get("id"));
  await db.knowledgeSource.deleteMany({ where: { id, workspaceId: workspace.id } });
  revalidatePath("/knowledge");
}

export type SearchState =
  | { error?: string; query?: string; mode?: "whole" | "search"; results?: { id: string; heading: string | null; url: string | null; snippet: string }[] }
  | undefined;

export async function searchKnowledge(_: SearchState, form: FormData): Promise<SearchState> {
  const { workspace } = await getCurrentWorkspace();
  const query = String(form.get("q") ?? "").trim().slice(0, 500);
  if (!query) return { error: "Type a question." };
  const r = await retrieve(workspace.id, query);
  return {
    query,
    mode: r.mode,
    results: r.chunks.slice(0, r.mode === "whole" ? 20 : 6).map((c) => ({ id: c.id, heading: c.heading, url: c.url, snippet: c.content.slice(0, 280) })),
  };
}
