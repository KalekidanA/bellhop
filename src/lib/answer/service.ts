import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { chat } from "@/lib/ai/provider";
import { AiUnavailableError, clearAiError, loadProviderCredential, recordAiError } from "@/lib/ai/credentials";
import { retrieve } from "@/lib/knowledge/retrieve";
import { notifyEscalation } from "@/lib/alerts";
import { publish, type PublicMessage } from "@/lib/realtime/bus";
import type { Prisma } from "@/generated/prisma/client";
import { buildMessages, buildSystemPrompt, type Citation } from "./prompt";
import { aiMayAnswer, isHumanRequest, type EscalationReason } from "./rules";
import { consumeAnswer } from "./stream";

const HANDOFF_NOTE = "I've asked someone from the team to join. They'll reply right here.";
const FALLBACK_NOTE = "Sorry, I can't answer that right now. I've passed your message to the team and someone will reply here soon.";
const ANSWER_TIMEOUT_MS = 90_000;

const messageSelect = {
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

export async function listPublicMessages(conversationId: string, afterId?: string | null) {
  const after = afterId ? await db.message.findFirst({ where: { id: afterId, conversationId }, select: { createdAt: true } }) : null;
  const rows = await db.message.findMany({
    where: { conversationId, ...(after && { createdAt: { gt: after.createdAt } }) },
    orderBy: { createdAt: "asc" },
    select: messageSelect,
    take: 200,
  });
  return rows.map(toPublicMessage);
}

async function addMessage(conversationId: string, data: Omit<Prisma.MessageUncheckedCreateInput, "conversationId">, draftId?: string) {
  const row = await db.message.create({ data: { conversationId, ...data }, select: messageSelect });
  const message = toPublicMessage(row);
  publish(conversationId, { type: "message", message, draftId });
  return message;
}

/** Moves an AI-owned conversation to NEEDS_HUMAN once; alerts fire only on that transition. */
export async function escalate(conversationId: string, reason: EscalationReason, note = HANDOFF_NOTE) {
  const { count } = await db.conversation.updateMany({
    where: { id: conversationId, status: { in: ["AI_HANDLING", "RESOLVED"] } },
    data: { status: "NEEDS_HUMAN", escalationReason: reason, unreadForTeam: true },
  });
  if (!count) return false;
  publish(conversationId, { type: "status", status: "NEEDS_HUMAN" });
  await addMessage(conversationId, { sender: "SYSTEM", content: note });
  await notifyEscalation({ id: conversationId }, reason);
  return true;
}

export type VisitorInput = {
  visitorId: string;
  conversationId?: string | null;
  content: string;
  requestHuman?: boolean;
  visitorName?: string | null;
  visitorEmail?: string | null;
  pageUrl?: string | null;
  referrer?: string | null;
  userAgent?: string | null;
  country?: string | null;
};

/** Saves a visitor message. Returns whether the AI should now answer (call generateReply after responding). */
export async function postVisitorMessage(widget: { id: string; workspaceId: string }, input: VisitorInput) {
  const existing = input.conversationId
    ? await db.conversation.findFirst({ where: { id: input.conversationId, workspaceId: widget.workspaceId, visitorId: input.visitorId } })
    : null;
  const visitor = {
    ...(input.visitorName && { visitorName: input.visitorName }),
    ...(input.visitorEmail && { visitorEmail: input.visitorEmail }),
  };
  const conversation = existing
    ? await db.conversation.update({
        where: { id: existing.id },
        data: {
          ...visitor,
          lastMessageAt: new Date(),
          unreadForTeam: true,
          ...(existing.status === "RESOLVED" && { status: "AI_HANDLING", escalationReason: null }),
        },
      })
    : await db.conversation.create({
        data: {
          workspaceId: widget.workspaceId,
          widgetId: widget.id,
          visitorId: input.visitorId,
          ...visitor,
          pageUrl: input.pageUrl,
          referrer: input.referrer,
          userAgent: input.userAgent,
          country: input.country,
          unreadForTeam: true,
        },
      });
  if (existing?.status === "RESOLVED") publish(conversation.id, { type: "status", status: "AI_HANDLING" });

  const message = await addMessage(conversation.id, { sender: "VISITOR", content: input.content });

  if (input.requestHuman || isHumanRequest(input.content)) {
    await escalate(conversation.id, "visitor_request");
    return { conversationId: conversation.id, message, aiWillAnswer: false };
  }
  return { conversationId: conversation.id, message, aiWillAnswer: aiMayAnswer(conversation.status) };
}

// One answer at a time per conversation, so quick double messages don't race.
const g = globalThis as unknown as { bellhopAnswering?: Map<string, Promise<void>> };
const answering = (g.bellhopAnswering ??= new Map<string, Promise<void>>());

export function generateReply(conversationId: string) {
  const prev = answering.get(conversationId) ?? Promise.resolve();
  const next = prev.then(() => answer(conversationId)).catch((err) => console.error("[answer]", err instanceof Error ? err.message : err));
  answering.set(conversationId, next);
  void next.finally(() => answering.get(conversationId) === next && answering.delete(conversationId));
  return next;
}

async function answer(conversationId: string) {
  const convo = await db.conversation.findUnique({ where: { id: conversationId }, include: { widget: true } });
  if (!convo || !aiMayAnswer(convo.status)) return;
  const history = (await db.message.findMany({ where: { conversationId }, orderBy: { createdAt: "desc" }, take: 13 })).reverse();
  if (history.at(-1)?.sender !== "VISITOR") return; // Already answered by an earlier queued run.

  const trailing: string[] = [];
  for (let i = history.length - 1; i >= 0 && history[i]!.sender === "VISITOR"; i--) trailing.unshift(history[i]!.content);
  const question = trailing.join("\n");

  let cred;
  try {
    cred = await loadProviderCredential(convo.workspaceId);
  } catch (err) {
    if (err instanceof AiUnavailableError) return void (await escalate(conversationId, err.reason, FALLBACK_NOTE));
    throw err;
  }

  const { chunks } = await retrieve(convo.workspaceId, question);
  const system = buildSystemPrompt({ botName: convo.widget?.botName ?? "Bellhop", chunks, widgetPrompt: convo.widget?.systemPrompt });
  const draftId = randomUUID();
  publish(conversationId, { type: "draft", draftId });

  let result;
  try {
    const events = chat(cred, { system, messages: buildMessages(history), maxTokens: 1024, signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS) });
    result = await consumeAnswer(events, chunks, (text) => publish(conversationId, { type: "delta", draftId, text }));
  } catch (err) {
    publish(conversationId, { type: "draft_discarded", draftId });
    await recordAiError(convo.workspaceId, err);
    await escalate(conversationId, "ai_error", FALLBACK_NOTE);
    return;
  }

  // An agent may have taken over while the model was writing.
  const now = await db.conversation.findUnique({ where: { id: conversationId }, select: { status: true } });
  if (!now || !aiMayAnswer(now.status)) return publish(conversationId, { type: "draft_discarded", draftId });

  if (!result.text) {
    publish(conversationId, { type: "draft_discarded", draftId });
    await escalate(conversationId, result.escalation ?? "ai_error", FALLBACK_NOTE);
    return;
  }

  await addMessage(
    conversationId,
    {
      sender: "AI",
      content: result.text,
      citations: result.citations,
      confidence: result.confidence,
      model: result.model,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
    },
    draftId,
  );
  await db.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: new Date() } });
  await clearAiError(convo.workspaceId);
  if (result.escalation) await escalate(conversationId, result.escalation);
}
