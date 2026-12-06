import type { AiProvider } from "@/generated/prisma/enums";

/** `cost`: rough price per chat relative to the recommended model; `note`: one plain line on cost/quality. */
export type ModelOption = { id: string; label: string; cost: "$" | "$$" | "$$$"; note: string };

// Short vetted lists (Phase 16). OpenRouter also accepts a custom model id; OpenAI and Anthropic are list-only.
export const CHAT_MODELS: Record<AiProvider, ModelOption[]> = {
  OPENROUTER: [
    { id: "openai/gpt-4o-mini", label: "GPT-4o mini (recommended)", cost: "$", note: "Cheapest. Good, short answers for most websites." },
    { id: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash", cost: "$", note: "About as cheap, fast, handles long pages well." },
    { id: "openai/gpt-4.1-mini", label: "GPT-4.1 mini", cost: "$$", note: "A bit more per chat, follows your tone instructions more closely." },
    { id: "anthropic/claude-haiku-5.5", label: "Claude Haiku 5.5", cost: "$$", note: "A bit more per chat, warm and careful wording." },
  ],
  OPENAI: [
    { id: "gpt-4o-mini", label: "GPT-4o mini (recommended)", cost: "$", note: "Cheapest. Good, short answers for most websites." },
    { id: "gpt-4.1-mini", label: "GPT-4.1 mini", cost: "$$", note: "A bit more per chat, follows your tone instructions more closely." },
    { id: "gpt-4.1", label: "GPT-4.1", cost: "$$$", note: "Best quality, roughly 5× the cost per chat. Only for complex products." },
  ],
  ANTHROPIC: [
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (recommended)", cost: "$", note: "Cheapest Claude. Fast, careful answers." },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", cost: "$$", note: "Better at tricky questions, about 3× the cost per chat." },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", cost: "$$$", note: "Best quality, much slower and pricier. Rarely needed for support." },
  ],
};

/** Plain note shown next to the model picker. */
export const MODEL_CHOICE_NOTE =
  "Cheaper models cost less per chat and answer faster; bigger models handle tricky questions better but cost more. The recommended one works well for most websites. You pay your AI provider directly.";

/** OpenRouter-style model id ("vendor/model[:variant]") for the custom field. */
const CUSTOM_MODEL = /^[a-z0-9][a-z0-9._-]*\/[A-Za-z0-9._:-]{1,90}$/;

/** Model allow-list: listed models for every provider, plus a well-formed custom id on OpenRouter only. */
export function isAllowedModel(provider: AiProvider, model: string) {
  if (CHAT_MODELS[provider].some((m) => m.id === model)) return true;
  return provider === "OPENROUTER" && CUSTOM_MODEL.test(model);
}

export const allowsCustomModel = (provider: AiProvider) => provider === "OPENROUTER";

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
