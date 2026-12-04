import "server-only";
import { db } from "@/lib/db";
import { publish } from "@/lib/realtime/bus";
import { toPublicMessage } from "@/lib/answer/service";

// Team-side actions. Phase 5's inbox calls these; each checks the conversation belongs to the workspace.

async function owned(workspaceId: string, conversationId: string) {
  const convo = await db.conversation.findFirst({ where: { id: conversationId, workspaceId } });
  if (!convo) throw new Error("Conversation not found.");
  return convo;
}

async function setStatus(conversationId: string, data: Parameters<typeof db.conversation.update>[0]["data"], note?: string) {
  const convo = await db.conversation.update({ where: { id: conversationId }, data });
  publish(conversationId, { type: "status", status: convo.status });
  if (note) {
    const row = await db.message.create({
      data: { conversationId, sender: "SYSTEM", content: note },
      include: { author: { select: { name: true } } },
    });
    publish(conversationId, { type: "message", message: toPublicMessage(row) });
  }
}

/** An agent reply takes the conversation from the AI until it's resolved or handed back. */
export async function agentReply(workspaceId: string, userId: string, conversationId: string, content: string) {
  const convo = await owned(workspaceId, conversationId);
  const row = await db.message.create({
    data: { conversationId, sender: "AGENT", authorId: userId, content },
    include: { author: { select: { name: true } } },
  });
  await db.conversation.update({
    where: { id: conversationId },
    data: { status: "HUMAN_HANDLING", assignedToId: convo.assignedToId ?? userId, unreadForTeam: false, lastMessageAt: new Date() },
  });
  publish(conversationId, { type: "message", message: toPublicMessage(row) });
  if (convo.status !== "HUMAN_HANDLING") publish(conversationId, { type: "status", status: "HUMAN_HANDLING" });
}

export async function handBackToAi(workspaceId: string, conversationId: string) {
  await owned(workspaceId, conversationId);
  await setStatus(conversationId, { status: "AI_HANDLING", escalationReason: null }, "You're chatting with our assistant again.");
}

export async function resolveConversation(workspaceId: string, conversationId: string) {
  await owned(workspaceId, conversationId);
  await setStatus(conversationId, { status: "RESOLVED", unreadForTeam: false });
}
