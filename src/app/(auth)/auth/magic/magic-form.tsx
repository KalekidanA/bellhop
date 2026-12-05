"use client";

import Link from "next/link";
import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/ui";
import { consumeMagicLink } from "../../actions";

export function MagicForm({ token, brandName = "Bellhop" }: { token: string; brandName?: string }) {
  const [state, action] = useActionState(consumeMagicLink, undefined);
  return (
    <form action={action} className="space-y-4">
      <h1 className="text-2xl">Sign in to {brandName}</h1>
      <p className="text-sm text-stone">Confirm to finish signing in on this device.</p>
      <FormMessage state={state} />
      <input type="hidden" name="token" value={token} />
      <SubmitButton className="w-full" pendingText="Signing in…">
        Continue
      </SubmitButton>
      {state?.error && (
        <Link href="/login" className="block text-center text-sm underline underline-offset-2">
          Back to log in
        </Link>
      )}
    </form>
  );
}
