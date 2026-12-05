import type { ConversationStatus } from "@/generated/prisma/enums";

export const LOW_CONFIDENCE = 0.5;

export type EscalationReason =
  | "low_confidence"
  | "visitor_request"
  | "no_key"
  | "spend_cap"
  | "key_error"
  | "ai_error"
  | "refused"
  | "ai_quota"
  | "ai_burst";

const DONT_KNOW =
  /\b(i (do not|don'?t|don’t) know|i'?m not sure|i am not sure|i (couldn'?t|could not|can'?t|cannot) find|(isn'?t|is not|wasn'?t|was not) (mentioned|covered|included) in|(do not|don'?t|don’t) have (that|this|enough|any) information|no information (about|on))\b/i;

const HUMAN_REQUEST =
  /\b(talk|speak|chat|connect|transfer|put)\b[^.?!]{0,25}\b(human|person|agent|someone|somebody|representative|rep|staff|team member|real person|operator)\b|\b(human|real person|live agent|representative)\s*(please|pls)\b|^\s*(human|agent|representative|operator)\s*[.!?]*\s*$/i;

export const isDontKnow = (text: string) => DONT_KNOW.test(text);
export const isHumanRequest = (text: string) => HUMAN_REQUEST.test(text);

/** The AI answers only while it owns the conversation. A resolved chat reopens to the AI on a new message. */
export function aiMayAnswer(status: ConversationStatus) {
  return status === "AI_HANDLING" || status === "RESOLVED";
}

export function escalationForAnswer(answer: { text: string; confidence: number | null; refused?: boolean }): EscalationReason | null {
  if (answer.refused) return "refused";
  if (answer.confidence != null && answer.confidence < LOW_CONFIDENCE) return "low_confidence";
  if (isDontKnow(answer.text)) return "low_confidence";
  return null;
}
