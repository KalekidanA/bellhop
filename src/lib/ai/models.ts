import type { AiProvider } from "@/generated/prisma/enums";

type ModelOption = { id: string; label: string };

export const CHAT_MODELS: Record<AiProvider, ModelOption[]> = {
  OPENROUTER: [
    { id: "openai/gpt-4o-mini", label: "GPT-4o mini (cheapest, recommended)" },
    { id: "openai/gpt-4.1-mini", label: "GPT-4.1 mini" },
    { id: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash" },
    { id: "anthropic/claude-haiku-5.5", label: "Claude Haiku 5.5" },
  ],
  OPENAI: [
    { id: "gpt-4o-mini", label: "GPT-4o mini (cheapest, recommended)" },
    { id: "gpt-4.1-mini", label: "GPT-4.1 mini" },
    { id: "gpt-4.1", label: "GPT-4.1" },
  ],
  ANTHROPIC: [
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (cheapest, recommended)" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
  ],
};

export const DEFAULT_CHAT_MODEL: Record<AiProvider, string> = {
  OPENROUTER: "openai/gpt-4o-mini",
  OPENAI: "gpt-4o-mini",
  ANTHROPIC: "claude-haiku-5-5",
};

// 1536 dimensions, matching KnowledgeChunk.embedding. Anthropic has no embeddings API.
export const DEFAULT_EMBED_MODEL: Record<AiProvider, string | null> = {
  OPENROUTER: "openai/text-embedding-3-small",
  OPENAI: "text-embedding-3-small",
  ANTHROPIC: null,
};

export const PROVIDER_LABEL: Record<AiProvider, string> = {
  OPENROUTER: "OpenRouter",
  OPENAI: "OpenAI",
  ANTHROPIC: "Anthropic",
};

// OpenRouter and OpenAI accept free-form model ids; Anthropic is limited to the list.
export function isAllowedModel(provider: AiProvider, model: string) {
  if (provider === "ANTHROPIC") return CHAT_MODELS.ANTHROPIC.some((m) => m.id === model);
  return /^[A-Za-z0-9._:\/-]{2,100}$/.test(model);
}
