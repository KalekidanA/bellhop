import type { ConversationStatus, MessageSender } from "@/generated/prisma/enums";
import type { Citation } from "@/lib/answer/prompt";

export type PublicMessage = {
  id: string;
  sender: MessageSender;
  content: string;
  citations: Citation[];
  authorName: string | null;
  createdAt: string;
};

export type ConversationEvent =
  | { type: "message"; message: PublicMessage; draftId?: string }
  | { type: "draft"; draftId: string }
  | { type: "delta"; draftId: string; text: string }
  | { type: "draft_discarded"; draftId: string }
  | { type: "status"; status: ConversationStatus };

type Listener = (event: ConversationEvent) => void;

// In-process fan-out. Phase 5 moves publish() onto Postgres LISTEN/NOTIFY for multiple servers.
const g = globalThis as unknown as { bellhopBus?: Map<string, Set<Listener>> };
const listeners = (g.bellhopBus ??= new Map<string, Set<Listener>>());

export function publish(conversationId: string, event: ConversationEvent) {
  for (const fn of listeners.get(conversationId) ?? []) {
    try {
      fn(event);
    } catch {
      // A closed stream must not break the others.
    }
  }
}

export function subscribe(conversationId: string, fn: Listener) {
  let set = listeners.get(conversationId);
  if (!set) listeners.set(conversationId, (set = new Set()));
  set.add(fn);
  return () => {
    set.delete(fn);
    if (!set.size) listeners.delete(conversationId);
  };
}
