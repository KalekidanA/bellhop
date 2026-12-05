"use client";

import { useActionState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/ui";
import { EVENT_LABEL, EVENT_TYPES } from "@/lib/api/event-types";
import { addEndpoint, createApiKey, rotateEndpointSecret, testEndpoint, updateEndpoint, type DevFormState } from "./actions";

function ShownOnce({ state, label }: { state: DevFormState; label: string }) {
  if (!state?.secret) return null;
  return (
    <p className="rounded-md border border-line bg-paper px-3 py-2 text-xs">
      {label}: <code className="select-all break-all font-mono">{state.secret}</code>
    </p>
  );
}

export function NewKeyForm() {
  const [state, action] = useActionState(createApiKey, undefined);
  return (
    <form action={action} className="space-y-3 border-t border-line pt-4">
      <FormMessage state={state} />
      <ShownOnce state={state} label="API key" />
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label="Name" name="name" required maxLength={60} placeholder="Zapier" />
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">Access</span>
          <select name="scope" className="w-full rounded-md border border-line bg-card px-3 py-2 text-sm">
            <option value="READ">Read only</option>
            <option value="WRITE">Read &amp; write</option>
          </select>
        </label>
      </div>
      <p className="text-xs text-stone">Read only: list chats, messages, knowledge and usage. Read &amp; write: also reply, resolve, reopen and add knowledge.</p>
      <SubmitButton variant="ghost">Create key</SubmitButton>
    </form>
  );
}

function EventBoxes({ selected }: { selected?: string[] }) {
  return (
    <fieldset className="grid gap-1.5 text-sm sm:grid-cols-2">
      <legend className="mb-1.5 text-sm font-medium">Send these events</legend>
      {EVENT_TYPES.map((t) => (
        <label key={t} className="flex items-start gap-2">
          <input type="checkbox" name="events" value={t} defaultChecked={selected ? selected.includes(t) : t !== "message.created"} className="mt-0.5 accent-ember" />
          <span>
            {EVENT_LABEL[t]} <code className="text-xs text-stone">{t}</code>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function NewEndpointForm() {
  const [state, action] = useActionState(addEndpoint, undefined);
  return (
    <form action={action} className="space-y-3 border-t border-line pt-4">
      <FormMessage state={state} />
      <ShownOnce state={state} label="Signing secret" />
      <Field label="Webhook URL" name="url" type="url" required placeholder="https://hooks.zapier.com/hooks/catch/…" hint="We POST JSON signed with HMAC-SHA256 in the Ostel-Signature header." />
      <EventBoxes />
      <SubmitButton variant="ghost">Add webhook</SubmitButton>
    </form>
  );
}

export function EndpointControls({ id, events, enabled }: { id: string; events: string[]; enabled: boolean }) {
  const [saved, saveAction] = useActionState(updateEndpoint, undefined);
  const [test, testAction] = useActionState(testEndpoint, undefined);
  const [rotated, rotateAction] = useActionState(rotateEndpointSecret, undefined);
  return (
    <div className="space-y-3">
      <FormMessage state={saved ?? test ?? rotated} />
      <ShownOnce state={rotated} label="New signing secret" />
      <form action={saveAction} className="space-y-3">
        <input type="hidden" name="id" value={id} />
        <EventBoxes selected={events} />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="enabled" defaultChecked={enabled} className="accent-ember" />
          On
        </label>
        <SubmitButton variant="ghost">Save</SubmitButton>
      </form>
      <div className="flex flex-wrap gap-4 text-xs">
        <form action={testAction}>
          <input type="hidden" name="id" value={id} />
          <button className="underline underline-offset-2">Send test event</button>
        </form>
        <form action={rotateAction}>
          <input type="hidden" name="id" value={id} />
          <button className="underline underline-offset-2">New secret</button>
        </form>
      </div>
    </div>
  );
}
