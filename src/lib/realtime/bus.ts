import { Client } from "pg";
import { db } from "@/lib/db";
import { messageSelect, toPublicMessage } from "@/lib/messages";
import { CHANNEL, decodeEnvelope, encodeEnvelope, routeEnvelope, type Envelope } from "./envelope";
import type { ConversationEvent, ConversationSummary, InboxEvent } from "./events";

export type { ConversationEvent, ConversationSummary, InboxEvent, PublicMessage } from "./events";

type Listener<T> = (event: T) => void;

// Fan-out via Postgres LISTEN/NOTIFY: every server publishes to one channel and every server
// listens, so SSE clients on any replica see every event. One connection listens, one publishes
// (a single publisher keeps events from this process in order).
type State = {
  listener: Client | null;
  listening: Promise<Client> | null;
  publisher: Promise<Client> | null;
  conversations: Map<string, Set<Listener<ConversationEvent>>>;
  workspaces: Map<string, Set<Listener<InboxEvent>>>;
  resets: Set<() => void>;
  workspaceOf: Map<string, string>;
  outbox: Promise<unknown>;
  inbox: Promise<unknown>;
};

const g = globalThis as unknown as { bellhopRealtime?: State };
const state = (g.bellhopRealtime ??= {
  listener: null,
  listening: null,
  publisher: null,
  conversations: new Map(),
  workspaces: new Map(),
  resets: new Set(),
  workspaceOf: new Map(),
  outbox: Promise.resolve(),
  inbox: Promise.resolve(),
});

const log = (where: string, err: unknown) => console.error(`[realtime] ${where}:`, err instanceof Error ? err.message : err);

async function connect() {
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  return client;
}

/** Resolves once this process is LISTENing. SSE routes await it before replaying history. */
export function realtimeReady(): Promise<unknown> {
  state.listening ??= (async () => {
    const client = await connect();
    const lost = (err?: unknown) => {
      if (state.listener !== client) return;
      if (err) log("listener lost", err);
      state.listener = null;
      state.listening = null;
      client.removeAllListeners();
      void client.end().catch(() => {});
      // Events may have been missed: streams close, clients reconnect and resume from their last id.
      for (const fn of [...state.resets]) fn();
    };
    client.on("error", lost);
    client.on("end", () => lost(new Error("connection ended")));
    client.on("notification", (msg) => {
      if (msg.channel !== CHANNEL) return;
      state.inbox = state.inbox.then(() => deliver(msg.payload)).catch((e) => log("deliver", e));
    });
    await client.query(`LISTEN ${CHANNEL}`);
    state.listener = client;
    return client;
  })().catch((err) => {
    state.listening = null;
    throw err;
  });
  return state.listening;
}

async function loadMessage(messageId: string) {
  const row = await db.message.findUnique({ where: { id: messageId }, select: messageSelect });
  return row && toPublicMessage(row);
}

async function deliver(payload: string | undefined) {
  const env = decodeEnvelope(payload);
  if (!env) return;
  const routed = await routeEnvelope(env, loadMessage);
  if (!routed) return;
  if (routed.conversationId && routed.conversationEvent) emit(state.conversations.get(routed.conversationId), routed.conversationEvent);
  emit(state.workspaces.get(routed.workspaceId), routed.inboxEvent);
}

function emit<T>(set: Set<Listener<T>> | undefined, event: T) {
  for (const fn of set ?? []) {
    try {
      fn(event);
    } catch {
      // A closed stream must not break the others.
    }
  }
}

async function workspaceOf(conversationId: string) {
  const cached = state.workspaceOf.get(conversationId);
  if (cached) return cached;
  const row = await db.conversation.findUnique({ where: { id: conversationId }, select: { workspaceId: true } });
  if (!row) return null;
  if (state.workspaceOf.size > 5000) state.workspaceOf.clear();
  state.workspaceOf.set(conversationId, row.workspaceId);
  return row.workspaceId;
}

async function notify(env: Envelope) {
  const payloads = encodeEnvelope(env);
  if (!payloads.length) return log("notify", "event too large, dropped");
  state.publisher ??= connect().then((client) => {
    const reset = () => {
      state.publisher = null;
      void client.end().catch(() => {});
    };
    client.on("error", reset);
    return client;
  });
  try {
    const client = await state.publisher;
    for (const p of payloads) await client.query("SELECT pg_notify($1, $2)", [CHANNEL, p]);
  } catch (err) {
    state.publisher = null;
    throw err;
  }
}

function enqueue(task: () => Promise<unknown>) {
  const next = state.outbox.then(task).catch((err) => log("publish", err));
  state.outbox = next;
  return next as Promise<void>;
}

/** Publishes a conversation event to every server. Ordered per process; never throws. */
export function publish(conversationId: string, event: ConversationEvent) {
  return enqueue(async () => {
    const w = await workspaceOf(conversationId);
    if (w) await notify({ w, c: conversationId, e: event });
  });
}

export function publishSummary(workspaceId: string, summary: ConversationSummary) {
  return enqueue(() => notify({ w: workspaceId, s: summary }));
}

function add<T>(map: Map<string, Set<Listener<T>>>, key: string, fn: Listener<T>, onReset?: () => void) {
  let set = map.get(key);
  if (!set) map.set(key, (set = new Set()));
  set.add(fn);
  if (onReset) state.resets.add(onReset);
  void realtimeReady().catch((err) => log("listen", err));
  return () => {
    set.delete(fn);
    if (!set.size) map.delete(key);
    if (onReset) state.resets.delete(onReset);
  };
}

/** Live events for one conversation (widget SSE). `onReset` runs if the LISTEN connection drops. */
export const subscribe = (conversationId: string, fn: Listener<ConversationEvent>, onReset?: () => void) =>
  add(state.conversations, conversationId, fn, onReset);

/** Every conversation event plus list summaries for a workspace (inbox SSE). */
export const subscribeWorkspace = (workspaceId: string, fn: Listener<InboxEvent>, onReset?: () => void) =>
  add(state.workspaces, workspaceId, fn, onReset);
