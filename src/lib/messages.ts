import type { Prisma } from "@/generated/prisma/client";
import type { Citation } from "@/lib/answer/prompt";
import type { PublicMessage } from "@/lib/realtime/events";

export const messageSelect = {
  id: true,
  sender: true,
  content: true,
  citations: true,
  createdAt: true,
  author: { select: { name: true } },
} as const satisfies Prisma.MessageSelect;

type MessageRow = Prisma.MessageGetPayload<{ select: typeof messageSelect }>;

export const toPublicMessage = (m: MessageRow): PublicMessage => ({
  id: m.id,
  sender: m.sender,
  content: m.content,
  citations: (m.citations as Citation[] | null) ?? [],
  authorName: m.sender === "AGENT" ? (m.author?.name ?? "Team") : null,
  createdAt: m.createdAt.toISOString(),
});
