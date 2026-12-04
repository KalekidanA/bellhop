"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import type { ConversationEvent, PublicMessage } from "@/lib/realtime/events";
import { devAgentAction } from "./actions";

type Draft = { id: string; text: string };

export function DevChat({ publicKey }: { publicKey: string }) {
  const [visitorId] = useState(() => `v_dev_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<PublicMessage[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [status, setStatus] = useState("—");
  const [text, setText] = useState("");
  const [agentText, setAgentText] = useState("");
  const lastId = useRef<string | null>(null);

  useEffect(() => {
    if (!conversationId) return;
    const qs = new URLSearchParams({ visitorId, ...(lastId.current && { after: lastId.current }) });
    const es = new EventSource(`/api/public/widget/${publicKey}/conversations/${conversationId}/stream?${qs}`);
    const on = (type: string, fn: (e: ConversationEvent & { status?: string }) => void) =>
      es.addEventListener(type, (ev) => fn(JSON.parse((ev as MessageEvent).data)));
    on("ready", (e) => setStatus(e.status ?? "—"));
    on("status", (e) => e.type === "status" && setStatus(e.status));
    on("draft", (e) => e.type === "draft" && setDrafts((d) => [...d, { id: e.draftId, text: "" }]));
    on("delta", (e) => e.type === "delta" && setDrafts((d) => d.map((x) => (x.id === e.draftId ? { ...x, text: x.text + e.text } : x))));
    on("draft_discarded", (e) => e.type === "draft_discarded" && setDrafts((d) => d.filter((x) => x.id !== e.draftId)));
    on("message", (e) => {
      if (e.type !== "message") return;
      lastId.current = e.message.id;
      setMessages((m) => (m.some((x) => x.id === e.message.id) ? m : [...m, e.message]));
      if (e.draftId) setDrafts((d) => d.filter((x) => x.id !== e.draftId));
    });
    return () => es.close();
  }, [conversationId, publicKey, visitorId]);

  async function send(content: string, requestHuman = false) {
    const res = await fetch(`/api/public/widget/${publicKey}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitorId, conversationId, content, requestHuman, pageUrl: location.href }),
    });
    const data = await res.json();
    if (res.ok) setConversationId(data.conversationId);
  }

  return (
    <div className="grid gap-6 md:grid-cols-[2fr_1fr]">
      <section className="rounded-xl border border-line bg-card p-4">
        <p className="text-xs text-stone">
          Status: <span data-testid="status">{status}</span>
        </p>
        <ol className="mt-3 space-y-2" data-testid="thread">
          {messages.map((m) => (
            <li key={m.id} className="text-sm" data-sender={m.sender}>
              <strong>{m.sender === "AGENT" ? m.authorName : m.sender}:</strong> {m.content}
              {m.citations.map((c) => (
                <a key={c.n} href={c.url ?? undefined} className="ml-1 text-ember underline">
                  [{c.n}] {c.title}
                </a>
              ))}
            </li>
          ))}
          {drafts.map((d) => (
            <li key={d.id} className="text-sm text-stone" data-testid="draft">
              <strong>AI:</strong> {d.text}…
            </li>
          ))}
        </ol>
        <form
          className="mt-4 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) void send(text);
            setText("");
          }}
        >
          <input aria-label="Visitor message" className="flex-1 rounded-md border border-line px-3 py-2 text-sm" value={text} onChange={(e) => setText(e.target.value)} />
          <Button type="submit">Send</Button>
          <Button type="button" variant="ghost" onClick={() => void send("Talk to a human", true)}>
            Talk to a human
          </Button>
        </form>
      </section>
      <section className="space-y-2 rounded-xl border border-line bg-card p-4">
        <h2 className="text-sm font-medium">Agent</h2>
        <input aria-label="Agent reply" className="w-full rounded-md border border-line px-3 py-2 text-sm" value={agentText} onChange={(e) => setAgentText(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={!conversationId} onClick={() => conversationId && void devAgentAction(conversationId, "reply", agentText).then(() => setAgentText(""))}>
            Agent reply
          </Button>
          <Button type="button" variant="ghost" disabled={!conversationId} onClick={() => conversationId && void devAgentAction(conversationId, "handback")}>
            Hand back to AI
          </Button>
          <Button type="button" variant="ghost" disabled={!conversationId} onClick={() => conversationId && void devAgentAction(conversationId, "resolve")}>
            Resolve
          </Button>
        </div>
      </section>
    </div>
  );
}
