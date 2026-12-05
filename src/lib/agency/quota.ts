import type { PlanLimits } from "@/lib/plan";
import type { ChatMessage } from "@/lib/ai/provider";
import type { ContextChunk } from "@/lib/answer/prompt";

/** One block of included AI (the plan's allowance and each $25 top-up). */
export const AI_BLOCK = { conversations: 5_000, costMicros: 15_000_000 } as const;
export const SMS_BLOCK = 300;
/** Top-ups that can be bought per billing period (each is paid for, so this is a sanity limit). */
export const MAX_TOPUPS_PER_PERIOD = 20;

export const PLATFORM_LIMITS = {
  model: "openai/gpt-4o-mini",
  maxOutputTokens: 500,
  /** ~4k tokens. Bytes are an upper bound on tokens (every token is ≥ 1 byte). */
  maxInputBytes: 16_000,
  maxQuestionBytes: 3_000,
  maxChunks: 6,
  maxRepliesPerConversation: 20,
  /** USD per million tokens (= micro-dollars per token). Sent as OpenRouter `provider.max_price`, so no call can cost more. ~4× list price. */
  maxPrice: { prompt: 0.6, completion: 2.4 },
} as const;

export type AiAllowance = { conversations: number; costMicros: number };

/** The plan's own allowance per billing period (Agency 5,000 / $15 / 300; Business 1,500 / $5 / 100). */
export const includedQuota = (limits: PlanLimits): { ai: AiAllowance; sms: number } => ({
  ai: { conversations: limits.includedAiConversations, costMicros: limits.includedAiCostMicros },
  sms: limits.smsPerMonth,
});

/** The plan's allowance plus one Agency-size block per top-up (same $25 / $10 top-ups on every plan). */
export const aiCaps = (topups: number, base: AiAllowance = AI_BLOCK) => ({
  conversations: base.conversations + AI_BLOCK.conversations * topups,
  costMicros: base.costMicros + AI_BLOCK.costMicros * topups,
});
export const smsCap = (topups: number, base: number = SMS_BLOCK) => base + SMS_BLOCK * topups;

/** Upper bound on one call's cost: every input byte billed as a token, full output, at the max price. */
export function worstCaseCostMicros(promptBytes: number, maxOutputTokens: number = PLATFORM_LIMITS.maxOutputTokens) {
  const { prompt, completion } = PLATFORM_LIMITS.maxPrice;
  return Math.ceil((promptBytes + 64) * prompt + maxOutputTokens * completion);
}

const bytes = (s: string) => Buffer.byteLength(s, "utf8");

function cutBytes(s: string, max: number) {
  if (bytes(s) <= max) return s;
  let out = s.slice(0, max);
  while (bytes(out) > max) out = out.slice(0, -Math.max(1, Math.ceil((bytes(out) - max) / 4)));
  return out;
}

/**
 * Fits a Bellhop AI request into the input budget: newest question first (capped), then up to 6
 * retrieved chunks, then older turns newest-first. `promptBytes` is exact for what is sent.
 */
export function trimForPlatform<C extends ContextChunk>(opts: { system: (chunks: C[]) => string; chunks: C[]; messages: ChatMessage[] }) {
  const L = PLATFORM_LIMITS;
  const msgs = [...opts.messages];
  const last = msgs.pop();
  const kept: ChatMessage[] = last ? [{ role: last.role, content: cutBytes(last.content, L.maxQuestionBytes) }] : [];
  const msgBytes = () => kept.reduce((s, m) => s + bytes(m.content), 0);

  let chunks: C[] = [];
  let system = opts.system(chunks);
  for (const c of opts.chunks.slice(0, L.maxChunks)) {
    const next = [...chunks, c];
    const s = opts.system(next);
    if (bytes(s) + msgBytes() > L.maxInputBytes) break;
    chunks = next;
    system = s;
  }
  if (bytes(system) + msgBytes() > L.maxInputBytes) system = cutBytes(system, Math.max(0, L.maxInputBytes - msgBytes()));

  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i]!;
    if (bytes(system) + msgBytes() + bytes(m.content) > L.maxInputBytes) break;
    kept.unshift(m);
  }
  while (kept.length > 1 && kept[0]!.role === "assistant") kept.shift();
  return { system, chunks, messages: kept, promptBytes: bytes(system) + msgBytes() };
}

export type AiRoute = "platform" | "own" | "ai_quota";

/** Which key answers: Bellhop AI while the agency has quota, then the client's own key, else a human. */
export function chooseAiRoute(o: {
  agencyActive: boolean;
  platformConfigured: boolean;
  platformReplies: number;
  hasOwnKey: boolean;
  quota: "ok" | "exhausted";
}): AiRoute {
  if (!o.agencyActive || !o.platformConfigured) return "own";
  if (o.platformReplies >= PLATFORM_LIMITS.maxRepliesPerConversation || o.quota === "exhausted") return o.hasOwnKey ? "own" : "ai_quota";
  return "platform";
}

/** Platform AI is tried at all (before reserving quota). */
export const platformEligible = (o: { agencyActive: boolean; platformConfigured: boolean; platformReplies: number }) =>
  o.agencyActive && o.platformConfigured && o.platformReplies < PLATFORM_LIMITS.maxRepliesPerConversation;

const ymd = (d: Date) => d.toISOString().slice(0, 10);
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const onDay = (y: number, m: number, day: number) => {
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  return new Date(Date.UTC(yy, mm, Math.min(day, daysIn(yy, mm))));
};

/** The billing period containing `now`: monthly from the anchor's day (clamped to short months), UTC. */
export function billingPeriod(anchor: Date | null, now: Date) {
  const day = anchor ? anchor.getUTCDate() : 1;
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  let start = onDay(y, m, day);
  let startMonth = m;
  if (start > now) {
    startMonth = m - 1;
    start = onDay(y, startMonth, day);
  }
  return { start, end: onDay(y, startMonth + 1, day), key: ymd(start) };
}

export function usageAlertLevel(used: { conversations: number; costMicros: number }, caps: { conversations: number; costMicros: number }) {
  const frac = Math.max(used.conversations / caps.conversations, used.costMicros / caps.costMicros);
  return frac >= 1 ? 100 : frac >= 0.8 ? 80 : 0;
}

/** One GSM-7 segment (one billed text): plain ASCII, ≤ 160 characters. */
export function smsBody(text: string) {
  const ascii = text
    .normalize("NFKD")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/[^\x20-\x7E\n]/g, "")
    // Not in GSM-7's basic set (would switch to UCS-2 or take 2 characters).
    .replace(/`/g, "'")
    .replace(/[[{]/g, "(")
    .replace(/[\]}]/g, ")")
    .replace(/[\\|^~]/g, "-")
    .replace(/[ \t]+/g, " ")
    .trim();
  return ascii.length <= 160 ? ascii : `${ascii.slice(0, 157).trimEnd()}...`;
}
