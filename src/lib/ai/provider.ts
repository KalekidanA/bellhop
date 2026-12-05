import Anthropic from "@anthropic-ai/sdk";
import type { AiProvider } from "@/generated/prisma/enums";
import { getOpenRouterKeyInfo } from "./openrouter";

export type ChatMessage = { role: "user" | "assistant"; content: string };
export type ChatRequest = {
  system: string;
  messages: ChatMessage[];
  maxTokens?: number;
  signal?: AbortSignal;
  /** OpenAI-compatible only: extra request fields (e.g. OpenRouter `usage`, `provider.max_price`). */
  extraBody?: Record<string, unknown>;
};
export type ChatEvent =
  | { type: "text"; text: string }
  | { type: "done"; model: string; promptTokens: number | null; completionTokens: number | null; refused?: boolean; costUsd?: number | null };

export type ProviderCredential = { provider: AiProvider; apiKey: string; chatModel: string; embedModel: string | null };

const OPENAI_COMPAT_BASE: Record<Exclude<AiProvider, "ANTHROPIC">, string> = {
  OPENAI: "https://api.openai.com/v1",
  OPENROUTER: "https://openrouter.ai/api/v1",
};

export // Dev/test only: point OpenAI-compatible calls at a local fake provider.
const compatBase = (provider: AiProvider) =>
  (process.env.NODE_ENV !== "production" && process.env.BELLHOP_FAKE_AI_URL) ||
  OPENAI_COMPAT_BASE[provider as keyof typeof OPENAI_COMPAT_BASE];

export class AiProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

const UNREACHABLE = "Couldn't reach the AI provider. Try again in a moment.";

async function providerFetch(url: string, init: RequestInit) {
  try {
    return await fetch(url, init);
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    throw new AiProviderError(UNREACHABLE);
  }
}

function compatHeaders(cred: ProviderCredential) {
  const headers: Record<string, string> = { Authorization: `Bearer ${cred.apiKey}`, "Content-Type": "application/json" };
  if (cred.provider === "OPENROUTER") {
    headers["HTTP-Referer"] = process.env.APP_URL ?? "https://bellhop.thalorlabs.app";
    headers["X-Title"] = "Bellhop";
  }
  return headers;
}

export async function* parseSse(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      try {
        yield JSON.parse(data) as Record<string, unknown>;
      } catch {
        // Keep-alive comments and partial junk are ignored.
      }
    }
  }
}

async function* chatOpenAICompat(cred: ProviderCredential, req: ChatRequest): AsyncGenerator<ChatEvent> {
  const base = compatBase(cred.provider);
  const res = await providerFetch(`${base}/chat/completions`, {
    method: "POST",
    headers: compatHeaders(cred),
    signal: req.signal,
    body: JSON.stringify({
      model: cred.chatModel,
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: req.maxTokens ?? 2048,
      messages: [{ role: "system", content: req.system }, ...req.messages],
      ...req.extraBody,
    }),
  });
  if (!res.ok || !res.body) throw new AiProviderError(`AI provider returned ${res.status}.`, res.status);
  let promptTokens: number | null = null;
  let completionTokens: number | null = null;
  let costUsd: number | null = null;
  let model = cred.chatModel;
  for await (const chunk of parseSse(res.body)) {
    if (chunk.error) throw new AiProviderError("AI provider error mid-stream.");
    if (typeof chunk.model === "string") model = chunk.model;
    const usage = chunk.usage as { prompt_tokens?: number; completion_tokens?: number; cost?: number } | undefined;
    if (usage) {
      promptTokens = usage.prompt_tokens ?? null;
      completionTokens = usage.completion_tokens ?? null;
      // OpenRouter usage accounting: actual charge in USD credits.
      if (typeof usage.cost === "number" && Number.isFinite(usage.cost)) costUsd = usage.cost;
    }
    const choices = chunk.choices as { delta?: { content?: string } }[] | undefined;
    const text = choices?.[0]?.delta?.content;
    if (text) yield { type: "text", text };
  }
  yield { type: "done", model, promptTokens, completionTokens, costUsd };
}

async function* chatAnthropic(cred: ProviderCredential, req: ChatRequest): AsyncGenerator<ChatEvent> {
  const client = new Anthropic({ apiKey: cred.apiKey, maxRetries: 1 });
  const stream = client.messages.stream(
    {
      model: cred.chatModel,
      max_tokens: req.maxTokens ?? 16000,
      output_config: { effort: "low" },
      system: req.system,
      messages: req.messages,
    },
    { signal: req.signal },
  );
  try {
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        yield { type: "text", text: event.delta.text };
      }
    }
    const final = await stream.finalMessage();
    yield {
      type: "done",
      model: final.model,
      promptTokens: final.usage.input_tokens,
      completionTokens: final.usage.output_tokens,
      refused: final.stop_reason === "refusal",
    };
  } catch (err) {
    if (err instanceof Anthropic.APIConnectionError) throw new AiProviderError(UNREACHABLE);
    if (err instanceof Anthropic.APIError) throw new AiProviderError(`Anthropic returned ${err.status}.`, err.status);
    throw err;
  }
}

export function chat(cred: ProviderCredential, req: ChatRequest) {
  return cred.provider === "ANTHROPIC" ? chatAnthropic(cred, req) : chatOpenAICompat(cred, req);
}

export const supportsEmbeddings = (cred: Pick<ProviderCredential, "provider" | "embedModel">) =>
  cred.provider !== "ANTHROPIC" && !!cred.embedModel;

export async function embed(cred: ProviderCredential, input: string[]): Promise<number[][]> {
  if (!supportsEmbeddings(cred)) throw new AiProviderError("This AI key can't create embeddings.");
  const base = compatBase(cred.provider);
  const res = await providerFetch(`${base}/embeddings`, {
    method: "POST",
    headers: compatHeaders(cred),
    body: JSON.stringify({ model: cred.embedModel, input }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new AiProviderError(`Embedding request failed (${res.status}).`, res.status);
  const body = (await res.json()) as { data: { index: number; embedding: number[] }[] };
  return body.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
}

// One free call that fails on a bad key.
export async function verifyApiKey(provider: AiProvider, apiKey: string) {
  if (provider === "OPENROUTER") {
    await getOpenRouterKeyInfo(apiKey).catch(() => {
      throw new AiProviderError("OpenRouter rejected this key.");
    });
    return;
  }
  if (provider === "ANTHROPIC") {
    try {
      await new Anthropic({ apiKey, maxRetries: 0, timeout: 10_000 }).models.list({ limit: 1 });
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError)
        throw new AiProviderError("Anthropic rejected this key.");
      throw new AiProviderError("Couldn't reach Anthropic to check this key. Try again.");
    }
    return;
  }
  const res = await fetch(`${OPENAI_COMPAT_BASE.OPENAI}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!res) throw new AiProviderError("Couldn't reach OpenAI to check this key. Try again.");
  if (res.status === 401 || res.status === 403) throw new AiProviderError("OpenAI rejected this key.");
  if (!res.ok) throw new AiProviderError(`OpenAI returned ${res.status} while checking this key.`);
}
