"use client";

import { InstallGuides } from "@/components/install-guides";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { toast } from "@/components/toast";
import { Button, Field, FormMessage, SubmitButton } from "@/components/ui";
import { addWidget, deleteWidget, updateWidget, applyStarterTemplate } from "./actions";
import { STARTERS } from "@/lib/starters";

type WidgetValues = {
  id: string;
  publicKey: string;
  name: string;
  botName: string;
  botAvatarUrl: string;
  primaryColor: string;
  greeting: string;
  systemPrompt: string;
  quickQuestions: string;
  starter: string;
  allowedOrigins: string;
  offlineEmailCapture: boolean;
  showBadge: boolean;
};

const area = "w-full rounded-md border border-line bg-card px-3 py-2 text-sm placeholder:text-stone focus:border-ember focus:outline-none";

const upgrade = (
  <Link href="/billing?plan=PRO#plans" className="font-medium text-ember underline-offset-2 hover:underline">
    Upgrade to Pro
  </Link>
);

export function AddWidget({ allowed }: { allowed: boolean }) {
  const [state, action] = useActionState(addWidget, undefined);
  if (!allowed) return <p className="text-sm text-stone">Free includes 1 widget. {upgrade} for unlimited.</p>;
  return (
    <form action={action} className="flex flex-col items-end gap-2">
      <SubmitButton variant="ghost" pendingText="Adding…">Add widget</SubmitButton>
      {state?.error && <FormMessage state={state} />}
    </form>
  );
}

function StarterPicker({ widgetId, current }: { widgetId: string; current: string }) {
  const [state, action] = useActionState(applyStarterTemplate, undefined);
  return (
    <form action={action} className="space-y-3 rounded-xl border border-line bg-card p-5">
      <div>
        <h2 className="text-lg">Start from a template</h2>
        <p className="mt-1 text-sm text-stone">
          Pick your kind of business and we&apos;ll fill in a friendly greeting, a tone for the AI and a few tap-to-ask questions. You can change any of it after.
        </p>
      </div>
      <FormMessage state={state} />
      <input type="hidden" name="widgetId" value={widgetId} />
      <div className="flex flex-wrap items-center gap-3">
        <select name="starter" defaultValue={current || ""} required aria-label="Template" className={`${area} max-w-xs`}>
          <option value="" disabled>
            Choose your business type…
          </option>
          {STARTERS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <SubmitButton variant="ghost" pendingText="Applying…">
          Use this template
        </SubmitButton>
      </div>
      <p className="text-xs text-stone">This replaces the greeting, tone and quick questions below.</p>
    </form>
  );
}

function DeleteWidget({ id }: { id: string }) {
  const [state, action] = useActionState(deleteWidget, undefined);
  return (
    <form action={action} onSubmit={(e) => !confirm("Delete this widget? Sites using its snippet stop showing the chat.") && e.preventDefault()} className="space-y-2">
      <input type="hidden" name="widgetId" value={id} />
      <FormMessage state={state} />
      <SubmitButton variant="danger" pendingText="Deleting…">Delete widget</SubmitButton>
    </form>
  );
}

export function WidgetEditor({
  widget,
  snippet,
  installAnchor,
  canEdit,
  canRemoveBadge,
  canDelete,
  paused,
  brand = { name: "Ostel", whiteLabel: false },
}: {
  widget: WidgetValues;
  snippet: string;
  installAnchor?: boolean;
  canEdit: boolean;
  canRemoveBadge: boolean;
  canDelete: boolean;
  paused: boolean;
  brand?: { name: string; whiteLabel: boolean };
}) {
  const [state, action] = useActionState(updateWidget, undefined);
  const [color, setColor] = useState(widget.primaryColor);
  const [copied, setCopied] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const previewId = `ostel-preview-${widget.id}`;

  // Mount the real widget.js inside the preview box; unsaved settings are pushed to it as events.
  useEffect(() => {
    const s = document.createElement("script");
    s.src = `/widget.js?preview=${Date.now()}`;
    s.async = true;
    s.dataset.key = widget.publicKey;
    s.dataset.preview = "";
    s.dataset.target = `#${previewId}`;
    document.body.append(s);
    return () => {
      s.remove();
      window.dispatchEvent(new CustomEvent("ostel:unmount", { detail: `#${previewId}` }));
    };
  }, [widget.publicKey, previewId]);

  useEffect(() => {
    if (formRef.current) push(formRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [color]);

  function push(form: HTMLFormElement) {
    const f = new FormData(form);
    window.dispatchEvent(
      new CustomEvent("ostel:config", {
        detail: {
          botName: String(f.get("botName") || brand.name),
          botAvatarUrl: String(f.get("botAvatarUrl") || "") || null,
          primaryColor: String(f.get("primaryColor")),
          greeting: String(f.get("greeting")),
          showBadge: !canRemoveBadge || f.get("showBadge") === "on",
          quickQuestions: String(f.get("quickQuestions") ?? "")
            .split("\n")
            .map((q) => q.trim())
            .filter(Boolean)
            .slice(0, 4),
        },
      }),
    );
  }

  return (
    <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]" aria-label={`Widget ${widget.name}`}>
      <div className="space-y-6">
        {paused && (
          <p role="alert" className="rounded-md border border-amber/40 bg-amber/10 px-3 py-2 text-sm">
            This widget is paused: the Free plan includes 1 widget, so only your oldest one is live. {upgrade} to turn it back on, or delete it.
          </p>
        )}
        <div id={installAnchor ? "install" : undefined} className="scroll-mt-6 rounded-xl border border-line bg-card p-5">
          <h2 className="text-lg">Install</h2>
          <p className="mt-1 text-sm text-stone">Copy this one line of code into your website, just before the closing &lt;/body&gt; tag, on every page.</p>
          <pre className="mt-3 overflow-x-auto rounded-md border border-line bg-paper p-3 text-xs">{snippet}</pre>
          <Button
            type="button"
            variant="ghost"
            className="mt-3"
            onClick={() => (navigator.clipboard?.writeText(snippet) ?? Promise.reject()).then(() => setCopied(true), () => toast("Couldn't copy. Select the snippet and copy it by hand."))}
          >
            {copied ? "Copied" : "Copy code"}
          </Button>
          <InstallGuides />
        </div>

        {canEdit && <StarterPicker widgetId={widget.id} current={widget.starter} />}

        <form ref={formRef} key={`${widget.greeting}|${widget.quickQuestions}|${widget.systemPrompt}`} action={action} onChange={(e) => push(e.currentTarget)} className="space-y-4 rounded-xl border border-line bg-card p-5">
          <h2 className="text-lg">Appearance</h2>
          <FormMessage state={state} />
          <fieldset disabled={!canEdit} className="space-y-4">
            <input type="hidden" name="widgetId" value={widget.id} />
            <Field label="Widget name" name="name" defaultValue={widget.name} hint="Only you see this." required maxLength={60} />
            <Field label="Bot name" name="botName" defaultValue={widget.botName} required maxLength={40} />
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Primary color</span>
              <span className="flex items-center gap-3">
                <input type="color" aria-label="Pick color" value={color} onChange={(e) => setColor(e.target.value.toUpperCase())} className="h-9 w-12 cursor-pointer rounded border border-line bg-card" />
                <input name="primaryColor" value={color} onChange={(e) => setColor(e.target.value)} pattern="#[0-9a-fA-F]{6}" required className={`${area} max-w-32 font-mono`} aria-label="Primary color" />
              </span>
            </label>
            <Field label="Avatar URL" name="botAvatarUrl" type="url" defaultValue={widget.botAvatarUrl} placeholder="https://…/avatar.png" hint="Optional. Square image, https only." />
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Greeting</span>
              <textarea name="greeting" defaultValue={widget.greeting} rows={2} maxLength={300} required className={area} />
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Tone instructions for the AI</span>
              <textarea name="systemPrompt" defaultValue={widget.systemPrompt} rows={3} maxLength={2000} placeholder="Friendly and brief. Call customers by first name." className={area} />
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Quick-question buttons</span>
              <textarea name="quickQuestions" defaultValue={widget.quickQuestions} rows={4} placeholder={"What are your opening hours?\nHow much does it cost?"} className={area} />
              <span className="block text-xs text-stone">One per line, up to 4. Visitors can tap one instead of typing.</span>
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Allowed sites</span>
              <textarea name="allowedOrigins" defaultValue={widget.allowedOrigins} rows={3} placeholder={"https://example.com\nhttps://www.example.com"} className={`${area} font-mono`} />
              <span className="block text-xs text-stone">
                One per line. {widget.allowedOrigins ? "Other sites can't use this widget." : "Empty means any site can load it. Add your domains to lock it down."}
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="offlineEmailCapture" defaultChecked={widget.offlineEmailCapture} className="mt-0.5 accent-ember" />
              <span>Ask for an email when nobody is online and the AI can&apos;t answer</span>
            </label>
            {!brand.whiteLabel && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="showBadge" defaultChecked={widget.showBadge} disabled={!canRemoveBadge} className="mt-0.5 accent-ember" />
                <span>
                  Show &ldquo;Powered by Ostel&rdquo;
                  {!canRemoveBadge && <span className="block text-xs text-stone">Always on for Free. {upgrade} to remove it.</span>}
                </span>
              </label>
            )}
          </fieldset>
          {canEdit ? <SubmitButton>Save widget</SubmitButton> : <p className="text-xs text-stone">Only admins can change the widget.</p>}
        </form>
        {canDelete && <DeleteWidget id={widget.id} />}
      </div>

      <div className="lg:sticky lg:top-6 lg:self-start">
        <h2 className="mb-2 text-sm font-medium text-stone">Live preview</h2>
        <div id={previewId} className="relative h-[640px] overflow-hidden rounded-xl border border-dashed border-line bg-paper" />
        <p className="mt-2 text-xs text-stone">Messages you send here are real and show up in your inbox.</p>
      </div>
    </section>
  );
}
