import type { Plan } from "@/generated/prisma/enums";
import { PLAN_LABEL } from "@/lib/plan";
import { allowanceNote, PLAN_CARDS, PLAN_TERMS } from "@/lib/pricing";
import { FIT_QUESTIONS, recommendPlan, type FitAnswers } from "@/lib/plan-fit";
import { getPlanLimits } from "@/lib/plan";

/** One plan card: name, price, "Best for…", plain bullets, CTA. `fit` highlights it with a one-sentence why. */
export function PlanCard({
  plan,
  price,
  cta,
  highlighted = false,
  fit,
  compact = false,
}: {
  plan: Plan;
  price: React.ReactNode;
  cta: React.ReactNode;
  highlighted?: boolean;
  fit?: string | null;
  compact?: boolean;
}) {
  const card = PLAN_CARDS[plan];
  const included = getPlanLimits({ plan }).includedAiConversations;
  return (
    <div
      data-plan-card={plan}
      data-fit={fit ? "true" : undefined}
      className={`flex flex-col rounded-xl border bg-card ${compact ? "p-5" : "p-6"} ${highlighted || fit ? "border-ember ring-1 ring-ember" : "border-line"}`}
    >
      {fit && <p className="mb-2 text-xs font-medium uppercase tracking-wide text-ember">Fits you</p>}
      <h3 className={compact ? "text-lg" : "text-xl"}>{PLAN_LABEL[plan]}</h3>
      <div className="mt-3">{price}</div>
      <p className="mt-2 text-sm text-ink/80">
        <span className="font-medium">Best for: </span>
        {card.bestFor}
      </p>
      {fit && <p className="mt-2 rounded-md bg-ember/5 px-2 py-1.5 text-sm text-ember">{fit}</p>}
      <ul className={`mt-5 flex-1 space-y-2 ${compact ? "text-xs" : "text-sm"}`}>
        {card.bullets.map((b) => (
          <li key={b} className="flex gap-2">
            <span className="text-moss" aria-hidden="true">
              ✓
            </span>
            {b}
          </li>
        ))}
      </ul>
      {included > 0 && <p className="mt-3 text-xs text-stone">{allowanceNote(included)}</p>}
      <div className="mt-6">{cta}</div>
    </div>
  );
}

/** "What do these mean?" — works without JS (<details>). */
export function PlanTerms() {
  return (
    <details className="group mt-6 rounded-xl border border-line bg-card px-5 py-4" data-testid="plan-terms">
      <summary className="cursor-pointer list-none text-sm font-medium">
        What do these mean? <span className="text-stone group-open:hidden">Show</span>
        <span className="hidden text-stone group-open:inline">Hide</span>
      </summary>
      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
        {PLAN_TERMS.map((t) => (
          <div key={t.term}>
            <dt className="font-medium">{t.term}</dt>
            <dd className="text-ink/80">{t.meaning}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/**
 * "Which plan fits me?" — 3 tap questions in a plain GET form, so it works without JavaScript.
 * The page reads the answers back (`parseFitAnswers`) and highlights the plan.
 */
export function PlanHelper({ action, answers, hidden = {} }: { action: string; answers: FitAnswers | null; hidden?: Record<string, string | undefined> }) {
  const result = answers ? recommendPlan(answers) : null;
  return (
    <form method="get" action={action} id="plan-helper" className="scroll-mt-6 rounded-xl border border-line bg-card p-5" data-testid="plan-helper">
      <h3 className="text-lg">Which plan fits me?</h3>
      <p className="mt-1 text-sm text-stone">Three quick questions. Tap yes or no, then see your plan.</p>
      {Object.entries(hidden).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <div className="mt-4 space-y-3">
        {FIT_QUESTIONS.map((q) => (
          <fieldset key={q.key} className="flex flex-wrap items-center justify-between gap-2">
            <legend className="sr-only">{q.text}</legend>
            <span className="text-sm" aria-hidden="true">
              {q.text}
            </span>
            <span className="flex gap-2">
              {(["yes", "no"] as const).map((v) => (
                <label key={v} className="cursor-pointer">
                  <input type="radio" name={q.param} value={v} defaultChecked={answers?.[q.key] === v} className="peer sr-only" />
                  <span className="inline-block rounded-full border border-line px-4 py-1.5 text-sm capitalize peer-checked:border-ember peer-checked:bg-ember peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-ember">
                    {v}
                  </span>
                </label>
              ))}
            </span>
          </fieldset>
        ))}
      </div>
      <button type="submit" className="mt-4 rounded-md bg-ink px-4 py-2 text-sm font-medium text-paper hover:bg-ink/90">
        Show my plan
      </button>
      {result && (
        <p role="status" className="mt-4 rounded-md border border-ember/40 bg-ember/5 px-3 py-2 text-sm" data-testid="plan-helper-result">
          <span className="font-medium">We suggest {PLAN_LABEL[result.plan]}.</span> {result.why}
        </p>
      )}
      <p className="mt-4 text-xs text-stone">
        Quick guide: you run sites for clients → Agency. You want AI included, or only your own brand → Business. You have an AI key and want your own look → Pro. Just
        trying it → Free.
      </p>
    </form>
  );
}
