import "server-only";
import { db } from "@/lib/db";
import { afterTeamMessage } from "@/lib/email-channel";
import { publish } from "@/lib/realtime/bus";
import { toPublicMessage } from "@/lib/messages";
import { publishConversationSummary } from "@/lib/inbox";
import { emitConversationEvent, emitMessageEvent } from "@/lib/api/events";
import type { Prisma } from "@/generated/prisma/client";
import { systemNote } from "@/lib/i18n/notes";

// Team-side actions used by the inbox. Each checks the conversation belongs to the workspace.

async function owned(workspaceId: string, conversationId: string) {
  const convo = await db.conversation.findFirst({ where: { id: conversationId, workspaceId } });
  if (!convo) throw new Error("Conversation not found.");
  return convo;
}

async function setStatus(conversationId: string, data: Prisma.ConversationUpdateInput, note?: string) {
  const convo = await db.conversation.update({ where: { id: conversationId }, data });
  void publish(conversationId, { type: "status", status: convo.status });
  if (note) {
    const row = await db.message.create({
      data: { conversationId, sender: "SYSTEM", content: note },
      include: { author: { select: { name: true } } },
    });
    void publish(conversationId, { type: "message", message: toPublicMessage(row) });
  }
  await publishConversationSummary(conversationId);
}

/** An agent reply takes the conversation from the AI until it's resolved or handed back. */
export async function agentReply(
  workspaceId: string,
  userId: string,
  conversationId: string,
  content: string,
  translated?: { language: string; translations: Record<string, string> },
) {
  const convo = await owned(workspaceId, conversationId);
  const row = await db.message.create({
    data: { conversationId, sender: "AGENT", authorId: userId, content, ...(translated && { language: translated.language, translations: translated.translations }) },
    include: { author: { select: { name: true } } },
  });
  await db.conversation.update({
    where: { id: conversationId },
    data: { status: "HUMAN_HANDLING", assignedToId: convo.assignedToId ?? userId, unreadForTeam: false, lastMessageAt: new Date() },
  });
  void publish(conversationId, { type: "message", message: toPublicMessage(row) });
  if (convo.status !== "HUMAN_HANDLING") void publish(conversationId, { type: "status", status: "HUMAN_HANDLING" });
  await publishConversationSummary(conversationId);
  await afterTeamMessage(conversationId, row.id);
  await emitMessageEvent(workspaceId, row.id);
  return toPublicMessage(row);
}

export async function handBackToAi(workspaceId: string, conversationId: string) {
  const convo = await owned(workspaceId, conversationId);
  await setStatus(conversationId, { status: "AI_HANDLING", escalationReason: null }, systemNote("handback", convo.visitorLanguage));
}

export async function resolveConversation(workspaceId: string, conversationId: string) {
  const convo = await owned(workspaceId, conversationId);
  if (convo.status === "RESOLVED") return;
  await setStatus(conversationId, { status: "RESOLVED", unreadForTeam: false });
  await emitConversationEvent(workspaceId, conversationId, "conversation.resolved");
}

/** Reopens a resolved conversation for the team (no alerts: someone is already looking at it). */
export async function reopenConversation(workspaceId: string, conversationId: string) {
  const convo = await owned(workspaceId, conversationId);
  if (convo.status !== "RESOLVED") return;
  await setStatus(conversationId, { status: convo.assignedToId ? "HUMAN_HANDLING" : "NEEDS_HUMAN" });
}

/** Assigns to a workspace member, or unassigns with null. */
export async function assignConversation(workspaceId: string, conversationId: string, userId: string | null) {
  await owned(workspaceId, conversationId);
  if (userId) {
    const member = await db.membership.findUnique({ where: { userId_workspaceId: { userId, workspaceId } } });
    if (!member) throw new Error("That person isn't on this team.");
  }
  await db.conversation.update({ where: { id: conversationId }, data: { assignedToId: userId } });
  await publishConversationSummary(conversationId);
}

export async function markRead(workspaceId: string, conversationId: string) {
  const { count } = await db.conversation.updateMany({ where: { id: conversationId, workspaceId, unreadForTeam: true }, data: { unreadForTeam: false } });
  if (count) await publishConversationSummary(conversationId);
}

export async function agentTyping(workspaceId: string, conversationId: string, name: string | null) {
  await owned(workspaceId, conversationId);
  void publish(conversationId, { type: "typing", from: "agent", name });
}
