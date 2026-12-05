"use server";

import { z } from "zod";
import { getCurrentWorkspace } from "@/lib/auth";
import { isInboxFilter, listConversations, loadConversationDetail } from "@/lib/inbox";
import { listPublicMessages } from "@/lib/answer/service";
import { normalizeLang } from "@/lib/i18n/languages";
import { TranslateError, translateAgentReply, translateConversation } from "@/lib/i18n/translate-service";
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

/** Errors meant for the agent are returned (server action throws are hidden in production). */
async function plainErrors<T>(fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof TranslateError) return { error: e.message };
    throw e;
  }
}

export async function replyAction(conversationId: string, content: string, opts: { translateTo?: string | null; agentLang?: string | null } = {}) {
  const { workspace, user } = await getCurrentWorkspace();
  const text = z.string().trim().min(1).max(4000).parse(content);
  const cid = id.parse(conversationId);
  return plainErrors(async () => {
    const prepared = await translateAgentReply(workspace.id, cid, text, { translateTo: normalizeLang(opts.translateTo), agentLang: normalizeLang(opts.agentLang) });
    await agentReply(workspace.id, user.id, cid, prepared.content, prepared.language ? { language: prepared.language, translations: prepared.translations! } : undefined);
    return { ok: true as const };
  });
}

/** Translations of this chat's messages into the agent's language (cached per message). */
export async function translateAction(conversationId: string, target: string) {
  const { workspace } = await getCurrentWorkspace();
  const lang = normalizeLang(target);
  if (!lang) return { error: "That language isn't supported for translation yet." };
  return plainErrors(async () => ({ translations: await translateConversation(workspace.id, id.parse(conversationId), lang) }));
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
