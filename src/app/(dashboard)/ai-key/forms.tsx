"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/ui";
import { allowsCustomModel, MODEL_CHOICE_NOTE, type ModelOption } from "@/lib/ai/models";
import { askTestQuestion, connectOpenRouter, saveManualKey, testAiConnection, updateAiSettings, type TestAnswerState } from "./actions";

const CAPS = ["5", "10", "25"];

function CapPicker({ initial }: { initial: number | null }) {
  const initialChoice = initial === null ? "none" : CAPS.includes(String(initial)) ? String(initial) : "custom";
  const [choice, setChoice] = useState(initialChoice);
  const option = (value: string, label: string) => (
    <label
      key={value}
      className={`cursor-pointer rounded-md border px-3 py-1.5 text-sm transition-colors ${
        choice === value ? "border-ember bg-ember/5 text-ink" : "border-line bg-card text-stone hover:border-stone"
      }`}
    >
      <input type="radio" name="cap" value={value} checked={choice === value} onChange={() => setChoice(value)} className="sr-only" />
      {label}
    </label>
  );
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Monthly spend cap (optional)</legend>
      <div className="flex flex-wrap gap-2">
        {option("none", "No cap")}
        {CAPS.map((c) => option(c, `$${c}`))}
        {option("custom", "Custom")}
      </div>
      {choice === "custom" && (
        <Field
          label="Custom cap (USD per month)"
          name="customCap"
          type="number"
          min={1}
          max={10000}
          step="0.01"
          defaultValue={initialChoice === "custom" && initial !== null ? initial : ""}
          required
        />
      )}
      <p className="text-xs text-stone">When the cap is reached, AI answers stop and chats go to your team.</p>
    </fieldset>
  );
}

export function OpenRouterConnectForm({ initialCap = null, label = "Connect AI (1-Click Setup)" }: { initialCap?: number | null; label?: string }) {
  const [state, action] = useActionState(connectOpenRouter, undefined);
  return (
    <form action={action} className="space-y-4">
      <FormMessage state={state} />
      <CapPicker initial={initialCap} />
      <SubmitButton pendingText="Opening OpenRouter…">{label}</SubmitButton>
    </form>
  );
}

export function ManualKeyForm() {
  const [state, action] = useActionState(saveManualKey, undefined);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <Field
        label="API key"
        name="apiKey"
        type="password"
        autoComplete="off"
        spellCheck={false}
        required
        placeholder="sk-…, sk-ant-… or sk-or-…"
        hint="We check it with one free call, then store it encrypted. It's never shown again."
      />
      <SubmitButton variant="ghost" pendingText="Checking key…">Verify and save</SubmitButton>
    </form>
  );
}

export function SettingsForm({
  provider,
  models,
  chatModel,
  creditLimit,
  included,
}: {
  provider: "OPENROUTER" | "OPENAI" | "ANTHROPIC";
  models: ModelOption[];
  chatModel: string;
  creditLimit: number | null;
  included?: boolean;
}) {
  const [state, action] = useActionState(updateAiSettings, undefined);
  const known = models.some((m) => m.id === chatModel);
  const allowCustom = allowsCustomModel(provider);
  const [choice, setChoice] = useState(known || !allowCustom ? (known ? chatModel : models[0]!.id) : "custom");
  const current = models.find((m) => m.id === choice);
  return (
    <form action={action} className="space-y-4">
      <FormMessage state={state} />
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">Chat model</span>
        <select
          name="chatModel"
          value={choice}
          onChange={(e) => setChoice(e.target.value)}
          className="w-full rounded-md border border-line bg-card px-3 py-2 text-sm"
        >
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label} · {m.cost}
            </option>
          ))}
          {allowCustom && <option value="custom">Custom model id…</option>}
        </select>
        <span className="block text-xs text-stone" data-testid="model-note">
          {current ? current.note : "Any OpenRouter model id. Check its price on openrouter.ai/models first: some cost far more per chat."}
        </span>
      </label>
      {choice === "custom" && allowCustom && (
        <Field label="OpenRouter model id" name="customModel" defaultValue={known ? "" : chatModel} required placeholder="vendor/model-name" pattern="[a-z0-9][a-z0-9._\-]*/[A-Za-z0-9._:\-]{1,90}" />
      )}
      <p className="text-xs text-stone">
        {MODEL_CHOICE_NOTE}
        {included && " This only changes answers written with your own key; the included AI always uses GPT-4o mini."}
      </p>
      {provider === "OPENROUTER" && <CapPicker initial={creditLimit} />}
      <SubmitButton variant="ghost">Save settings</SubmitButton>
    </form>
  );
}

export function TestConnectionForm() {
  const [state, action] = useActionState(testAiConnection, undefined);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <SubmitButton variant="ghost" pendingText="Testing…">Send a test message</SubmitButton>
    </form>
  );
}

/** Sends one test question as soon as AI is connected and shows the answer. */
export function AutoTestAnswer() {
  const [result, setResult] = useState<TestAnswerState | null>(null);
  const [pending, start] = useTransition();
  const started = useRef(false);
  const run = () => start(async () => setResult(await askTestQuestion()));
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    start(async () => setResult(await askTestQuestion()));
  }, []);
  return (
    <section className="rounded-xl border border-moss/30 bg-moss/5 p-5" data-testid="auto-test" aria-live="polite">
      {pending || !result ? (
        <p className="text-sm">Sending a test question to your AI: “Hi! What can you help me with?”…</p>
      ) : result.answer ? (
        <>
          <h2 className="text-lg text-moss">It works!</h2>
          <p className="mt-1 text-sm text-stone">We asked “Hi! What can you help me with?” and your AI answered:</p>
          <blockquote className="mt-3 rounded-md border border-line bg-card px-3 py-2 text-sm">{result.answer}</blockquote>
          <p className="mt-3 text-sm">
            Next: <a href="/knowledge" className="text-ember underline underline-offset-2">add your website</a> so it can answer questions about your business.
          </p>
        </>
      ) : (
        <>
          <h2 className="text-lg text-ember-dark">Connected, but the test didn&apos;t work</h2>
          <p className="mt-1 text-sm">{result.error}</p>
          <button type="button" onClick={run} className="mt-3 text-sm underline underline-offset-2">
            Try again
          </button>
        </>
      )}
    </section>
  );
}
