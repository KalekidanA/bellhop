"use client";

import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/ui";

type State = { error?: string; ok?: string } | undefined;

/** A form bound to a server action `(state, form) => state`, with inline result message. */
export function ActionForm({
  action,
  children,
  submit,
  pendingText,
  variant = "primary",
  className = "space-y-3",
}: {
  action: (state: State, form: FormData) => Promise<State>;
  children?: React.ReactNode;
  submit: string;
  pendingText?: string;
  variant?: "primary" | "ghost";
  className?: string;
}) {
  const [state, formAction] = useActionState(action, undefined);
  return (
    <form action={formAction} className={className}>
      <FormMessage state={state} />
      {children}
      <SubmitButton variant={variant} pendingText={pendingText}>
        {submit}
      </SubmitButton>
    </form>
  );
}
