"use client";

import { useActionState, useState } from "react";
import { FormMessage, SubmitButton } from "@/components/ui";
import { addAnswerAction } from "./actions";

export function AnswerForm({ ids, question }: { ids: string[]; question: string }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(addAnswerAction, undefined);
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="rounded-md bg-ember px-3 py-1.5 text-sm font-medium text-white hover:bg-ember-dark">
        Add the answer
      </button>
    );
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="ids" value={ids.join(",")} />
      <input type="hidden" name="question" value={question} />
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">Your answer</span>
        <textarea
          name="answer"
          rows={4}
          maxLength={5000}
          required
          autoFocus
          placeholder="Write it the way you'd say it to a customer. The AI will use it from now on."
          className="w-full rounded-md border border-line bg-card px-3 py-2 text-sm placeholder:text-stone focus:border-ember focus:outline-none"
        />
      </label>
      <FormMessage state={state} />
      <div className="flex items-center gap-3">
        <SubmitButton pendingText="Saving…">Save answer</SubmitButton>
        <button type="button" onClick={() => setOpen(false)} className="text-sm text-stone underline underline-offset-2">
          Cancel
        </button>
      </div>
    </form>
  );
}
