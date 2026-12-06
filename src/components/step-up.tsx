"use client";

import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/ui";
import { stepUp } from "@/app/security/actions";

/** Shown instead of a sensitive page (AI key, Billing, Developers) until the user re-enters a code. */
export function StepUpCard({ next, what, autoFocus = true }: { next: string; what: string; autoFocus?: boolean }) {
  const [state, action] = useActionState(stepUp, undefined);
  return (
    <form action={action} className="max-w-sm space-y-4 rounded-xl border border-line bg-card p-6" data-testid="step-up">
      <h2 className="text-lg">Confirm it&apos;s you</h2>
      <p className="text-sm text-stone">To keep {what} safe, enter the 6-digit code from your authenticator app (or a backup code).</p>
      <FormMessage state={state} />
      <Field label="Code" name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus={autoFocus} required maxLength={20} />
      <input type="hidden" name="next" value={next} />
      <SubmitButton pendingText="Checking…">Continue</SubmitButton>
    </form>
  );
}
