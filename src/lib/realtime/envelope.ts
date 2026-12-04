import type { ConversationEvent, ConversationSummary, InboxEvent } from "./events";

// Wire format on the Postgres channel. NOTIFY payloads must stay under 8000 bytes, so a message
// event that's too big travels as a reference ({ref}) and the receiver loads it from the DB.
export const CHANNEL = "bellhop_events";
export const MAX_PAYLOAD_BYTES = 7900;

export type Envelope =
  | { w: string; c: string; e: ConversationEvent }
  | { w: string; c: string; ref: { messageId: string; draftId?: string } }
  | { w: string; s: ConversationSummary };

const size = (s: string) => Buffer.byteLength(s, "utf8");

/** Payloads to NOTIFY, in order. Empty when the event can't be sent (logged by the caller). */
export function encodeEnvelope(env: Envelope): string[] {
  const json = JSON.stringify(env);
  if (size(json) <= MAX_PAYLOAD_BYTES) return [json];
  if (!("e" in env)) return [];
  if (env.e.type === "message") {
    const ref = { messageId: env.e.message.id, ...(env.e.draftId && { draftId: env.e.draftId }) };
    return [JSON.stringify({ w: env.w, c: env.c, ref })];
  }
  if (env.e.type === "delta") return splitDelta(env.w, env.c, env.e);
  return [];
}

/** Splits a delta whose text would overflow a payload into several that fit. */
export function splitDelta(w: string, c: string, e: Extract<ConversationEvent, { type: "delta" }>): string[] {
  const parts: string[] = [];
  const chars = Array.from(e.text);
  let start = 0;
  while (start < chars.length) {
    let n = Math.min(chars.length - start, 2000);
    let json = "";
    for (; n > 0; n = Math.floor(n / 2)) {
      json = JSON.stringify({ w, c, e: { ...e, text: chars.slice(start, start + n).join("") } });
      if (size(json) <= MAX_PAYLOAD_BYTES) break;
    }
    parts.push(json);
    start += n;
  }
  return parts;
}

const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const EVENT_TYPES = new Set(["message", "draft", "delta", "draft_discarded", "status", "typing"]);

/** Parses a NOTIFY payload. Anything malformed (or from another app on the channel) is null. */
export function decodeEnvelope(payload: string | undefined): Envelope | null {
  if (!payload) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!isObj(raw) || !isStr(raw.w)) return null;
  if (isObj(raw.s)) return isStr(raw.s.id) ? { w: raw.w, s: raw.s as ConversationSummary } : null;
  if (!isStr(raw.c)) return null;
  if (isObj(raw.ref)) {
    if (!isStr(raw.ref.messageId)) return null;
    const draftId = isStr(raw.ref.draftId) ? raw.ref.draftId : undefined;
    return { w: raw.w, c: raw.c, ref: { messageId: raw.ref.messageId, ...(draftId && { draftId }) } };
  }
  if (isObj(raw.e) && typeof raw.e.type === "string" && EVENT_TYPES.has(raw.e.type)) {
    if (raw.e.type === "message" && !(isObj(raw.e.message) && isStr(raw.e.message.id))) return null;
    return { w: raw.w, c: raw.c, e: raw.e as ConversationEvent };
  }
  return null;
}

export type Routed = { workspaceId: string; conversationId?: string; conversationEvent?: ConversationEvent; inboxEvent: InboxEvent };

/** Turns a decoded envelope into what the conversation and workspace listeners receive. */
export async function routeEnvelope(
  env: Envelope,
  loadMessage: (messageId: string) => Promise<Extract<ConversationEvent, { type: "message" }>["message"] | null>,
): Promise<Routed | null> {
  if ("s" in env) return { workspaceId: env.w, inboxEvent: { type: "summary", summary: env.s } };
  let event: ConversationEvent;
  if ("ref" in env) {
    const message = await loadMessage(env.ref.messageId);
    if (!message) return null;
    event = { type: "message", message, ...(env.ref.draftId && { draftId: env.ref.draftId }) };
  } else event = env.e;
  return {
    workspaceId: env.w,
    conversationId: env.c,
    conversationEvent: event,
    inboxEvent: { type: "conversation", conversationId: env.c, event },
  };
}
