"use client";

import { useActionState, useState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/ui";
import { deleteSavedReply, saveSavedReply } from "./actions";

type Reply = { id: string; title: string; content: string };

function ReplyForm({ reply, onDone }: { reply?: Reply; onDone?: () => void }) {
  const [state, action] = useActionState(async (prev: Parameters<typeof saveSavedReply>[0], form: FormData) => {
    const r = await saveSavedReply(prev, form);
    if (r?.ok && reply) onDone?.();
    return r;
  }, undefined);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      {reply && <input type="hidden" name="id" value={reply.id} />}
      <Field label="Title" name="title" required maxLength={80} defaultValue={reply?.title} placeholder="Refund policy" />
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">Reply</span>
        <textarea
          name="content"
          required
          rows={4}
          maxLength={4000}
          defaultValue={reply?.content}
          placeholder="Hi {visitor_name}, you can return any item within 30 days…"
          className="w-full rounded-md border border-line bg-card px-3 py-2 text-sm placeholder:text-stone focus:border-ember focus:outline-none"
        />
        <span className="block text-xs text-stone">
          <code>{"{visitor_name}"}</code> becomes the visitor&apos;s first name (or “there”), <code>{"{agent_name}"}</code> yours.
        </span>
      </label>
      <SubmitButton variant="ghost">{reply ? "Save" : "Add saved reply"}</SubmitButton>
    </form>
  );
}

export function SavedReplies({ replies }: { replies: Reply[] }) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      {replies.length ? (
        <ul className="divide-y divide-line">
          {replies.map((r) => (
            <li key={r.id} className="py-3">
              {editing === r.id ? (
                <ReplyForm reply={r} onDone={() => setEditing(null)} />
              ) : (
                <div className="flex items-start gap-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{r.title}</p>
                    <p className="line-clamp-2 whitespace-pre-wrap text-xs text-stone">{r.content}</p>
                  </div>
                  <button type="button" onClick={() => setEditing(r.id)} className="text-xs underline underline-offset-2">
                    Edit
                  </button>
                  <form action={deleteSavedReply}>
                    <input type="hidden" name="id" value={r.id} />
                    <button className="text-xs text-ember underline underline-offset-2">Remove</button>
                  </form>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-stone">No saved replies yet.</p>
      )}
      <div className="border-t border-line pt-4">
        <ReplyForm key={replies.length} />
      </div>
    </div>
  );
}
