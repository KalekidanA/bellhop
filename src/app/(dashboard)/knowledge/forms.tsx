"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Field, FormMessage, SubmitButton } from "@/components/ui";
import { addWebsite, searchKnowledge, uploadFile } from "./actions";

export function AddWebsiteForm({ disabled, defaultUrl }: { disabled: boolean; defaultUrl?: string }) {
  const [state, action] = useActionState(addWebsite, undefined);
  return (
    <form action={action} className="space-y-3 rounded-xl border border-line bg-card p-5">
      <h2 className="text-lg">Add your website</h2>
      <p className="text-sm text-stone">Type your website address. Ostel reads your pages and keeps the main text, so the AI can answer from it.</p>
      <FormMessage state={state} />
      <Field label="Website address" name="url" required placeholder="https://yourbusiness.com" inputMode="url" autoComplete="url" defaultValue={defaultUrl} />
      <fieldset className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="radio" name="scope" value="site" defaultChecked /> Whole site
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="scope" value="page" /> Just this page
        </label>
      </fieldset>
      <SubmitButton pendingText="Adding…" disabled={disabled}>
        Add website
      </SubmitButton>
    </form>
  );
}

export function UploadForm({ disabled }: { disabled: boolean }) {
  const [state, action] = useActionState(uploadFile, undefined);
  return (
    <form action={action} className="space-y-3 rounded-xl border border-line bg-card p-5">
      <h2 className="text-lg">Upload a document</h2>
      <p className="text-sm text-stone">PDF, Markdown or plain text, up to 10 MB. Each file counts as one page.</p>
      <FormMessage state={state} />
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">File</span>
        <input
          type="file"
          name="file"
          required
          accept=".pdf,.md,.markdown,.mdx,.txt,application/pdf,text/markdown,text/plain"
          className="block w-full text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-card file:px-3 file:py-2 file:text-sm"
        />
      </label>
      <SubmitButton pendingText="Uploading…" disabled={disabled}>
        Upload
      </SubmitButton>
    </form>
  );
}

/** Re-renders the server page every 2s while something is still indexing. */
export function LiveStatus({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => router.refresh(), 2000);
    return () => clearInterval(t);
  }, [active, router]);
  return null;
}

export function SearchForm() {
  const [state, action] = useActionState(searchKnowledge, undefined);
  return (
    <form action={action} className="space-y-3 rounded-xl border border-line bg-card p-5">
      <h2 className="text-lg">Try a question</h2>
      <p className="text-sm text-stone">See which passages the AI would read to answer it.</p>
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label="Question" name="q" required placeholder="What are your opening hours?" />
        <SubmitButton pendingText="Searching…">Search</SubmitButton>
      </div>
      {state?.error && <FormMessage state={state} />}
      {state?.results && (
        <div className="space-y-2">
          <p className="text-xs text-stone">
            {state.mode === "whole"
              ? "Your knowledge base is small, so the AI reads all of it for every question."
              : `Top ${state.results.length} passages for “${state.query}”.`}
          </p>
          {state.results.length === 0 && <p className="text-sm text-stone">No matching passages.</p>}
          <ol className="space-y-2">
            {state.results.map((r, i) => (
              <li key={r.id} className="rounded-md border border-line px-3 py-2 text-sm">
                <p className="font-medium">
                  [{i + 1}] {r.heading ?? "Untitled"}
                </p>
                {r.url && (
                  <a href={r.url} target="_blank" rel="noreferrer" className="block truncate text-xs text-stone underline underline-offset-2">
                    {r.url}
                  </a>
                )}
                <p className="mt-1 text-stone">{r.snippet}…</p>
              </li>
            ))}
          </ol>
        </div>
      )}
    </form>
  );
}
