"use server";

import { z } from "zod";
import { getCurrentWorkspace } from "@/lib/auth";
import { isInboxFilter, listConversations, loadConversationDetail } from "@/lib/inbox";
import { listPublicMessages } from "@/lib/answer/service";
import {
  agentReply,
  agentTyping,
  assignConversation,
  handBackToAi,
  markRead,
  reopenConversation,
  resolveConversation,
} from "@/lib/conversations";

const id = z.string().min(1).max(40);

export async function listAction(filter: string, mine: boolean) {
  const { workspace, user } = await getCurrentWorkspace();
  if (!isInboxFilter(filter)) throw new Error("Unknown filter.");
  return listConversations(workspace.id, filter, mine ? user.id : null);
}

export async function openAction(conversationId: string, afterId?: string | null) {
  const { workspace } = await getCurrentWorkspace();
  const detail = await loadConversationDetail(workspace.id, id.parse(conversationId));
  if (!detail) return null;
  const messages = await listPublicMessages(detail.summary.id, afterId ?? null);
  await markRead(workspace.id, detail.summary.id);
  return { ...detail, messages };
}

export async function replyAction(conversationId: string, content: string) {
  const { workspace, user } = await getCurrentWorkspace();
  const text = z.string().trim().min(1).max(4000).parse(content);
  await agentReply(workspace.id, user.id, id.parse(conversationId), text);
}

export async function conversationAction(conversationId: string, action: "resolve" | "reopen" | "handback" | "read") {
  const { workspace } = await getCurrentWorkspace();
  const cid = id.parse(conversationId);
  if (action === "resolve") await resolveConversation(workspace.id, cid);
  else if (action === "reopen") await reopenConversation(workspace.id, cid);
  else if (action === "handback") await handBackToAi(workspace.id, cid);
  else if (action === "read") await markRead(workspace.id, cid);
  else throw new Error("Unknown action.");
}

export async function assignAction(conversationId: string, userId: string | null) {
  const { workspace } = await getCurrentWorkspace();
  await assignConversation(workspace.id, id.parse(conversationId), userId ? id.parse(userId) : null);
}

export async function typingAction(conversationId: string) {
  const { workspace, user } = await getCurrentWorkspace();
  await agentTyping(workspace.id, id.parse(conversationId), user.name ?? null);
}
