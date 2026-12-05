import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { AiProviderError, chat, type ProviderCredential } from "@/lib/ai/provider";
import { agencyContextFor, checkAiUsageAlerts, onAiCapReached, platformAiConfigured, platformCredential, platformExtraBody } from "@/lib/agency/context";
import { burstLimit, chooseAiRoute, PLATFORM_LIMITS, platformEligible, trimForPlatform, worstCaseCostMicros, type BurstState } from "@/lib/agency/quota";
import { aiBurstCounts, reserveAi, settleAi } from "@/lib/agency/usage";
import { afterTeamMessage } from "@/lib/email-channel";
import { redactError } from "@/lib/ai/keys";
import { AiUnavailableError, clearAiError, loadProviderCredential, recordAiError } from "@/lib/ai/credentials";
import { retrieve } from "@/lib/knowledge/retrieve";
import { markUnanswered } from "@/lib/unanswered";
import { notifyEscalation, notifyOfflineIfNobodyHere } from "@/lib/alerts";
import { publishConversationSummary } from "@/lib/inbox";
import { publish } from "@/lib/realtime/bus";
import { messageSelect, toPublicMessage } from "@/lib/messages";
import { emitConversationEvent, emitMessageEvent } from "@/lib/api/events";
import { notifyPush } from "@/lib/push/push";
import { detectLanguage, resolveVisitorLanguage } from "@/lib/i18n/detect";
import { normalizeLang } from "@/lib/i18n/languages";
import { systemNote, type NoteKey } from "@/lib/i18n/notes";

export { toPublicMessage };
import type { Prisma } from "@/generated/prisma/client";
import { buildMessages, buildSystemPrompt } from "./prompt";
import { aiMayAnswer, isHumanRequest, type EscalationReason } from "./rules";
import { consumeAnswer } from "./stream";

const ANSWER_TIMEOUT_MS = 90_000;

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
  void publish(conversationId, { type: "message", message, draftId });
  if (data.sender !== "VISITOR") await db.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: row.createdAt } });
  await publishConversationSummary(conversationId);
  if (data.sender !== "SYSTEM") {
    const convo = await db.conversation.findUnique({ where: { id: conversationId }, select: { workspaceId: true } });
    if (convo) await emitMessageEvent(convo.workspaceId, row.id);
  }
  return message;
}

/** Moves an AI-owned conversation to NEEDS_HUMAN once; alerts fire only on that transition. */
export async function escalate(conversationId: string, reason: EscalationReason, note: NoteKey = "handoff") {
  const { count } = await db.conversation.updateMany({
    where: { id: conversationId, status: { in: ["AI_HANDLING", "RESOLVED"] } },
    data: { status: "NEEDS_HUMAN", escalationReason: reason, unreadForTeam: true },
  });
  if (!count) return false;
  void publish(conversationId, { type: "status", status: "NEEDS_HUMAN" });
  const convo = await db.conversation.findUnique({ where: { id: conversationId }, select: { workspaceId: true, visitorLanguage: true } });
  await addMessage(conversationId, { sender: "SYSTEM", content: systemNote(note, convo?.visitorLanguage) });
  await notifyEscalation({ id: conversationId }, reason);
  if (convo) await emitConversationEvent(convo.workspaceId, conversationId, "conversation.needs_human");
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
  channel?: "WIDGET" | "EMAIL";
  emailSubject?: string | null;
  emailMessageId?: string | null;
  /** Browser language (navigator.language), a hint for the visitor's language. */
  browserLanguage?: string | null;
};

/** Saves a visitor message. Returns whether the AI should now answer (call generateReply after responding). */
export async function postVisitorMessage(widget: { id: string | null; workspaceId: string }, input: VisitorInput) {
  const existing = input.conversationId
    ? await db.conversation.findFirst({ where: { id: input.conversationId, workspaceId: widget.workspaceId, visitorId: input.visitorId } })
    : null;
  const browserLanguage = normalizeLang(input.browserLanguage);
  const visitorLanguage = resolveVisitorLanguage({ text: input.content, browser: browserLanguage ?? existing?.browserLanguage, previous: existing?.visitorLanguage });
  const visitor = {
    ...(visitorLanguage && { visitorLanguage }),
    ...(browserLanguage && { browserLanguage }),
    ...(input.visitorName && { visitorName: input.visitorName }),
    ...(input.visitorEmail && { visitorEmail: input.visitorEmail }),
    ...(input.emailMessageId && { emailMessageId: input.emailMessageId }),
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
          channel: input.channel ?? "WIDGET",
          emailSubject: input.emailSubject,
          ...visitor,
          pageUrl: input.pageUrl,
          referrer: input.referrer,
          userAgent: input.userAgent,
          country: input.country,
          unreadForTeam: true,
        },
      });
  if (existing?.status === "RESOLVED") void publish(conversation.id, { type: "status", status: "AI_HANDLING" });
  if (!existing) await emitConversationEvent(widget.workspaceId, conversation.id, "conversation.created");

  const message = await addMessage(conversation.id, { sender: "VISITOR", content: input.content, language: detectLanguage(input.content) });

  if (input.requestHuman || isHumanRequest(input.content)) {
    await escalate(conversation.id, "visitor_request");
    return { conversationId: conversation.id, message, aiWillAnswer: false };
  }
  if (!aiMayAnswer(conversation.status)) {
    await notifyOfflineIfNobodyHere(conversation.id);
    await notifyPush(conversation.id, "message");
  }
  return { conversationId: conversation.id, message, aiWillAnswer: aiMayAnswer(conversation.status) };
}

// One answer at a time per conversation, so quick double messages don't race.
const g = globalThis as unknown as { ostelAnswering?: Map<string, Promise<void>> };
const answering = (g.ostelAnswering ??= new Map<string, Promise<void>>());

export function generateReply(conversationId: string) {
  const prev = answering.get(conversationId) ?? Promise.resolve();
  const next = prev.then(() => answer(conversationId)).catch((err) => console.error("[answer]", redactError(err)));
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

  // Which key answers: Ostel AI (Business/Agency, metered against hard caps) → the workspace's own key → a human.
  const agency = await agencyContextFor(convo.workspaceId);
  const platformReplies = agency ? await db.message.count({ where: { conversationId, platformAi: true } }) : 0;
  const routeInput = { agencyActive: !!agency?.active, platformConfigured: platformAiConfigured(), platformReplies };
  const hasOwnKey = !!(await db.aiCredential.findUnique({ where: { workspaceId: convo.workspaceId }, select: { id: true } }));
  const reserveMicros = worstCaseCostMicros(PLATFORM_LIMITS.maxInputBytes);
  let reservation: { ledgerId: string } | null = null;
  let quota: "ok" | "exhausted" = "ok";
  let burst: BurstState = "ok";
  if (agency && platformEligible(routeInput)) {
    burst = burstLimit(await aiBurstCounts(convo.workspaceId, convo.visitorId));
    if (burst !== "ok") console.warn(`[ai-burst] ${burst} limit reached for workspace ${convo.workspaceId} (conversation ${conversationId}); included AI paused`);
  }
  if (agency && burst === "ok" && platformEligible(routeInput)) {
    const r = await reserveAi({ agencyId: agency.agencyId, workspaceId: convo.workspaceId, conversationId, period: agency.period, reserveMicros, base: agency.base.ai });
    if (r.ok) reservation = r;
    else {
      quota = "exhausted";
      await onAiCapReached(agency);
    }
  }
  const route = chooseAiRoute({ ...routeInput, hasOwnKey, quota, burst });
  if (route === "ai_quota" || route === "ai_burst") return void (await escalate(conversationId, route, "quota"));
  const platform = route === "platform" && !!reservation && !!agency;
  const settle = async (actualMicros: number | null) => {
    if (!platform) return;
    await settleAi({ agencyId: agency.agencyId, period: agency.period, ledgerId: reservation!.ledgerId, conversationId, reservedMicros: reserveMicros, actualMicros });
    await checkAiUsageAlerts(agency).catch((e) => console.error("[usage]", redactError(e)));
  };

  let cred: ProviderCredential;
  try {
    cred = platform ? platformCredential() : await loadProviderCredential(convo.workspaceId);
  } catch (err) {
    await settle(0);
    if (err instanceof AiUnavailableError) return void (await escalate(conversationId, err.reason, "fallback"));
    throw err;
  }

  // Ostel AI: always top-6 retrieval, ~4k input tokens, 500 output tokens.
  const { chunks: found } = await retrieve(convo.workspaceId, question, { searchOnly: platform });
  const botName = convo.widget?.botName ?? "Assistant";
  const systemFor = (c: typeof found) => buildSystemPrompt({ botName, chunks: c, widgetPrompt: convo.widget?.systemPrompt, language: convo.visitorLanguage });
  const fitted = platform
    ? trimForPlatform({ system: systemFor, chunks: found, messages: buildMessages(history) })
    : { system: systemFor(found), chunks: found, messages: buildMessages(history) };
  const chunks = fitted.chunks;
  const draftId = randomUUID();
  publish(conversationId, { type: "draft", draftId });

  let result;
  try {
    const events = chat(cred, {
      system: fitted.system,
      messages: fitted.messages,
      maxTokens: platform ? PLATFORM_LIMITS.maxOutputTokens : 1024,
      signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
      ...(platform && { extraBody: platformExtraBody() }),
    });
    result = await consumeAnswer(events, chunks, (text) => publish(conversationId, { type: "delta", draftId, text }));
  } catch (err) {
    publish(conversationId, { type: "draft_discarded", draftId });
    // An HTTP error status before streaming means nothing was generated (no charge); otherwise keep the reservation.
    await settle(err instanceof AiProviderError && err.status ? 0 : null);
    if (!platform) await recordAiError(convo.workspaceId, err);
    await escalate(conversationId, "ai_error", "fallback");
    return;
  }
  await settle(result.costUsd != null ? Math.ceil(Math.round(result.costUsd * 1e9) / 1000) : null);

  // An agent may have taken over while the model was writing.
  const now = await db.conversation.findUnique({ where: { id: conversationId }, select: { status: true } });
  if (!now || !aiMayAnswer(now.status)) return publish(conversationId, { type: "draft_discarded", draftId });

  if (!result.text) {
    publish(conversationId, { type: "draft_discarded", draftId });
    await escalate(conversationId, result.escalation ?? "ai_error", "fallback");
    return;
  }

  const saved = await addMessage(
    conversationId,
    {
      sender: "AI",
      content: result.text,
      citations: result.citations,
      confidence: result.confidence,
      model: result.model,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
      platformAi: platform,
    },
    draftId,
  );
  await afterTeamMessage(conversationId, saved.id);
  if (!platform) await clearAiError(convo.workspaceId);
  if (result.escalation && (await escalate(conversationId, result.escalation)) && result.escalation === "low_confidence")
    await markUnanswered(conversationId, question);
}
