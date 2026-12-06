// Event webhook types (client-safe: no Node imports).
export const EVENT_TYPES = ["conversation.created", "conversation.needs_human", "message.created", "conversation.resolved"] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export const isEventType = (t: string): t is EventType => (EVENT_TYPES as readonly string[]).includes(t);

export const EVENT_LABEL: Record<EventType, string> = {
  "conversation.created": "A new chat starts",
  "conversation.needs_human": "A chat needs a human",
  "message.created": "Any new message (visitor, AI or team)",
  "conversation.resolved": "A chat is resolved",
};
