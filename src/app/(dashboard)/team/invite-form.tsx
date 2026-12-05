"use client";

import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/ui";
import { inviteMember } from "./actions";

export function InviteForm() {
  const [state, action] = useActionState(inviteMember, undefined);
  return (
    <form action={action} className="space-y-3 rounded-xl border border-line bg-card p-5">
      <h2 className="text-lg">Invite a teammate</h2>
      <p className="text-sm text-stone">Seats are unlimited on every plan.</p>
      <FormMessage state={state} />
      <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
        <Field label="Email" name="email" type="email" required placeholder="teammate@company.com" />
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Role</span>
          <select name="role" defaultValue="AGENT" className="w-full rounded-md border border-line bg-card px-3 py-2 text-sm">
            <option value="AGENT">Agent</option>
            <option value="ADMIN">Admin</option>
          </select>
        </label>
        <SubmitButton pendingText="Sending…">Send invite</SubmitButton>
      </div>
    </form>
  );
}
