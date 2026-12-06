"use client";

import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/ui";
import { deleteWorkspaceAction, renameWorkspace, updateProfile } from "./actions";

export function WorkspaceForm({ name, disabled }: { name: string; disabled: boolean }) {
  const [state, action] = useActionState(renameWorkspace, undefined);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <Field label="Workspace name" name="name" defaultValue={name} disabled={disabled} required />
      {!disabled && <SubmitButton variant="ghost">Save</SubmitButton>}
    </form>
  );
}

export function ProfileForm({ name }: { name: string }) {
  const [state, action] = useActionState(updateProfile, undefined);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <Field label="Your name" name="name" defaultValue={name} required />
      <SubmitButton variant="ghost">Save</SubmitButton>
    </form>
  );
}

export function DeleteWorkspaceForm({ name, blocker }: { name: string; blocker: string | null }) {
  const [state, action] = useActionState(deleteWorkspaceAction, undefined);
  if (blocker) return <p className="text-sm text-stone">{blocker}</p>;
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <Field label={`Type "${name}" to confirm`} name="confirm" autoComplete="off" required />
      <SubmitButton variant="danger">Delete workspace forever</SubmitButton>
    </form>
  );
}
