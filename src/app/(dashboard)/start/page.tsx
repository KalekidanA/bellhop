import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { InstallGuides } from "@/components/install-guides";
import { getCurrentWorkspace } from "@/lib/auth";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { getChecklist } from "@/lib/onboarding";
import { PLAN_LABEL } from "@/lib/plan";
import { PLAN_CARDS } from "@/lib/pricing";
import { planRank } from "@/lib/plan-fit";
import { readProfile, suggestPlanForProfile } from "@/lib/profile";

export const metadata: Metadata = { title: "Get started" };

export default async function StartPage() {
  const { workspace, membership } = await getCurrentWorkspace();
  const steps = await getChecklist(workspace);
  const required = steps.filter((s) => !s.optional);
  const done = required.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done && !s.optional) ?? null;
  const widget = await db.widget.findFirst({ where: { workspaceId: workspace.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { publicKey: true } });
  const snippet = widget ? `<script src="${appUrl()}/widget.js" data-key="${widget.publicKey}" async></script>` : null;

  // A gentle upgrade card: the plan they picked on the pricing page, else one suggested from their answers.
  const profile = readProfile(workspace.profile);
  const picked = profile.pickedPlan && planRank(profile.pickedPlan) > planRank(workspace.plan) ? profile.pickedPlan : null;
  const suggestion = workspace.agencyId || membership.role !== "OWNER" ? null : picked ? { plan: picked, why: null } : suggestPlanForProfile(profile, workspace.plan);

  return (
    <div className="max-w-2xl">
      <PageHeader
        title={next ? "Open your front desk" : "You're all set"}
        description={
          next
            ? `${required.length} short steps and your website answers questions around the clock. Tap “Learn more” on any step if you're not sure what it means.`
            : "Your assistant is live on your site. New chats show up in your inbox."
        }
      />
      {suggestion && (
        <aside className="mb-6 rounded-xl border border-ember/40 bg-ember/5 p-5" data-testid="plan-suggestion">
          <p className="text-sm">
            {suggestion.why ? (
              <>
                <span className="font-medium">{PLAN_LABEL[suggestion.plan]} might suit you.</span> {suggestion.why}
              </>
            ) : (
              <>
                <span className="font-medium">You picked {PLAN_LABEL[suggestion.plan]}.</span> You&apos;re on Free for now. Upgrade in one click whenever you&apos;re
                ready. {PLAN_CARDS[suggestion.plan].bestFor.replace(/^\w/, (c) => `It's best for ${c.toLowerCase()}`)}
              </>
            )}
          </p>
          <Link href={`/billing?plan=${suggestion.plan}#plans`} className="mt-3 inline-block rounded-md border border-ember px-3 py-1.5 text-sm font-medium text-ember hover:bg-ember hover:text-white">
            See {PLAN_LABEL[suggestion.plan]}
          </Link>
        </aside>
      )}
      <div className="mb-6 flex items-center gap-3" aria-label={`${done} of ${required.length} steps done`}>
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
          <div className="h-full rounded-full bg-moss transition-all" style={{ width: `${(done / required.length) * 100}%` }} />
        </div>
        <span className="text-xs text-stone">
          {done}/{required.length}
        </span>
      </div>
      <ol className="divide-y divide-line rounded-xl border border-line bg-card">
        {steps.map((s, i) => (
          <li key={s.key} data-step={s.key} data-done={s.done} className="p-5">
            <div className="flex items-start gap-4">
              <span
                className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs ${
                  s.done ? "border-moss bg-moss text-white" : "border-line text-stone"
                }`}
                aria-hidden="true"
              >
                {s.done ? "✓" : i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <h2 className={`font-sans text-sm font-medium ${s.done && s.key !== "ai_included" ? "text-stone line-through" : ""}`}>
                  {s.title}
                  {s.key === "ai_included" && <span className="ml-1 text-moss">✓</span>}
                  {s.optional && <span className="ml-2 text-xs font-normal text-stone">(optional)</span>}
                </h2>
                <p className="mt-0.5 text-sm text-stone">{s.body}</p>
                <details className="group mt-2">
                  <summary className="cursor-pointer list-none text-xs text-ink/70 underline underline-offset-2">Learn more</summary>
                  <dl className="mt-2 space-y-1.5 text-sm">
                    <div>
                      <dt className="inline font-medium">What this does: </dt>
                      <dd className="inline text-ink/80">{s.learn.what}</dd>
                    </div>
                    <div>
                      <dt className="inline font-medium">Why it matters: </dt>
                      <dd className="inline text-ink/80">{s.learn.why}</dd>
                    </div>
                    <div>
                      <dt className="inline font-medium">How long: </dt>
                      <dd className="inline text-ink/80">{s.learn.time}</dd>
                    </div>
                  </dl>
                  {s.key === "install" && snippet && (
                    <div className="mt-3">
                      <p className="text-sm font-medium">Your code</p>
                      <pre className="mt-1 overflow-x-auto rounded-md border border-line bg-paper p-3 text-xs">{snippet}</pre>
                      <InstallGuides />
                    </div>
                  )}
                </details>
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
            </div>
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
