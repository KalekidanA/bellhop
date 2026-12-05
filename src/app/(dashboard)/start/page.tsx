import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { getCurrentWorkspace } from "@/lib/auth";
import { getChecklist } from "@/lib/onboarding";

export const metadata: Metadata = { title: "Get started" };

export default async function StartPage() {
  const { workspace } = await getCurrentWorkspace();
  const steps = await getChecklist(workspace.id);
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  return (
    <div className="max-w-2xl">
      <PageHeader
        title={next ? "Open your front desk" : "You're all set"}
        description={next ? "Five short steps and your site answers questions around the clock." : "Your assistant is live on your site. New chats show up in your inbox."}
      />
      <div className="mb-6 flex items-center gap-3" aria-label={`${done} of ${steps.length} steps done`}>
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
          <div className="h-full rounded-full bg-moss transition-all" style={{ width: `${(done / steps.length) * 100}%` }} />
        </div>
        <span className="text-xs text-stone">
          {done}/{steps.length}
        </span>
      </div>
      <ol className="divide-y divide-line rounded-xl border border-line bg-card">
        {steps.map((s, i) => (
          <li key={s.key} data-step={s.key} data-done={s.done} className="flex items-start gap-4 p-5">
            <span
              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs ${
                s.done ? "border-moss bg-moss text-white" : "border-line text-stone"
              }`}
              aria-hidden="true"
            >
              {s.done ? "✓" : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <h2 className={`font-sans text-sm font-medium ${s.done ? "text-stone line-through" : ""}`}>{s.title}</h2>
              <p className="mt-0.5 text-sm text-stone">{s.body}</p>
            </div>
            {!s.done && (
              <Link
                href={s.href}
                className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-medium ${
                  s === next ? "bg-ember text-white hover:bg-ember-dark" : "border border-line hover:border-stone"
                }`}
              >
                {s.cta}
              </Link>
            )}
          </li>
        ))}
      </ol>
      {!next && (
        <Link href="/inbox" className="mt-6 inline-block text-sm underline underline-offset-2">
          Go to the inbox
        </Link>
      )}
    </div>
  );
}
