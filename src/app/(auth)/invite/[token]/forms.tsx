"use client";

import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/ui";
import { acceptInvite, acceptInviteWithSignup } from "../actions";

export function AcceptForm({ token }: { token: string }) {
  const [state, action] = useActionState(acceptInvite, undefined);
  return (
    <form action={action} className="space-y-4">
      <FormMessage state={state} />
      <input type="hidden" name="token" value={token} />
      <SubmitButton className="w-full" pendingText="Joining…">
        Accept invite
      </SubmitButton>
    </form>
  );
}

export function SignupAcceptForm({ token }: { token: string }) {
  const [state, action] = useActionState(acceptInviteWithSignup, undefined);
  return (
    <form action={action} className="space-y-4">
      <FormMessage state={state} />
      <input type="hidden" name="token" value={token} />
      <Field label="Your name" name="name" autoComplete="name" required />
      <Field label="Password" name="password" type="password" autoComplete="new-password" minLength={8} required />
      <SubmitButton className="w-full" pendingText="Joining…">
        Create account and join
      </SubmitButton>
    </form>
  );
}
