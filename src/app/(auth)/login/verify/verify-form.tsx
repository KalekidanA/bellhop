"use client";

import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/ui";
import { cancelTwoFactorLogin, requestRecovery, verifyLogin } from "./actions";

export function VerifyForm({ next }: { next: string }) {
  const [state, action] = useActionState(verifyLogin, undefined);
  const [recovery, recoveryAction] = useActionState(requestRecovery, undefined);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl">Enter your code</h1>
      <p className="text-sm text-stone">Open your authenticator app and type the 6-digit code for this account.</p>
      <form action={action} className="space-y-4">
        <FormMessage state={state} />
        <Field
          label="Code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          required
          maxLength={20}
          hint="No phone? Type one of your backup codes instead (like abcde-23456)."
        />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="remember" defaultChecked className="accent-ember" />
          Remember this device for 30 days
        </label>
        <input type="hidden" name="next" value={next} />
        <SubmitButton className="w-full" pendingText="Checking…">
          Continue
        </SubmitButton>
      </form>
      <details className="border-t border-line pt-4 text-sm">
        <summary className="cursor-pointer text-stone underline underline-offset-2">Lost your phone and backup codes?</summary>
        <form action={recoveryAction} className="mt-3 space-y-3">
          <p className="text-stone">
            We&apos;ll send a recovery request to support from your account email. To keep your account safe, we confirm
            it&apos;s you by email before turning two-step login off.
          </p>
          <FormMessage state={recovery} />
          <SubmitButton variant="ghost" className="w-full" pendingText="Sending…">
            Ask support to recover my account
          </SubmitButton>
        </form>
      </details>
      <form action={cancelTwoFactorLogin}>
        <button className="w-full text-center text-sm text-stone underline underline-offset-2 hover:text-ink">Sign in as someone else</button>
      </form>
    </div>
  );
}
