import "server-only";
import { db } from "@/lib/db";
import { chat } from "@/lib/ai/provider";
import { redactError } from "@/lib/ai/keys";
import { AiUnavailableError, loadProviderCredential } from "@/lib/ai/credentials";
import { agencyContextFor, onAiCapReached, platformAiConfigured, platformCredential, platformExtraBody } from "@/lib/agency/context";
import { worstCaseCostMicros } from "@/lib/agency/quota";
import { reserveAi, settleAi } from "@/lib/agency/usage";
import type { Prisma } from "@/generated/prisma/client";
import { batchTexts, buildTranslatePrompt, parseTranslations, planTranslations, prepareAgentReply } from "./translate";

/** Shown to the agent; never thrown for programming errors. */
export class TranslateError extends Error {}

const MAX_BATCH_CHARS = 3000;
const UNAVAILABLE: Record<AiUnavailableError["reason"], string> = {
  no_key: "Translation uses your AI service. Connect one under AI Key first.",
  spend_cap: "Your monthly AI spend cap is reached, so translation is paused.",
  key_error: "Your AI key isn't working. Reconnect it under AI Key.",
};
const CREDITS_OUT = "This month's AI credits are used up, so translation is paused. Add a top-up or connect your own AI key.";

/**
 * Translates texts with the same AI source as answers: included Ostel AI (metered in AI credits
 * against the same hard cap, on this conversation) or the workspace's own key.
 */
export async function translateTexts(workspaceId: string, conversationId: string, texts: string[], target: string) {
  const out: (string | null)[] = texts.map(() => null);
  const agency = await agencyContextFor(workspaceId);
  const platformOk = !!agency?.active && platformAiConfigured();
  for (const group of batchTexts(texts, MAX_BATCH_CHARS)) {
    const { system, user } = buildTranslatePrompt(group.map((i) => texts[i]!), target);
    const chars = group.reduce((n, i) => n + texts[i]!.length, 0);
    const maxTokens = Math.min(3000, 200 + chars);
    let reservation: { ledgerId: string; reserved: number } | null = null;
    if (platformOk && agency) {
      const reserved = worstCaseCostMicros(Buffer.byteLength(system + user), maxTokens);
      const r = await reserveAi({ agencyId: agency.agencyId, workspaceId, conversationId, period: agency.period, reserveMicros: reserved, base: agency.base.ai });
      if (r.ok) reservation = { ledgerId: r.ledgerId, reserved };
      else await onAiCapReached(agency);
    }
    const settle = (actual: number | null) =>
      reservation && agency
        ? settleAi({ agencyId: agency.agencyId, period: agency.period, ledgerId: reservation.ledgerId, conversationId, reservedMicros: reservation.reserved, actualMicros: actual })
        : Promise.resolve();

    let cred;
    try {
      cred = reservation ? platformCredential() : await loadProviderCredential(workspaceId);
    } catch (err) {
      if (err instanceof AiUnavailableError) throw new TranslateError(platformOk && err.reason === "no_key" ? CREDITS_OUT : UNAVAILABLE[err.reason]);
      throw err;
    }
    let text = "";
    let cost: number | null = null;
    try {
      for await (const ev of chat(cred, {
        system,
        messages: [{ role: "user", content: user }],
        maxTokens,
        signal: AbortSignal.timeout(60_000),
        ...(reservation && { extraBody: platformExtraBody() }),
      })) {
        if (ev.type === "text") text += ev.text;
        else cost = ev.costUsd ?? null;
      }
    } catch (err) {
      await settle(null);
      console.error("[translate]", redactError(err));
      throw new TranslateError("The AI service didn't answer. Try again in a moment.");
    }
    await settle(cost != null ? Math.ceil(Math.round(cost * 1e9) / 1000) : null);
    parseTranslations(text, group.length).forEach((t, j) => (out[group[j]!] = t));
  }
  return out;
}

const MAX_MESSAGES = 60;

/** Translations of a conversation's messages into `target`, cached per message so each is paid for once. */
export async function translateConversation(workspaceId: string, conversationId: string, target: string) {
  const convo = await db.conversation.findFirst({ where: { id: conversationId, workspaceId }, select: { id: true } });
  if (!convo) throw new TranslateError("Conversation not found.");
  const messages = (
    await db.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: "desc" },
      take: MAX_MESSAGES,
      select: { id: true, sender: true, content: true, translations: true },
    })
  ).reverse();
  const { cached, todo } = planTranslations(messages, target);
  if (!todo.length) return cached;
  const done = await translateTexts(workspaceId, conversationId, todo.map((m) => m.content), target);
  const result = { ...cached };
  for (const [i, m] of todo.entries()) {
    const t = done[i];
    if (!t) continue;
    result[m.id] = t;
    const prev = (m.translations && typeof m.translations === "object" ? m.translations : {}) as Record<string, string>;
    await db.message.update({ where: { id: m.id }, data: { translations: { ...prev, [target]: t } as Prisma.InputJsonValue } });
  }
  return result;
}

/** Agent reply, translated into the visitor's language first when asked. */
export function translateAgentReply(workspaceId: string, conversationId: string, content: string, o: { translateTo: string | null; agentLang: string | null }) {
  return prepareAgentReply(content, o, (texts, to) => translateTexts(workspaceId, conversationId, texts, to));
}
