import type { AiProvider } from "@/generated/prisma/enums";

export function detectProvider(key: string): AiProvider | null {
  if (key.startsWith("sk-or-")) return "OPENROUTER";
  if (key.startsWith("sk-ant-")) return "ANTHROPIC";
  if (key.startsWith("sk-")) return "OPENAI";
  return null;
}

export const last4 = (key: string) => key.slice(-4);

const SECRET = /\b(sk-[A-Za-z0-9_-]{6})[A-Za-z0-9_-]+/g;

// Stripe secret/restricted keys, webhook secrets, Resend keys and Ostel API keys.
const OTHER_SECRET = /\b((?:sk_live|sk_test|rk_live|rk_test|whsec|re|ostk)_[A-Za-z0-9]{2})[A-Za-z0-9]{8,}/g;

export const redactSecrets = (text: string) => text.replace(SECRET, "$1…[redacted]").replace(OTHER_SECRET, "$1…[redacted]");

export function redactError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return redactSecrets(message).slice(0, 500);
}
