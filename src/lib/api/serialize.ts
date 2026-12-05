import type { Conversation, MessageSender } from "@/generated/prisma/client";
import type { Citation } from "@/lib/answer/prompt";

// Public shapes shared by the REST API and event webhooks. Keep them stable: integrations depend on them.

export type ApiConversation = ReturnType<typeof serializeConversation>;
export type ApiMessage = ReturnType<typeof serializeMessage>;

const lower = (s: string) => s.toLowerCase();

export const API_STATUSES = ["ai_handling", "needs_human", "human_handling", "resolved"] as const;
export type ApiStatus = (typeof API_STATUSES)[number];
export const toDbStatus = (s: ApiStatus) => s.toUpperCase() as Conversation["status"];

export function serializeConversation(
  c: Pick<
    Conversation,
    "id" | "status" | "channel" | "visitorId" | "visitorName" | "visitorEmail" | "assignedToId" | "escalationReason" | "pageUrl" | "referrer" | "country" | "createdAt" | "lastMessageAt"
  >,
  appUrl: string,
) {
  return {
    id: c.id,
    status: lower(c.status) as ApiStatus,
    channel: lower(c.channel),
    visitor: { id: c.visitorId, name: c.visitorName, email: c.visitorEmail },
    assignedToId: c.assignedToId,
    escalationReason: c.escalationReason,
    pageUrl: c.pageUrl,
    referrer: c.referrer,
    country: c.country,
    createdAt: c.createdAt.toISOString(),
    lastMessageAt: c.lastMessageAt.toISOString(),
    inboxUrl: `${appUrl}/inbox?c=${c.id}`,
  };
}

export function serializeMessage(m: {
  id: string;
  conversationId: string;
  sender: MessageSender;
  content: string;
  citations: unknown;
  createdAt: Date;
  author?: { name: string | null } | null;
}) {
  return {
    id: m.id,
    conversationId: m.conversationId,
    sender: lower(m.sender) as "visitor" | "ai" | "agent" | "system",
    content: m.content,
    citations: ((m.citations as Citation[] | null) ?? []).map((c) => ({ n: c.n, url: c.url, title: c.title })),
    authorName: m.sender === "AGENT" ? (m.author?.name ?? "Team") : null,
    createdAt: m.createdAt.toISOString(),
  };
}
