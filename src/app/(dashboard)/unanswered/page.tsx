import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, PageHeader } from "@/components/page-header";
import { canManage, getCurrentWorkspace } from "@/lib/auth";
import { listUnanswered } from "@/lib/unanswered";
import { AnswerForm } from "./answer-form";

export const metadata: Metadata = { title: "Unanswered questions" };

const when = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });

export default async function UnansweredPage({ searchParams }: { searchParams: Promise<{ added?: string }> }) {
  const { workspace, membership } = await getCurrentWorkspace();
  const groups = await listUnanswered(workspace.id);
  const manager = canManage(membership.role);
  const added = (await searchParams).added === "1";
  return (
    <>
      <PageHeader
        title="Questions the AI couldn't answer"
        description="When the AI isn't sure, it hands the chat to your team. Add the answer here once and it will know next time."
      />
      {added && (
        <p role="status" className="mb-6 max-w-3xl rounded-md border border-moss/40 bg-moss/10 px-3 py-2 text-sm">
          Saved. The AI is learning it now and will use it in a minute or two. You can see it under{" "}
          <Link href="/knowledge" className="underline underline-offset-2">
            Knowledge
          </Link>
          .
        </p>
      )}
      {groups.length === 0 ? (
        <EmptyState title="Nothing to answer right now" body="Questions the AI couldn't answer will show up here, grouped when people ask the same thing." />
      ) : (
        <ul className="max-w-3xl space-y-4" aria-label="Unanswered questions">
          {groups.map((g) => (
            <li key={g.key} id={`q-${g.ids[0]}`} className="space-y-3 rounded-xl border border-line bg-card p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <p className="font-medium">&ldquo;{g.text}&rdquo;</p>
                <span className="shrink-0 rounded-full border border-amber/50 bg-amber/10 px-2 py-0.5 text-xs" data-count={g.count}>
                  Asked {g.count === 1 ? "once" : `${g.count} times`}
                </span>
              </div>
              <p className="text-xs text-stone">Last asked {when(g.lastAt)}</p>
              {manager ? <AnswerForm ids={g.ids} question={g.text} /> : <p className="text-xs text-stone">Ask an admin to add the answer.</p>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
