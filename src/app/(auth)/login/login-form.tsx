"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/ui";
import { login, requestMagicLink } from "../actions";

export function LoginForm({ next }: { next?: string }) {
  const [mode, setMode] = useState<"password" | "magic">("password");
  const [pwState, pwAction] = useActionState(login, undefined);
  const [mlState, mlAction] = useActionState(requestMagicLink, undefined);

  return (
    <div className="space-y-4">
      <h1 className="text-2xl">Welcome back</h1>
      {mode === "password" ? (
        <form action={pwAction} className="space-y-4">
          <FormMessage state={pwState} />
          <Field label="Email" name="email" type="email" autoComplete="email" required />
          <Field label="Password" name="password" type="password" autoComplete="current-password" required />
          {next && <input type="hidden" name="next" value={next} />}
          <SubmitButton className="w-full" pendingText="Logging in…">
            Log in
          </SubmitButton>
        </form>
      ) : (
        <form action={mlAction} className="space-y-4">
          <FormMessage state={mlState} />
          <Field label="Email" name="email" type="email" autoComplete="email" required />
          <SubmitButton className="w-full" pendingText="Sending…">
            Email me a sign-in link
          </SubmitButton>
        </form>
      )}
      <button
        type="button"
        onClick={() => setMode(mode === "password" ? "magic" : "password")}
        className="w-full text-center text-sm text-stone underline underline-offset-2 hover:text-ink"
      >
        {mode === "password" ? "Use a magic link instead" : "Use a password instead"}
      </button>
      <p className="border-t border-line pt-4 text-center text-sm text-stone">
        New here?{" "}
        <Link href="/signup" className="text-ink underline underline-offset-2">
          Create an account
        </Link>
      </p>
    </div>
  );
}
