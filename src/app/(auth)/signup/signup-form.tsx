"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/ui";
import { signup } from "../actions";

export function SignupForm({ referral }: { referral?: string }) {
  const [state, action] = useActionState(signup, undefined);
  return (
    <form action={action} className="space-y-4">
      <div>
        <h1 className="text-2xl">Open your front desk</h1>
        <p className="mt-1 text-sm text-stone">Free forever for one widget. No card needed.</p>
      </div>
      <FormMessage state={state} />
      <Field label="Your name" name="name" autoComplete="name" required />
      <Field label="Work email" name="email" type="email" autoComplete="email" required />
      <Field label="Password" name="password" type="password" autoComplete="new-password" minLength={8} required />
      <Field label="Company or workspace name" name="workspace" autoComplete="organization" required />
      {referral && <input type="hidden" name="ref" value={referral} />}
      <SubmitButton className="w-full" pendingText="Creating account…">
        Create account
      </SubmitButton>
      <p className="text-center text-sm text-stone">
        Already have an account?{" "}
        <Link href="/login" className="text-ink underline underline-offset-2">
          Log in
        </Link>
      </p>
    </form>
  );
}
