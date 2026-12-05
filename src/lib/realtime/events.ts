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
  | { type: "status"; status: ConversationStatus }
  | { type: "typing"; from: "visitor" | "agent"; name?: string | null };

/** One row of the inbox list. Small enough to always fit in a NOTIFY payload. */
export type ConversationSummary = {
  id: string;
  status: ConversationStatus;
  visitorId: string;
  visitorName: string | null;
  visitorEmail: string | null;
  preview: string;
  lastSender: MessageSender | null;
  lastMessageAt: string;
  unread: boolean;
  assignedToId: string | null;
  assignedToName: string | null;
  escalationReason: string | null;
};

export type InboxEvent =
  | { type: "conversation"; conversationId: string; event: ConversationEvent }
  | { type: "summary"; summary: ConversationSummary };
