"use client";

import { useEffect, useRef, useState } from "react";
import type { ConversationStatus } from "@/generated/prisma/enums";
import type { ConversationSummary, PublicMessage } from "@/lib/realtime/events";
import { useInboxEvents, useRealtime } from "@/components/realtime";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui";
import { fillSavedReply, matchSavedReplies, slashQuery } from "@/lib/saved-replies";
import { SHORTCUTS, shortcutFor, stepIndex } from "@/lib/inbox-shortcuts";
import { languageName, normalizeLang } from "@/lib/i18n/languages";
import { assignAction, conversationAction, listAction, openAction, replyAction, translateAction, typingAction } from "./actions";

const AUTO_TRANSLATE = "ostel_autotranslate";

type Filter = "needs_human" | "ai" | "resolved";
type Member = { id: string; name: string };
type Thread = NonNullable<Awaited<ReturnType<typeof openAction>>>;
type Draft = { id: string; text: string };
type SavedReply = { id: string; title: string; content: string };

const FILTERS: { key: Filter; label: string; statuses: ConversationStatus[] }[] = [
  { key: "needs_human", label: "Needs human", statuses: ["NEEDS_HUMAN", "HUMAN_HANDLING"] },
  { key: "ai", label: "AI handling", statuses: ["AI_HANDLING"] },
  { key: "resolved", label: "Resolved", statuses: ["RESOLVED"] },
];

const STATUS: Record<ConversationStatus, { label: string; className: string }> = {
  AI_HANDLING: { label: "AI handling", className: "border-line text-stone" },
  NEEDS_HUMAN: { label: "Needs human", className: "border-amber/50 bg-amber/10 text-ink" },
  HUMAN_HANDLING: { label: "With team", className: "border-ember/40 text-ember-dark" },
  RESOLVED: { label: "Resolved", className: "border-moss/40 bg-moss/5 text-moss" },
};

const visitorLabel = (c: Pick<ConversationSummary, "visitorName" | "visitorEmail" | "visitorId">) =>
  c.visitorName ?? c.visitorEmail ?? `Visitor ${c.visitorId.slice(-4)}`;

function ago(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function StatusPill({ status }: { status: ConversationStatus }) {
  const s = STATUS[status];
  return <span className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] ${s.className}`}>{s.label}</span>;
}

function syncUrl(filter: Filter, mine: boolean, c: string | null) {
  const qs = new URLSearchParams({ f: filter, ...(mine && { mine: "1" }), ...(c && { c }) });
  window.history.replaceState(null, "", `/inbox?${qs}`);
}

export function Inbox(props: {
  me: string;
  initialFilter: Filter;
  initialMine: boolean;
  initialList: ConversationSummary[];
  initialSelected: string | null;
  members: Member[];
  myName: string | null;
  savedReplies: SavedReply[];
}) {
  const { me, members, myName, savedReplies } = props;
  const { setViewing } = useRealtime();
  const [filter, setFilter] = useState(props.initialFilter);
  const [mine, setMine] = useState(props.initialMine);
  const [list, setList] = useState(props.initialList);
  const [selected, setSelected] = useState<string | null>(props.initialSelected);
  const [thread, setThread] = useState<Thread | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [visitorTyping, setVisitorTyping] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastTypingSent = useRef(0);
  const bottom = useRef<HTMLDivElement>(null);
  const replyBox = useRef<HTMLTextAreaElement>(null);
  const [showKeys, setShowKeys] = useState(false);
  const [pick, setPick] = useState(0);
  const [slashOff, setSlashOff] = useState(false);
  // Auto-translate: the agent's language comes from their browser; the choice is remembered on this device.
  const [agentLang, setAgentLang] = useState("en");
  const [autoTranslate, setAutoTranslate] = useState(false);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [translateError, setTranslateError] = useState<string | null>(null);
  const [sendTranslated, setSendTranslated] = useState(true);

  useEffect(() => {
    // Browser-only preferences, read once after hydration.
    /* eslint-disable react-hooks/set-state-in-effect */
    setAgentLang(normalizeLang(navigator.language) ?? "en");
    try {
      setAutoTranslate(localStorage.getItem(AUTO_TRANSLATE) === "on");
    } catch {}
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  const visitorLang = thread?.details.language ?? null;
  const canTranslate = !!visitorLang && visitorLang !== agentLang;
  const translating = canTranslate && autoTranslate;
  const translateKey = translating ? `${thread?.summary.id}:${thread?.messages.length}:${agentLang}` : null;

  useEffect(() => {
    if (!translateKey || !thread) return;
    let stale = false;
    void translateAction(thread.summary.id, agentLang)
      .then((r) => {
        if (stale) return;
        if ("error" in r) setTranslateError(r.error);
        else {
          setTranslateError(null);
          setTranslations((prev) => ({ ...prev, ...r.translations }));
        }
      })
      .catch(() => !stale && setTranslateError("Couldn't translate right now."));
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- translateKey captures what matters
  }, [translateKey]);

  function toggleTranslate() {
    const next = !autoTranslate;
    setAutoTranslate(next);
    setTranslateError(null);
    try {
      localStorage.setItem(AUTO_TRANSLATE, next ? "on" : "off");
    } catch {}
  }

  const matches = (c: ConversationSummary) =>
    FILTERS.find((f) => f.key === filter)!.statuses.includes(c.status) && (!mine || c.assignedToId === me);

  async function refreshList(f = filter, m = mine) {
    setList(await listAction(f, m));
  }

  async function load(id: string) {
    const t = await openAction(id);
    setThread(t);
    setDrafts([]);
    setVisitorTyping(false);
    if (!t) setError("That conversation isn't available.");
  }

  useEffect(() => {
    setViewing(selected);
    return () => setViewing(null);
  }, [selected, setViewing]);

  useEffect(() => {
    if (props.initialSelected) void openAction(props.initialSelected).then(setThread);
  }, [props.initialSelected]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [thread?.messages.length, drafts]);

  useInboxEvents((e) => {
    if (e.type === "ready") {
      // (Re)connected: catch up on anything missed while the stream was down.
      void refreshList();
      if (selected) {
        const lastId = thread?.messages.at(-1)?.id ?? null;
        void openAction(selected, lastId).then((t) =>
          setThread((prev) => (t && prev && lastId ? { ...t, messages: merge(prev.messages, t.messages) } : t)),
        );
      }
      return;
    }
    if (e.type === "summary") {
      const s = e.summary;
      setList((prev) => {
        const rest = prev.filter((c) => c.id !== s.id);
        if (!matches(s)) return rest;
        return [s, ...rest].sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
      });
      if (s.id === selected) setThread((t) => (t ? { ...t, summary: s } : t));
      return;
    }
    if (e.conversationId !== selected) return;
    const ev = e.event;
    if (ev.type === "message") {
      setThread((t) => (t ? { ...t, messages: merge(t.messages, [ev.message]) } : t));
      if (ev.draftId) setDrafts((d) => d.filter((x) => x.id !== ev.draftId));
      if (ev.message.sender === "VISITOR") {
        setVisitorTyping(false);
        if (document.visibilityState === "visible") void conversationAction(e.conversationId, "read");
      }
    } else if (ev.type === "status") setThread((t) => (t ? { ...t, summary: { ...t.summary, status: ev.status } } : t));
    else if (ev.type === "draft") setDrafts((d) => [...d, { id: ev.draftId, text: "" }]);
    else if (ev.type === "delta") setDrafts((d) => d.map((x) => (x.id === ev.draftId ? { ...x, text: x.text + ev.text } : x)));
    else if (ev.type === "draft_discarded") setDrafts((d) => d.filter((x) => x.id !== ev.draftId));
    else if (ev.type === "typing" && ev.from === "visitor") {
      setVisitorTyping(true);
      clearTimeout(typingTimer.current);
      typingTimer.current = setTimeout(() => setVisitorTyping(false), 4000);
    }
  });

  function choose(id: string | null) {
    setSelected(id);
    setShowDetails(false);
    setError(null);
    syncUrl(filter, mine, id);
    if (id) void load(id);
    else setThread(null);
  }

  function changeFilter(f: Filter, m: boolean) {
    setFilter(f);
    setMine(m);
    syncUrl(f, m, selected);
    void refreshList(f, m);
  }

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch {
      toast("That didn't work. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    const text = reply.trim();
    if (!text || !selected) return;
    const translateTo = translating && sendTranslated ? visitorLang : null;
    await run(async () => {
      const r = await replyAction(selected, text, { translateTo, agentLang });
      if ("error" in r) return void toast(r.error);
      setReply("");
    });
  }

  function onType(v: string) {
    setReply(v);
    setPick(0);
    if (!v.startsWith("/")) setSlashOff(false);
    if (selected && v && Date.now() - lastTypingSent.current > 3000) {
      lastTypingSent.current = Date.now();
      void typingAction(selected).catch(() => {});
    }
  }

  const status = thread?.summary.status;
  const query = slashOff ? null : slashQuery(reply);
  const matchesSaved = query === null ? [] : matchSavedReplies(savedReplies, query);
  const picked = Math.min(pick, matchesSaved.length - 1);

  function insertSaved(r: SavedReply) {
    setReply(fillSavedReply(r.content, { visitorName: thread?.summary.visitorName, agentName: myName }));
    replyBox.current?.focus();
  }

  // Keyboard shortcuts (j/k/r/e/a/h/?), ignored while typing.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && showKeys) return setShowKeys(false);
      const t = e.target as HTMLElement | null;
      const inField = !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      const action = shortcutFor({ key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, inField });
      if (!action) return;
      e.preventDefault();
      const cid = thread?.summary.id;
      const st = thread?.summary.status;
      if (action === "help") setShowKeys((v) => !v);
      else if (action === "next" || action === "prev") {
        const i = stepIndex(list.findIndex((c) => c.id === selected), list.length, action === "next" ? 1 : -1);
        if (i >= 0 && list[i]!.id !== selected) choose(list[i]!.id);
      } else if (!cid || busy) return;
      else if (action === "reply") replyBox.current?.focus();
      else if (action === "resolve" && st !== "RESOLVED") void run(() => conversationAction(cid, "resolve"));
      else if (action === "assign_me" && thread?.summary.assignedToId !== me) void run(() => assignAction(cid, me));
      else if (action === "hand_back" && st !== "AI_HANDLING" && st !== "RESOLVED") void run(() => conversationAction(cid, "handback"));
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const empty = { needs_human: "Nobody is waiting. Nice.", ai: "No chats with the AI right now.", resolved: "Nothing resolved yet." }[filter];

  return (
    <div className="-mx-4 -my-6 flex h-[calc(100dvh-3.5rem)] sm:-mx-8 sm:-my-10 md:h-dvh">
      {/* List */}
      <section aria-label="Conversations" className={`${selected ? "hidden md:flex" : "flex"} w-full flex-col border-r border-line md:w-80 md:shrink-0`}>
        <div className="space-y-3 border-b border-line p-4">
          <h1 className="text-2xl">Inbox</h1>
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={filter === f.key}
                onClick={() => changeFilter(f.key, mine)}
                className={`min-h-9 rounded-full border px-3 py-1 text-xs ${filter === f.key ? "border-ink bg-ink text-paper" : "border-line hover:border-stone"}`}
              >
                {f.label}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={mine}
              onClick={() => changeFilter(filter, !mine)}
              className={`min-h-9 rounded-full border px-3 py-1 text-xs ${mine ? "border-ember bg-ember/10 text-ember-dark" : "border-line hover:border-stone"}`}
            >
              Mine
            </button>
          </div>
        </div>
        <ul className="flex-1 overflow-y-auto">
          {list.length === 0 && <li className="p-6 text-center text-sm text-stone">{empty}</li>}
          {list.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => choose(c.id)}
                aria-current={c.id === selected ? "true" : undefined}
                className={`block w-full border-b border-line px-4 py-3 text-left transition-colors ${c.id === selected ? "bg-line/50" : "hover:bg-line/30"}`}
              >
                <span className="flex items-center gap-2">
                  {c.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-ember" aria-label="Unread" />}
                  <span className={`truncate text-sm ${c.unread ? "font-semibold" : "font-medium"}`}>{visitorLabel(c)}</span>
                  <span className="ml-auto shrink-0 text-xs text-stone" suppressHydrationWarning>
                    {ago(c.lastMessageAt)}
                  </span>
                </span>
                <span className="mt-1 flex items-center gap-2">
                  <span className="truncate text-xs text-stone">
                    {c.lastSender === "AGENT" ? "You: " : c.lastSender === "AI" ? "AI: " : ""}
                    {c.preview}
                  </span>
                  <span className="ml-auto">
                    <StatusPill status={c.status} />
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      {/* Thread */}
      <section aria-label="Conversation" className={`${selected && !showDetails ? "flex" : "hidden"} min-w-0 flex-1 flex-col md:flex`}>
        {!thread ? (
          <div className="m-auto max-w-xs p-6 text-center text-sm text-stone">
            {error ?? (selected ? "Loading…" : "Pick a conversation to read and reply.")}
          </div>
        ) : (
          <>
            <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
              <button type="button" onClick={() => choose(null)} className="-ml-2 min-h-11 px-2 text-sm text-stone md:hidden">
                Back
              </button>
              <h2 className="truncate text-lg">{visitorLabel(thread.summary)}</h2>
              <StatusPill status={thread.summary.status} />
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <label className="sr-only" htmlFor="assignee">
                  Assignee
                </label>
                <select
                  id="assignee"
                  value={thread.summary.assignedToId ?? ""}
                  disabled={busy}
                  onChange={(e) => void run(() => assignAction(thread.summary.id, e.target.value || null))}
                  className="rounded-md border border-line bg-card px-2 py-1.5 text-sm"
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id === me ? `${m.name} (you)` : m.name}
                    </option>
                  ))}
                </select>
                {status !== "AI_HANDLING" && status !== "RESOLVED" && (
                  <Button variant="ghost" disabled={busy} onClick={() => void run(() => conversationAction(thread.summary.id, "handback"))}>
                    Hand back to AI
                  </Button>
                )}
                {status === "RESOLVED" ? (
                  <Button variant="ghost" disabled={busy} onClick={() => void run(() => conversationAction(thread.summary.id, "reopen"))}>
                    Reopen
                  </Button>
                ) : (
                  <Button variant="ghost" disabled={busy} onClick={() => void run(() => conversationAction(thread.summary.id, "resolve"))}>
                    Resolve
                  </Button>
                )}
                <Button variant="ghost" className="lg:hidden" onClick={() => setShowDetails(true)}>
                  Details
                </Button>
              </div>
              {canTranslate && (
                <div className="flex w-full flex-wrap items-center gap-2 text-xs text-stone">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoTranslate}
                    onClick={toggleTranslate}
                    className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3 ${autoTranslate ? "border-moss/50 bg-moss/5 text-moss" : "border-line hover:border-stone"}`}
                  >
                    <span aria-hidden="true" className={`h-2 w-2 rounded-full ${autoTranslate ? "bg-moss" : "bg-line"}`} />
                    Auto-translate
                  </button>
                  <span>
                    Visitor writes in {languageName(visitorLang)}
                    {autoTranslate ? `; showing ${languageName(agentLang) ?? "your language"} below each message.` : "."}
                  </span>
                  {translating && translateError && (
                    <span role="alert" className="text-ember-dark">
                      {translateError}
                    </span>
                  )}
                </div>
              )}
            </header>

            <ol className="flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
              {thread.messages.map((m) => (
                <MessageBubble key={m.id} m={m} translation={translating ? translations[m.id] : undefined} />
              ))}
              {drafts.map((d) => (
                <li key={d.id} className="max-w-[80%] rounded-lg border border-dashed border-line bg-card px-3 py-2 text-sm text-stone">
                  <span className="mb-0.5 block text-[11px]">AI is writing…</span>
                  {d.text}
                </li>
              ))}
              {visitorTyping && <li className="text-xs text-stone">Visitor is typing…</li>}
              <div ref={bottom} />
            </ol>

            <form
              className="border-t border-line p-3"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              {error && (
                <p role="alert" className="mb-2 text-sm text-ember-dark">
                  {error}
                </p>
              )}
              {status === "AI_HANDLING" && <p className="mb-2 text-xs text-stone">The AI is answering. Replying takes over the chat.</p>}
              {translating && (
                <label className="mb-2 flex min-h-9 items-center gap-2 text-xs text-stone">
                  <input type="checkbox" checked={sendTranslated} onChange={(e) => setSendTranslated(e.target.checked)} className="h-4 w-4 accent-ember" />
                  Translate my reply into {languageName(visitorLang)} before sending (uses AI, like answers do)
                </label>
              )}
              {query !== null && (
                <div className="mb-2 rounded-md border border-line bg-card text-sm shadow-sm">
                  {matchesSaved.length ? (
                    <ul role="listbox" id="saved-replies" aria-label="Saved replies">
                      {matchesSaved.map((r, i) => (
                        <li key={r.id} role="option" aria-selected={i === picked}>
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => insertSaved(r)}
                            className={`block w-full px-3 py-2 text-left ${i === picked ? "bg-line/60" : "hover:bg-line/30"}`}
                          >
                            <span className="font-medium">{r.title}</span>
                            <span className="block truncate text-xs text-stone">{r.content}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="px-3 py-2 text-xs text-stone">
                      {savedReplies.length ? "No saved reply matches." : "No saved replies yet."}{" "}
                      <a href="/settings#saved-replies" className="underline underline-offset-2">
                        Manage saved replies
                      </a>
                    </p>
                  )}
                </div>
              )}
              <div className="flex items-end gap-2">
                <label htmlFor="reply" className="sr-only">
                  Reply
                </label>
                <textarea
                  id="reply"
                  ref={replyBox}
                  rows={2}
                  value={reply}
                  aria-controls={matchesSaved.length ? "saved-replies" : undefined}
                  onChange={(e) => onType(e.target.value)}
                  onKeyDown={(e) => {
                    if (matchesSaved.length) {
                      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                        e.preventDefault();
                        setPick((picked + (e.key === "ArrowDown" ? 1 : matchesSaved.length - 1)) % matchesSaved.length);
                        return;
                      }
                      if (e.key === "Enter" || e.key === "Tab") {
                        e.preventDefault();
                        insertSaved(matchesSaved[picked]!);
                        return;
                      }
                    }
                    if (e.key === "Escape") {
                      if (query !== null) setSlashOff(true);
                      else e.currentTarget.blur();
                      return;
                    }
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                  placeholder="Write a reply… (type / for saved replies)"
                  className="min-h-11 flex-1 resize-none rounded-md border border-line bg-card px-3 py-2 text-sm focus:border-ember focus:outline-none"
                />
                <Button type="submit" disabled={busy || !reply.trim()}>
                  Send
                </Button>
              </div>
              <p className="mt-1.5 hidden text-[11px] text-stone md:block">
                Press <kbd>?</kbd> for keyboard shortcuts
              </p>
            </form>
          </>
        )}
      </section>

      {showKeys && (
        <div role="dialog" aria-modal="true" aria-labelledby="keys-title" className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-4" onClick={() => setShowKeys(false)}>
          <div className="w-full max-w-xs rounded-xl border border-line bg-paper p-5 shadow-lg" onClick={(e) => e.stopPropagation()}>
            <h2 id="keys-title" className="mb-3 text-lg">
              Keyboard shortcuts
            </h2>
            <dl className="space-y-1.5 text-sm">
              {SHORTCUTS.map((s) => (
                <div key={s.key} className="flex items-center justify-between gap-4">
                  <dt>{s.label}</dt>
                  <dd>
                    <kbd className="rounded border border-line bg-card px-1.5 py-0.5 font-mono text-xs">{s.key}</kbd>
                  </dd>
                </div>
              ))}
              <div className="flex items-center justify-between gap-4">
                <dt>Saved replies (in the reply box)</dt>
                <dd>
                  <kbd className="rounded border border-line bg-card px-1.5 py-0.5 font-mono text-xs">/</kbd>
                </dd>
              </div>
            </dl>
            <button type="button" onClick={() => setShowKeys(false)} className="mt-4 text-sm underline underline-offset-2">
              Close
            </button>
          </div>
        </div>
      )}

      {/* Visitor details */}
      {thread && (
        <aside aria-label="Visitor details" className={`${showDetails ? "block" : "hidden"} w-full overflow-y-auto border-l border-line p-4 lg:block lg:w-72 lg:shrink-0`}>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg">Visitor</h2>
            <button type="button" onClick={() => setShowDetails(false)} className="min-h-11 px-2 text-sm text-stone lg:hidden">
              Close
            </button>
          </div>
          <dl className="space-y-3 text-sm">
            <Detail label="Name" value={thread.summary.visitorName} />
            <Detail label="Email" value={thread.summary.visitorEmail} />
            <Detail label="Page" value={thread.details.pageUrl} link />
            <Detail label="Referrer" value={thread.details.referrer} link />
            <Detail label="Browser" value={thread.details.browser} />
            <Detail label="Country" value={thread.details.country} />
            <Detail label="Language" value={languageName(thread.details.language)} />
            <Detail label="First seen" value={new Date(thread.details.firstSeenAt).toLocaleString()} />
            <Detail label="This chat started" value={new Date(thread.details.startedAt).toLocaleString()} />
            {thread.summary.escalationReason && <Detail label="Escalated because" value={thread.summary.escalationReason.replaceAll("_", " ")} />}
          </dl>
        </aside>
      )}
    </div>
  );
}

function merge(a: PublicMessage[], b: PublicMessage[]) {
  const seen = new Set(a.map((m) => m.id));
  return [...a, ...b.filter((m) => !seen.has(m.id))];
}

function Detail({ label, value, link }: { label: string; value: string | null; link?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-stone">{label}</dt>
      <dd className="break-words" suppressHydrationWarning>
        {!value ? (
          <span className="text-stone">—</span>
        ) : link && /^https?:\/\//.test(value) ? (
          <a href={value} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">
            {value}
          </a>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}

function MessageBubble({ m, translation }: { m: PublicMessage; translation?: string }) {
  if (m.sender === "SYSTEM") return <li className="text-center text-xs text-stone">{m.content}</li>;
  const team = m.sender !== "VISITOR";
  return (
    <li className={`flex ${team ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[80%] rounded-lg px-3 py-2 text-sm ${team ? (m.sender === "AGENT" ? "bg-ink text-paper" : "border border-line bg-card") : "bg-line/60"}`}>
        <span className="mb-0.5 block text-[11px] opacity-70">
          {m.sender === "AGENT" ? m.authorName : m.sender === "AI" ? "AI" : "Visitor"} ·{" "}
          <time dateTime={m.createdAt} suppressHydrationWarning>
            {new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </time>
        </span>
        <span className="whitespace-pre-wrap">{m.content}</span>
        {translation && translation !== m.content && (
          <span className="mt-1.5 block border-t border-current/15 pt-1.5 text-[13px] opacity-80">
            <span className="mb-0.5 block text-[10px] uppercase tracking-wide opacity-70">{m.sender === "AGENT" ? "You wrote" : "Translated"}</span>
            <span className="whitespace-pre-wrap">{translation}</span>
          </span>
        )}
        {m.citations.length > 0 && (
          <span className="mt-1 block text-[11px] opacity-80">
            {m.citations.map((c) => (
              <a key={c.n} href={c.url ?? undefined} target="_blank" rel="noreferrer noopener" className="mr-2 underline">
                [{c.n}] {c.title ?? c.url}
              </a>
            ))}
          </span>
        )}
      </div>
    </li>
  );
}
