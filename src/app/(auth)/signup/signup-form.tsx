"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/ui";
import { signup } from "../actions";

export function SignupForm({ referral, plan, planNote, site }: { referral?: string; plan?: string | null; planNote?: string | null; site?: string | null }) {
  const [state, action] = useActionState(signup, undefined);
  return (
    <form action={action} className="space-y-4">
      <div>
        <h1 className="text-2xl">Open your front desk</h1>
        <p className="mt-1 text-sm text-stone">Free forever for one website. No card needed.</p>
      </div>
      {planNote && (
        <p data-plan-note className="rounded-md border border-line bg-paper px-3 py-2 text-sm">
          {planNote}
        </p>
      )}
      {site && (
        <p data-demo-site className="rounded-md border border-line bg-paper px-3 py-2 text-sm">
          We&apos;ll keep your demo setup: Ostel will read {new URL(site).hostname} as soon as you&apos;re in.
        </p>
      )}
      <FormMessage state={state} />
      <Field label="Your name" name="name" autoComplete="name" required />
      <Field label="Work email" name="email" type="email" autoComplete="email" required />
      <Field label="Password" name="password" type="password" autoComplete="new-password" minLength={8} required />
      <Field label="Company or workspace name" name="workspace" autoComplete="organization" required />
      {referral && <input type="hidden" name="ref" value={referral} />}
      {plan && <input type="hidden" name="plan" value={plan} />}
      {site && <input type="hidden" name="site" value={site} />}
      <SubmitButton className="w-full" pendingText="Creating account…">
        Create account
      </SubmitButton>
      <p className="text-center text-xs text-stone">
        By creating an account you agree to the{" "}
        <Link href="/terms" className="underline underline-offset-2">
          Terms
        </Link>{" "}
        and{" "}
        <Link href="/privacy" className="underline underline-offset-2">
          Privacy Policy
        </Link>
        .
      </p>
      <p className="text-center text-sm text-stone">
        Already have an account?{" "}
        <Link href="/login" className="text-ink underline underline-offset-2">
          Log in
        </Link>
      </p>
    </form>
  );
}
