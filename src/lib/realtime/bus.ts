import { Client } from "pg";
import { db } from "@/lib/db";
import { log as structured } from "@/lib/log";
import { messageSelect, toPublicMessage } from "@/lib/messages";
import { CHANNEL, decodeEnvelope, encodeEnvelope, routeEnvelope, type Envelope } from "./envelope";
import type { ConversationEvent, ConversationSummary, InboxEvent } from "./events";

export type { ConversationEvent, ConversationSummary, InboxEvent, PublicMessage } from "./events";

type Listener<T> = (event: T) => void;

// Fan-out via Postgres LISTEN/NOTIFY: every server publishes to one channel and every server
// listens, so SSE clients on any replica see every event. Each process holds exactly ONE dedicated
// direct connection (DIRECT_DATABASE_URL: LISTEN doesn't survive a transaction-mode pooler) and
// fans events out in memory to all its SSE streams. Publishing is a plain pg_notify through the
// pooled client; the outbox awaits each one, so events from this process stay in order.
type State = {
  listener: Client | null;
  listening: Promise<Client> | null;
  conversations: Map<string, Set<Listener<ConversationEvent>>>;
  workspaces: Map<string, Set<Listener<InboxEvent>>>;
  resets: Set<() => void>;
  workspaceOf: Map<string, string>;
  outbox: Promise<unknown>;
  inbox: Promise<unknown>;
  beats: Set<() => void>;
  beatTimer: ReturnType<typeof setInterval> | null;
};

const g = globalThis as unknown as { ostelRealtime?: State };
const state = (g.ostelRealtime ??= {
  listener: null,
  listening: null,
  conversations: new Map(),
  workspaces: new Map(),
  resets: new Set(),
  workspaceOf: new Map(),
  outbox: Promise.resolve(),
  inbox: Promise.resolve(),
  beats: new Set(),
  beatTimer: null,
});

const log = (where: string, err: unknown) => structured.error(`realtime.${where}`, { error: err instanceof Error ? err.message : String(err) });

/** Direct (non-pooled) URL for the LISTEN connection. */
export const listenUrl = () => process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL;
/** Shows up in pg_stat_activity, one row per server process. */
export const listenerAppName = () => `ostel-listen:${process.env.OSTEL_ROLE ?? "web"}:${process.pid}`;

async function connect() {
  const client = new Client({ connectionString: listenUrl(), application_name: listenerAppName(), keepAlive: true });
  await client.connect();
  return client;
}

/** Live numbers for /api/health and the load tests. */
export function realtimeStats() {
  let conversationListeners = 0;
  let workspaceListeners = 0;
  for (const set of state.conversations.values()) conversationListeners += set.size;
  for (const set of state.workspaces.values()) workspaceListeners += set.size;
  return { listening: !!state.listener, conversationListeners, workspaceListeners, heartbeatStreams: state.beats.size };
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

/** Workspace of a conversation, cached in memory (it never changes). */
export async function workspaceOf(conversationId: string) {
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
  for (const p of payloads) await db.$executeRaw`SELECT pg_notify(${CHANNEL}, ${p})`;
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

export const HEARTBEAT_MS = 25_000;

/**
 * One shared 25s timer for every SSE stream in this process (instead of a timer per stream).
 * Returns an unsubscribe function.
 */
export function onHeartbeat(fn: () => void) {
  state.beats.add(fn);
  state.beatTimer ??= setInterval(() => {
    for (const beat of [...state.beats]) {
      try {
        beat();
      } catch {}
    }
  }, HEARTBEAT_MS);
  return () => {
    state.beats.delete(fn);
    if (!state.beats.size && state.beatTimer) {
      clearInterval(state.beatTimer);
      state.beatTimer = null;
    }
  };
}

const frames = new WeakMap<object, Map<string, Uint8Array>>();
const encoder = new TextEncoder();

/**
 * One SSE frame per event, serialized once: the same event object reaches every stream in this
 * process, so 200 agents cost one JSON.stringify + encode instead of 200.
 */
export function sseFrame(event: { type: string }, id?: string): Uint8Array {
  let byId = frames.get(event);
  if (!byId) frames.set(event, (byId = new Map()));
  const key = id ?? "";
  let frame = byId.get(key);
  if (!frame) {
    frame = encoder.encode(`${id ? `id: ${id}\n` : ""}event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    byId.set(key, frame);
  }
  return frame;
}
