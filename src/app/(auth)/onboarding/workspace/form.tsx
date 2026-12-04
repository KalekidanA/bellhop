"use client";

import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/ui";
import { createOwnWorkspace } from "../../../(dashboard)/settings/actions";

export function CreateWorkspaceForm() {
  const [state, action] = useActionState(createOwnWorkspace, undefined);
  return (
    <form action={action} className="space-y-4">
      <h1 className="text-2xl">Create a workspace</h1>
      <p className="text-sm text-stone">You&apos;re not part of any workspace yet.</p>
      <FormMessage state={state} />
      <Field label="Company or workspace name" name="name" required />
      <SubmitButton className="w-full">Create workspace</SubmitButton>
    </form>
  );
}
