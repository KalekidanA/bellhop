import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, PageHeader } from "@/components/page-header";
import { canManage, getCurrentWorkspace } from "@/lib/auth";
import { db } from "@/lib/db";
import { getPlanLimits } from "@/lib/plan";
import { deleteSource, reindexSource } from "./actions";
import { readProfile } from "@/lib/profile";
import { AddWebsiteForm, LiveStatus, SearchForm, UploadForm } from "./forms";

export const metadata: Metadata = { title: "Knowledge" };

const STATUS = {
  QUEUED: { label: "Queued", cls: "border-line text-stone" },
  CRAWLING: { label: "Crawling", cls: "border-amber/40 bg-amber/10 text-ink" },
  INDEXING: { label: "Indexing", cls: "border-amber/40 bg-amber/10 text-ink" },
  READY: { label: "Ready", cls: "border-moss/30 bg-moss/10 text-moss" },
  FAILED: { label: "Failed", cls: "border-ember/30 bg-ember/10 text-ember-dark" },
} as const;

const TYPE_LABEL = { WEBSITE: "Website", PAGE: "Page", PDF: "PDF", MARKDOWN: "Markdown", TEXT: "Text" } as const;

export default async function KnowledgePage() {
  const { workspace, membership } = await getCurrentWorkspace();
  const [sources, cred, embedded] = await Promise.all([
    db.knowledgeSource.findMany({
      where: { workspaceId: workspace.id },
      orderBy: { createdAt: "desc" },
      select: { id: true, type: true, url: true, fileName: true, title: true, status: true, pageCount: true, error: true, indexedAt: true, _count: { select: { chunks: true } } },
    }),
    db.aiCredential.findUnique({ where: { workspaceId: workspace.id }, select: { provider: true, embedModel: true } }),
    db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "KnowledgeChunk" WHERE "workspaceId" = ${workspace.id} AND embedding IS NOT NULL`,
  ]);
  const limits = getPlanLimits(workspace);
  const used = sources.reduce((s, x) => s + x.pageCount, 0);
  const full = used >= limits.knowledgePages;
  const manager = canManage(membership.role);
  const busy = sources.some((s) => s.status === "QUEUED" || s.status === "CRAWLING" || s.status === "INDEXING");
  const chunks = sources.reduce((s, x) => s + x._count.chunks, 0);
  const vectors = Number(embedded[0]?.n ?? 0);
  const searchMode = !cred
    ? "Keyword search. Connect an AI key to answer questions."
    : !cred.embedModel || cred.provider === "ANTHROPIC"
      ? "Keyword search (your Anthropic key can't create embeddings)."
      : vectors < chunks
        ? `Keyword + semantic search (${vectors}/${chunks} passages embedded).`
        : "Keyword + semantic search.";

  return (
    <>
      <PageHeader title="Knowledge" description="What your AI knows about your business." />
      <LiveStatus active={busy} />
      <div className="space-y-6">
        <p className="text-sm text-stone">
          {limits.knowledgePages === Infinity ? `${used} pages indexed.` : `${used} of ${limits.knowledgePages} pages used on the Free plan.`}{" "}
          {chunks > 0 && searchMode}
        </p>
        {manager && full && (
          <p role="alert" className="rounded-md border border-amber/40 bg-amber/10 px-3 py-2 text-sm">
            You&apos;ve reached the Free plan&apos;s {limits.knowledgePages}-page limit. Remove a source or{" "}
            <Link href="/billing?plan=PRO#plans" className="font-medium text-ember hover:underline">
              upgrade to Pro
            </Link>{" "}
            for unlimited pages.
          </p>
        )}
        {manager && (
          <div className="grid gap-6 lg:grid-cols-2">
            <AddWebsiteForm disabled={full} defaultUrl={readProfile(workspace.profile).website} />
            <UploadForm disabled={full} />
          </div>
        )}

        {sources.length === 0 ? (
          <EmptyState title="Nothing indexed yet" body="Paste your website URL or upload docs and your assistant will learn from them." />
        ) : (
          <section className="rounded-xl border border-line bg-card">
            <h2 className="border-b border-line px-5 py-3 text-lg">Sources ({sources.length})</h2>
            <ul className="divide-y divide-line">
              {sources.map((s) => {
                const st = STATUS[s.status];
                const name = s.type === "WEBSITE" || s.type === "PAGE" ? s.url : s.fileName;
                return (
                  <li key={s.id} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{s.title ?? name}</p>
                      <p className="truncate text-xs text-stone">
                        {TYPE_LABEL[s.type]} · {name}
                      </p>
                      <p className="mt-1 text-xs text-stone">
                        {s.pageCount} {s.pageCount === 1 ? "page" : "pages"} · {s._count.chunks} {s._count.chunks === 1 ? "passage" : "passages"}
                        {s.indexedAt && ` · updated ${s.indexedAt.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`}
                      </p>
                      {s.error && <p className={`mt-1 text-xs ${s.status === "FAILED" ? "text-ember-dark" : "text-stone"}`}>{s.error}</p>}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className={`rounded-full border px-2 py-0.5 text-xs ${st.cls}`}>{st.label}</span>
                      {manager && (
                        <>
                          <form action={reindexSource}>
                            <input type="hidden" name="id" value={s.id} />
                            <button className="text-xs underline underline-offset-2" aria-label={`Re-index ${name}`}>
                              Re-index
                            </button>
                          </form>
                          <form action={deleteSource}>
                            <input type="hidden" name="id" value={s.id} />
                            <button className="text-xs text-ember underline underline-offset-2" aria-label={`Remove ${name}`}>
                              Remove
                            </button>
                          </form>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {chunks > 0 && <SearchForm />}
      </div>
    </>
  );
}
