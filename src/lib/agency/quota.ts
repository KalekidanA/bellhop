import type { PlanLimits } from "@/lib/plan";
import type { ChatMessage } from "@/lib/ai/provider";
import type { ContextChunk } from "@/lib/answer/prompt";

/** 1 AI credit = $0.004 (4,000 µ$) of real AI cost. */
export const CREDIT_MICROS = 4_000;
/** Credits added by one $25 AI top-up (same on every plan; max $12 of cost). The plans' own credits live in `getPlanLimits`. */
export const AI_BLOCK = 3_000;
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

/** The plan's own credits and texts per billing period (Agency 5,000 / 300; Business 2,000 / 100). */
export const includedQuota = (limits: PlanLimits): { ai: number; sms: number } => ({ ai: limits.includedAiCredits, sms: limits.smsPerMonth });

/** Credits available this period: the plan's plus 3,000 per top-up. */
export const aiCap = (topups: number, base: number) => base + AI_BLOCK * topups;

/** Credits a conversation has used at a cumulative cost: 1 on its first AI reply, then 1 more each time the cost passes the next $0.004. */
export const creditsFor = (costMicros: number) => Math.max(1, Math.ceil(costMicros / CREDIT_MICROS));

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
 * Fits a Ostel AI request into the input budget: newest question first (capped), then up to 6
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

export type AiRoute = "platform" | "own" | "ai_quota" | "ai_burst";

/** Abuse guard for automated use of included AI (own-key replies don't count and aren't limited). */
export const AI_BURST = { perVisitorPerHour: 30, perWorkspacePerHour: 300 } as const;
export type BurstState = "ok" | "visitor" | "workspace";

/** Included-AI replies in the last hour → which burst limit (if any) is reached. */
export function burstLimit(o: { visitorReplies: number; workspaceReplies: number }): BurstState {
  if (o.workspaceReplies >= AI_BURST.perWorkspacePerHour) return "workspace";
  if (o.visitorReplies >= AI_BURST.perVisitorPerHour) return "visitor";
  return "ok";
}

/** Which key answers: Ostel AI while the pool has allowance (and no burst limit is hit), then the own key, else a human. */
export function chooseAiRoute(o: {
  agencyActive: boolean;
  platformConfigured: boolean;
  platformReplies: number;
  hasOwnKey: boolean;
  quota: "ok" | "exhausted";
  burst?: BurstState;
}): AiRoute {
  if (!o.agencyActive || !o.platformConfigured) return "own";
  if (o.platformReplies >= PLATFORM_LIMITS.maxRepliesPerConversation || o.quota === "exhausted") return o.hasOwnKey ? "own" : "ai_quota";
  if (o.burst && o.burst !== "ok") return o.hasOwnKey ? "own" : "ai_burst";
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

/** The bar on Billing: credits used ÷ credits available (0–100, 100 only when used up). */
export function allowancePercent(usedCredits: number, cap: number) {
  if (cap <= 0 || usedCredits >= cap) return 100;
  return Math.max(0, Math.min(99, Math.floor((usedCredits / cap) * 100)));
}

/** "≈ N chats left": remaining credits ÷ this period's average credits per chat (1 before any chats), floored, at least 0. */
export function chatsLeft(used: { credits: number; conversations: number }, cap: number) {
  const left = Math.max(0, cap - used.credits);
  if (used.conversations <= 0 || used.credits <= 0) return left;
  return Math.floor((left * used.conversations) / used.credits);
}

export function usageAlertLevel(usedCredits: number, cap: number) {
  const frac = cap > 0 ? usedCredits / cap : 1;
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
