import type { ChatEvent } from "@/lib/ai/provider";
import { ConfidenceFilter } from "./confidence";
import { extractCitations, type Citation, type ContextChunk } from "./prompt";
import { escalationForAnswer, type EscalationReason } from "./rules";

export type AnswerResult = {
  text: string;
  confidence: number | null;
  citations: Citation[];
  escalation: EscalationReason | null;
  model: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  costUsd: number | null;
};

/** Consumes provider events, forwards visitor-safe text to `onDelta`, and scores the finished answer. */
export async function consumeAnswer(
  events: AsyncIterable<ChatEvent>,
  chunks: ContextChunk[],
  onDelta: (text: string) => void,
): Promise<AnswerResult> {
  const filter = new ConfidenceFilter();
  let done: Extract<ChatEvent, { type: "done" }> | null = null;
  for await (const e of events) {
    if (e.type === "text") {
      const out = filter.push(e.text);
      if (out) onDelta(out);
    } else done = e;
  }
  const rest = filter.flush();
  if (rest) onDelta(rest);
  const text = filter.text.trim();
  const confidence = filter.confidence;
  const refused = !!done?.refused;
  return {
    text,
    confidence,
    citations: extractCitations(text, chunks),
    escalation: !text && !refused ? "ai_error" : escalationForAnswer({ text, confidence, refused }),
    model: done?.model ?? null,
    promptTokens: done?.promptTokens ?? null,
    completionTokens: done?.completionTokens ?? null,
    costUsd: done?.costUsd ?? null,
  };
}
