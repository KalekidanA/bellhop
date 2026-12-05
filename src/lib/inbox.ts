import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import type { ConversationStatus } from "@/generated/prisma/enums";
import { publishSummary, type ConversationSummary } from "@/lib/realtime/bus";

export const INBOX_FILTERS = {
  needs_human: ["NEEDS_HUMAN", "HUMAN_HANDLING"],
  ai: ["AI_HANDLING"],
  resolved: ["RESOLVED"],
} as const satisfies Record<string, ConversationStatus[]>;

export type InboxFilter = keyof typeof INBOX_FILTERS;
export const isInboxFilter = (v: unknown): v is InboxFilter => typeof v === "string" && v in INBOX_FILTERS;

const summarySelect = {
  id: true,
  status: true,
  visitorId: true,
  visitorName: true,
  visitorEmail: true,
  lastMessageAt: true,
  unreadForTeam: true,
  assignedToId: true,
  escalationReason: true,
  assignedTo: { select: { name: true, email: true } },
  messages: { orderBy: { createdAt: "desc" }, take: 1, select: { content: true, sender: true } },
} as const satisfies Prisma.ConversationSelect;

type SummaryRow = Prisma.ConversationGetPayload<{ select: typeof summarySelect }>;

const toSummary = (c: SummaryRow): ConversationSummary => ({
  id: c.id,
  status: c.status,
  visitorId: c.visitorId,
  visitorName: c.visitorName,
  visitorEmail: c.visitorEmail,
  preview: c.messages[0]?.content.slice(0, 140) ?? "",
  lastSender: c.messages[0]?.sender ?? null,
  lastMessageAt: c.lastMessageAt.toISOString(),
  unread: c.unreadForTeam,
  assignedToId: c.assignedToId,
  assignedToName: c.assignedTo ? (c.assignedTo.name ?? c.assignedTo.email) : null,
  escalationReason: c.escalationReason,
});

export async function listConversations(workspaceId: string, filter: InboxFilter, mineUserId?: string | null) {
  const rows = await db.conversation.findMany({
    where: { workspaceId, status: { in: [...INBOX_FILTERS[filter]] }, ...(mineUserId && { assignedToId: mineUserId }) },
    orderBy: { lastMessageAt: "desc" },
    take: 100,
    select: summarySelect,
  });
  return rows.map(toSummary);
}

export async function countNeedsHuman(workspaceId: string) {
  return db.conversation.count({ where: { workspaceId, status: "NEEDS_HUMAN" } });
}

/** Re-reads a conversation's list row and sends it to every open inbox. Never throws. */
export async function publishConversationSummary(conversationId: string) {
  try {
    const row = await db.conversation.findUnique({ where: { id: conversationId }, select: { ...summarySelect, workspaceId: true } });
    if (row) await publishSummary(row.workspaceId, toSummary(row));
  } catch (err) {
    console.error("[inbox] summary:", err instanceof Error ? err.message : err);
  }
}

export async function loadConversationDetail(workspaceId: string, conversationId: string) {
  const c = await db.conversation.findFirst({
    where: { id: conversationId, workspaceId },
    select: {
      ...summarySelect,
      pageUrl: true,
      referrer: true,
      userAgent: true,
      country: true,
      visitorLanguage: true,
      createdAt: true,
      widget: { select: { name: true } },
    },
  });
  if (!c) return null;
  const firstSeen = await db.conversation.findFirst({
    where: { workspaceId, visitorId: c.visitorId },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  return {
    summary: toSummary(c),
    details: {
      pageUrl: c.pageUrl,
      referrer: c.referrer,
      browser: describeBrowser(c.userAgent),
      country: c.country,
      language: c.visitorLanguage,
      startedAt: c.createdAt.toISOString(),
      firstSeenAt: (firstSeen?.createdAt ?? c.createdAt).toISOString(),
      widgetName: c.widget?.name ?? null,
    },
  };
}

export type ConversationDetail = NonNullable<Awaited<ReturnType<typeof loadConversationDetail>>>;

export function describeBrowser(ua: string | null) {
  if (!ua) return null;
  const browser =
    /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" :
    /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  const os =
    /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" :
    /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : null;
  return [browser, os].filter(Boolean).join(" on ") || ua.slice(0, 80);
}

const ONLINE_MS = 60_000;

export async function teamOnline(workspaceId: string) {
  const n = await db.membership.count({ where: { workspaceId, lastSeenAt: { gt: new Date(Date.now() - ONLINE_MS) } } });
  return n > 0;
}
