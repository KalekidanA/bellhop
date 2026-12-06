"use server";

import { revalidatePath } from "next/cache";
import { clearWidgetAvailability } from "@/lib/widget-config-cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireRole, STEP_UP_ERROR, stepUpError } from "@/lib/auth";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { codeChallengeS256, createCodeVerifier } from "@/lib/pkce";
import { randomToken } from "@/lib/tokens";
import { AiUnavailableError, clearAiError, loadProviderCredential, recordAiError, storeCredential } from "@/lib/ai/credentials";
import { detectProvider, redactError } from "@/lib/ai/keys";
import { isAllowedModel } from "@/lib/ai/models";
import { openRouterAuthUrl } from "@/lib/ai/openrouter";
import { AiProviderError, chat, verifyApiKey } from "@/lib/ai/provider";
import type { FormState } from "../../(auth)/actions";

const OAUTH_TTL_MS = 10 * 60_000;

function parseCap(form: FormData): number | null | "invalid" {
  const choice = String(form.get("cap") ?? "none");
  if (choice === "none") return null;
  const raw = choice === "custom" ? String(form.get("customCap") ?? "") : choice;
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount < 1 || amount > 10_000) return "invalid";
  return Math.round(amount * 100) / 100;
}

export async function connectOpenRouter(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireRole("ADMIN");
  const stepErr = await stepUpError();
  if (stepErr) return { error: stepErr };
  const cap = parseCap(form);
  if (cap === "invalid") return { error: "Enter a monthly cap between $1 and $10,000." };

  const state = randomToken();
  const verifier = createCodeVerifier();
  await db.oAuthState.deleteMany({ where: { OR: [{ workspaceId: workspace.id }, { expiresAt: { lt: new Date() } }] } });
  await db.oAuthState.create({
    data: {
      state,
      workspaceId: workspace.id,
      codeVerifier: verifier,
      creditLimit: cap,
      expiresAt: new Date(Date.now() + OAUTH_TTL_MS),
    },
  });
  const callback = `${appUrl()}/api/ai/openrouter/callback?state=${encodeURIComponent(state)}`;
  redirect(openRouterAuthUrl(callback, codeChallengeS256(verifier)));
}

const apiKeySchema = z
  .string()
  .trim()
  .min(20, "That key looks too short.")
  .max(400)
  .regex(/^[A-Za-z0-9_\-.]+$/, "That doesn't look like an API key.");

export async function saveManualKey(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireRole("ADMIN");
  const stepErr = await stepUpError();
  if (stepErr) return { error: stepErr };
  const parsed = apiKeySchema.safeParse(form.get("apiKey"));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const apiKey = parsed.data;
  const provider = detectProvider(apiKey);
  if (!provider) return { error: "We support OpenAI (sk-…), Anthropic (sk-ant-…) and OpenRouter (sk-or-…) keys." };
  try {
    await verifyApiKey(provider, apiKey);
  } catch (err) {
    return { error: err instanceof AiProviderError ? err.message : "Couldn't verify that key. Try again." };
  }
  await storeCredential({ workspaceId: workspace.id, provider, source: "MANUAL", apiKey });
  revalidatePath("/ai-key");
  redirect(`/ai-key?connected=${provider.toLowerCase()}`);
}

export async function updateAiSettings(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireRole("ADMIN");
  const stepErr = await stepUpError();
  if (stepErr) return { error: stepErr };
  const cred = await db.aiCredential.findUnique({ where: { workspaceId: workspace.id } });
  if (!cred) return { error: "Connect an AI key first." };

  const chosen = String(form.get("chatModel") ?? "");
  const chatModel = chosen === "custom" ? String(form.get("customModel") ?? "").trim() : chosen;
  if (!isAllowedModel(cred.provider, chatModel))
    return { error: cred.provider === "OPENROUTER" ? "Pick a model from the list, or enter an OpenRouter id like vendor/model-name." : "Pick a model from the list." };

  let creditLimit = cred.creditLimit === null ? null : Number(cred.creditLimit);
  if (cred.provider === "OPENROUTER") {
    const cap = parseCap(form);
    if (cap === "invalid") return { error: "Enter a monthly cap between $1 and $10,000." };
    creditLimit = cap;
  }
  await db.aiCredential.update({ where: { id: cred.id }, data: { chatModel, creditLimit } });
  revalidatePath("/ai-key");
  return { ok: "AI settings saved." };
}

export async function testAiConnection(): Promise<FormState> {
  const { workspace } = await requireRole("ADMIN");
  try {
    const cred = await loadProviderCredential(workspace.id);
    let reply = "";
    for await (const event of chat(cred, {
      system: "You are a connectivity check.",
      messages: [{ role: "user", content: "Reply with the single word: ready" }],
      maxTokens: 1024,
      signal: AbortSignal.timeout(30_000),
    })) {
      if (event.type === "text") reply += event.text;
    }
    await clearAiError(workspace.id);
    await db.aiCredential.update({ where: { workspaceId: workspace.id }, data: { verifiedAt: new Date() } });
    revalidatePath("/ai-key");
    return { ok: `Connected. The model replied: “${reply.trim().slice(0, 60) || "(empty)"}”` };
  } catch (err) {
    const message = err instanceof AiUnavailableError || err instanceof AiProviderError ? err.message : redactError(err);
    await recordAiError(workspace.id, message);
    revalidatePath("/ai-key");
    return { error: message };
  }
}

export async function disconnectAi() {
  const { workspace } = await requireRole("ADMIN");
  if (await stepUpError()) throw new Error(STEP_UP_ERROR);
  await db.aiCredential.deleteMany({ where: { workspaceId: workspace.id } });
  clearWidgetAvailability(workspace.id);
  revalidatePath("/ai-key");
}

export type TestAnswerState = { answer?: string; error?: string };

/** Right after connecting: asks one visitor-style question so the owner sees a real answer ("It works!"). */
export async function askTestQuestion(): Promise<TestAnswerState> {
  const { workspace } = await requireRole("ADMIN");
  try {
    const cred = await loadProviderCredential(workspace.id);
    let answer = "";
    for await (const event of chat(cred, {
      system: `You are the friendly website assistant for ${workspace.name.slice(0, 80)}. A visitor says hello. Reply in one or two short sentences, saying you can answer questions about the business.`,
      messages: [{ role: "user", content: "Hi! What can you help me with?" }],
      maxTokens: 200,
      signal: AbortSignal.timeout(30_000),
    })) {
      if (event.type === "text") answer += event.text;
    }
    await clearAiError(workspace.id);
    await db.aiCredential.update({ where: { workspaceId: workspace.id }, data: { verifiedAt: new Date() } });
    return { answer: answer.trim().slice(0, 400) || "(The AI replied with an empty message.)" };
  } catch (err) {
    const message = err instanceof AiUnavailableError || err instanceof AiProviderError ? err.message : redactError(err);
    await recordAiError(workspace.id, message);
    return { error: message };
  }
}
