"use client";

import { useState } from "react";

type Citation = { n: number; url: string | null; title: string | null };
type Msg = { from: "you" | "ai"; text: string; citations?: Citation[] };
type Demo = { demoId: string; url: string; pages: { url: string; title: string }[]; questionsLeft: number };

const input = "w-full rounded-md border border-line bg-card px-3 py-2.5 text-base placeholder:text-stone focus:border-ember focus:outline-none";
const button = "rounded-md bg-ember px-5 py-2.5 text-sm font-medium text-white hover:bg-ember-dark disabled:opacity-50";

async function post<T>(url: string, body: unknown): Promise<T | { ok: false; code: string; message: string }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return await res.json();
  } catch {
    return { ok: false, code: "error", message: "Can't reach Ostel right now. Please try again." };
  }
}

function Answer({ text, citations = [] }: { text: string; citations?: Citation[] }) {
  const byN = new Map(citations.map((c) => [String(c.n), c]));
  return (
    <>
      {text.split(/\[(\d+)\]/).map((part, i) => {
        const c = i % 2 ? byN.get(part) : undefined;
        if (!(i % 2)) return <span key={i}>{part}</span>;
        return c?.url ? (
          <sup key={i}>
            <a href={c.url} target="_blank" rel="noopener noreferrer" title={c.title ?? c.url} className="px-0.5 font-semibold text-ember">
              {part}
            </a>
          </sup>
        ) : null;
      })}
      {citations.some((c) => c.url) && (
        <span className="mt-2 block space-y-0.5 text-xs">
          {citations
            .filter((c) => c.url)
            .map((c) => (
              <a key={c.n} href={c.url!} target="_blank" rel="noopener noreferrer" className="block truncate text-ember underline-offset-2 hover:underline">
                [{c.n}] {c.title || c.url}
              </a>
            ))}
        </span>
      )}
    </>
  );
}

/** Landing "Try it on your website": up to 5 pages, 5 questions, no signup. */
export function TryDemo({ signupHref }: { signupHref: string }) {
  const [site, setSite] = useState("");
  const [demo, setDemo] = useState<Demo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; signup?: boolean } | null>(null);
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<Msg[]>([]);
  const keepHref = demo ? `${signupHref}${signupHref.includes("?") ? "&" : "?"}site=${encodeURIComponent(demo.url)}` : signupHref;

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await post<Demo & { ok: true }>("/api/demo", { url: site });
    setBusy(false);
    if (!r.ok) return setError({ text: r.message, signup: r.code === "limit" || r.code === "busy" });
    setDemo(r);
    setMessages([]);
  }

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!demo || !q) return;
    setBusy(true);
    setError(null);
    setMessages((m) => [...m, { from: "you", text: q }]);
    setQuestion("");
    const r = await post<{ ok: true; answer: string; citations: Citation[]; questionsLeft: number }>(`/api/demo/${encodeURIComponent(demo.demoId)}/ask`, { question: q });
    setBusy(false);
    if (!r.ok) {
      setError({ text: r.message, signup: r.code === "busy" || r.code === "limit" });
      if (r.code === "limit") setDemo({ ...demo, questionsLeft: 0 });
      return;
    }
    setMessages((m) => [...m, { from: "ai", text: r.answer, citations: r.citations }]);
    setDemo({ ...demo, questionsLeft: r.questionsLeft });
  }

  return (
    <div className="mt-8 rounded-xl border border-line bg-card p-5 sm:p-6" data-testid="try-demo">
      {!demo ? (
        <form onSubmit={start} className="space-y-3">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Your website address</span>
            <span className="flex flex-col gap-3 sm:flex-row">
              <input name="site" value={site} onChange={(e) => setSite(e.target.value)} inputMode="url" autoComplete="url" placeholder="yourbusiness.com" required className={input} />
              <button className={button} disabled={busy}>
                {busy ? "Reading your pages…" : "Try it"}
              </button>
            </span>
          </label>
          <p className="text-xs text-stone">
            {busy ? "This takes about 10–20 seconds." : "We read up to 5 pages of your site. Nothing is saved, and you don't need an account."}
          </p>
        </form>
      ) : (
        <div className="space-y-4">
          <p className="text-sm">
            We read {demo.pages.length} {demo.pages.length === 1 ? "page" : "pages"} of <strong>{new URL(demo.url).hostname}</strong>. Ask a question a customer
            might ask.
          </p>
          <div className="max-h-96 space-y-3 overflow-y-auto" role="log" aria-live="polite">
            {messages.map((m, i) => (
              <div
                key={i}
                className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm ${m.from === "you" ? "ml-auto bg-ember text-white" : "border border-line bg-paper"}`}
              >
                {m.from === "ai" ? <Answer text={m.text} citations={m.citations} /> : m.text}
              </div>
            ))}
            {busy && <div className="w-fit rounded-2xl border border-line bg-paper px-3 py-2 text-sm text-stone">Thinking…</div>}
          </div>
          {demo.questionsLeft > 0 ? (
            <form onSubmit={ask} className="flex flex-col gap-3 sm:flex-row">
              <input
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                maxLength={500}
                placeholder="What are your opening hours?"
                aria-label="Your question"
                className={input}
              />
              <button className={button} disabled={busy || !question.trim()}>
                Ask
              </button>
            </form>
          ) : (
            <p className="text-sm text-stone">That&apos;s all 5 demo questions.</p>
          )}
          <p className="text-xs text-stone" data-testid="questions-left">
            {demo.questionsLeft} of 5 questions left
          </p>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-[#B3401E]">
          {error.text}
        </p>
      )}
      {(demo || error?.signup) && (
        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-5">
          <a href={keepHref} data-cta="keep-demo" className="rounded-md bg-ink px-5 py-2.5 text-sm font-medium text-paper hover:bg-ink/90">
            {demo ? "Sign up and keep this setup" : "Sign up free"}
          </a>
          <span className="text-xs text-stone">Free forever for one website. No card needed.</span>
        </div>
      )}
    </div>
  );
}
