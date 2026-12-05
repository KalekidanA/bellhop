"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button, Field, FormMessage, SubmitButton } from "@/components/ui";
import { updateWidget } from "./actions";

type WidgetValues = {
  id: string;
  publicKey: string;
  name: string;
  botName: string;
  botAvatarUrl: string;
  primaryColor: string;
  greeting: string;
  systemPrompt: string;
  allowedOrigins: string;
  offlineEmailCapture: boolean;
  showBadge: boolean;
};

const area = "w-full rounded-md border border-line bg-card px-3 py-2 text-sm placeholder:text-stone focus:border-ember focus:outline-none";

export function WidgetEditor({ widget, snippet, canEdit, canRemoveBadge }: { widget: WidgetValues; snippet: string; canEdit: boolean; canRemoveBadge: boolean }) {
  const [state, action] = useActionState(updateWidget, undefined);
  const [color, setColor] = useState(widget.primaryColor);
  const [copied, setCopied] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const previewId = `bellhop-preview-${widget.id}`;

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
      window.dispatchEvent(new CustomEvent("bellhop:unmount", { detail: `#${previewId}` }));
    };
  }, [widget.publicKey, previewId]);

  useEffect(() => {
    if (formRef.current) push(formRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [color]);

  function push(form: HTMLFormElement) {
    const f = new FormData(form);
    window.dispatchEvent(
      new CustomEvent("bellhop:config", {
        detail: {
          botName: String(f.get("botName") || "Bellhop"),
          botAvatarUrl: String(f.get("botAvatarUrl") || "") || null,
          primaryColor: String(f.get("primaryColor")),
          greeting: String(f.get("greeting")),
          showBadge: !canRemoveBadge || f.get("showBadge") === "on",
        },
      }),
    );
  }

  return (
    <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]" aria-label={`Widget ${widget.name}`}>
      <div className="space-y-6">
        <div className="rounded-xl border border-line bg-card p-5">
          <h2 className="text-lg">Install</h2>
          <p className="mt-1 text-sm text-stone">Paste this just before the closing &lt;/body&gt; tag on every page.</p>
          <pre className="mt-3 overflow-x-auto rounded-md border border-line bg-paper p-3 text-xs">{snippet}</pre>
          <Button
            type="button"
            variant="ghost"
            className="mt-3"
            onClick={() => navigator.clipboard?.writeText(snippet).then(() => setCopied(true), () => {})}
          >
            {copied ? "Copied" : "Copy snippet"}
          </Button>
        </div>

        <form ref={formRef} action={action} onChange={(e) => push(e.currentTarget)} className="space-y-4 rounded-xl border border-line bg-card p-5">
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
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="showBadge" defaultChecked={widget.showBadge} disabled={!canRemoveBadge} className="mt-0.5 accent-ember" />
              <span>
                Show &ldquo;Powered by Bellhop&rdquo;
                {!canRemoveBadge && <span className="block text-xs text-stone">Always on for Free. Upgrade to Pro to remove it.</span>}
              </span>
            </label>
          </fieldset>
          {canEdit ? <SubmitButton>Save widget</SubmitButton> : <p className="text-xs text-stone">Only admins can change the widget.</p>}
        </form>
      </div>

      <div className="lg:sticky lg:top-6 lg:self-start">
        <h2 className="mb-2 text-sm font-medium text-stone">Live preview</h2>
        <div id={previewId} className="relative h-[640px] overflow-hidden rounded-xl border border-dashed border-line bg-paper" />
        <p className="mt-2 text-xs text-stone">Messages you send here are real and show up in your inbox.</p>
      </div>
    </section>
  );
}
