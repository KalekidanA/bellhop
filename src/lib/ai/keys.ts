import type { AiProvider } from "@/generated/prisma/enums";

export function detectProvider(key: string): AiProvider | null {
  if (key.startsWith("sk-or-")) return "OPENROUTER";
  if (key.startsWith("sk-ant-")) return "ANTHROPIC";
  if (key.startsWith("sk-")) return "OPENAI";
  return null;
}

export const last4 = (key: string) => key.slice(-4);

const SECRET = /\b(sk-[A-Za-z0-9_-]{6})[A-Za-z0-9_-]+/g;

export const redactSecrets = (text: string) => text.replace(SECRET, "$1…[redacted]");

export function redactError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return redactSecrets(message).slice(0, 500);
}
