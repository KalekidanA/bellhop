import { describe, expect, it } from "vitest";
import {
  AI_BLOCK,
  AI_BURST,
  allowancePercent,
  burstLimit,
  platformEligible,
  typicalChatsLeft,
  aiCaps,
  billingPeriod,
  chooseAiRoute,
  includedQuota,
  PLATFORM_LIMITS,
  smsBody,
  smsCap,
  trimForPlatform,
  usageAlertLevel,
  worstCaseCostMicros,
} from "./quota";
import { getPlanLimits } from "@/lib/plan";

const AGENCY = includedQuota(getPlanLimits({ plan: "AGENCY" }));
const BUSINESS = includedQuota(getPlanLimits({ plan: "BUSINESS" }));

describe("caps", () => {
  it("Agency AI allowance is 5,000 conversations or $20; each $25 top-up adds 5,000 / $15", () => {
    expect(AGENCY.ai).toEqual({ conversations: 5_000, costMicros: 20_000_000 });
    expect(aiCaps(0, AGENCY.ai)).toEqual({ conversations: 5_000, costMicros: 20_000_000 });
    expect(aiCaps(1, AGENCY.ai)).toEqual({ conversations: 10_000, costMicros: 35_000_000 });
    expect(AI_BLOCK).toEqual({ conversations: 5_000, costMicros: 15_000_000 });
  });
  it("SMS is 300 per month plus 300 per top-up", () => {
    expect(smsCap(0)).toBe(300);
    expect(smsCap(2)).toBe(900);
  });
  it("Business: 2,000 conversations or $8 and 100 texts; top-ups add the same blocks as Agency", () => {
    expect(BUSINESS).toEqual({ ai: { conversations: 2_000, costMicros: 8_000_000 }, sms: 100 });
    expect(aiCaps(0, BUSINESS.ai)).toEqual({ conversations: 2_000, costMicros: 8_000_000 });
    expect(aiCaps(1, BUSINESS.ai)).toEqual({ conversations: 7_000, costMicros: 23_000_000 });
    expect(smsCap(0, BUSINESS.sms)).toBe(100);
    expect(smsCap(1, BUSINESS.sms)).toBe(400);
    expect(AGENCY.sms).toBe(300);
  });
});

describe("worst-case cost", () => {
  it("bounds a reply by bytes (≥ tokens) at the max price we allow the router to charge", () => {
    const { maxPrice, maxOutputTokens } = PLATFORM_LIMITS;
    const c = worstCaseCostMicros(16_000, maxOutputTokens);
    expect(c).toBeGreaterThanOrEqual(Math.ceil((16_000 + 64) * maxPrice.prompt + 500 * maxPrice.completion));
    // Real gpt-4o-mini list price is far below the bound.
    expect(c).toBeGreaterThan(16_000 * 0.15 + 500 * 0.6);
  });
});

describe("trimForPlatform", () => {
  const chunk = (n: number) => ({ url: `https://x/${n}`, heading: `h${n}`, content: "word ".repeat(800) });
  it("keeps at most 6 chunks and stays under the input byte budget", () => {
    const out = trimForPlatform({
      system: (chunks) => `rules ${chunks.map((c) => c.content).join("\n")}`,
      chunks: Array.from({ length: 10 }, (_, i) => chunk(i)),
      messages: [{ role: "user", content: "q".repeat(20_000) }],
    });
    expect(out.chunks.length).toBeLessThanOrEqual(6);
    expect(out.promptBytes).toBeLessThanOrEqual(PLATFORM_LIMITS.maxInputBytes);
    const real = Buffer.byteLength(out.system) + out.messages.reduce((s, m) => s + Buffer.byteLength(m.content), 0);
    expect(real).toBe(out.promptBytes);
  });
  it("drops oldest history before the newest question", () => {
    const out = trimForPlatform({
      system: () => "rules",
      chunks: [],
      messages: [
        { role: "user", content: "a".repeat(10_000) },
        { role: "assistant", content: "b".repeat(10_000) },
        { role: "user", content: "latest" },
      ],
    });
    expect(out.messages.at(-1)!.content).toBe("latest");
    expect(out.messages[0]!.role).toBe("user");
  });
});

describe("chooseAiRoute", () => {
  const base = { agencyActive: true, platformConfigured: true, platformReplies: 0, hasOwnKey: false, burst: "ok" as const };
  it("uses Ostel AI while the agency has quota", () => {
    expect(chooseAiRoute({ ...base, quota: "ok" })).toBe("platform");
  });
  it("falls back to the client's own key at the cap", () => {
    expect(chooseAiRoute({ ...base, quota: "exhausted", hasOwnKey: true })).toBe("own");
  });
  it("hands to a human (ai_quota) at the cap without an own key", () => {
    expect(chooseAiRoute({ ...base, quota: "exhausted" })).toBe("ai_quota");
  });
  it("stops Ostel AI after 20 replies in one conversation", () => {
    expect(chooseAiRoute({ ...base, platformReplies: 20, quota: "ok" })).toBe("ai_quota");
    expect(chooseAiRoute({ ...base, platformReplies: 20, quota: "ok", hasOwnKey: true })).toBe("own");
    expect(chooseAiRoute({ ...base, platformReplies: 19, quota: "ok" })).toBe("platform");
  });
  it("over a burst limit: own key if connected, else a human (ai_burst)", () => {
    expect(chooseAiRoute({ ...base, quota: "ok", burst: "visitor" })).toBe("ai_burst");
    expect(chooseAiRoute({ ...base, quota: "ok", burst: "workspace" })).toBe("ai_burst");
    expect(chooseAiRoute({ ...base, quota: "ok", burst: "workspace", hasOwnKey: true })).toBe("own");
  });
  it("non-agency workspaces always use their own key", () => {
    expect(chooseAiRoute({ ...base, agencyActive: false, quota: "ok", burst: "visitor", hasOwnKey: true })).toBe("own");
    expect(chooseAiRoute({ ...base, agencyActive: false, quota: "ok", hasOwnKey: true })).toBe("own");
    expect(chooseAiRoute({ ...base, agencyActive: false, quota: "ok" })).toBe("own");
  });
});

describe("billingPeriod", () => {
  it("resets on the billing day", () => {
    const anchor = new Date("2026-12-14T08:00:00Z");
    expect(billingPeriod(anchor, new Date("2026-12-20T00:00:00Z")).key).toBe("2026-12-14");
    expect(billingPeriod(anchor, new Date("2026-12-13T23:59:00Z")).key).toBe("2026-11-14");
    expect(billingPeriod(anchor, new Date("2026-12-14T00:00:00Z")).key).toBe("2026-12-14");
  });
  it("clamps day 31 to short months", () => {
    const anchor = new Date("2026-01-31T00:00:00Z");
    expect(billingPeriod(anchor, new Date("2027-02-28T12:00:00Z")).key).toBe("2027-02-28");
    expect(billingPeriod(anchor, new Date("2027-03-15T12:00:00Z")).key).toBe("2027-02-28");
    expect(billingPeriod(anchor, new Date("2027-03-31T12:00:00Z")).key).toBe("2027-03-31");
  });
  it("without an anchor uses calendar months", () => {
    expect(billingPeriod(null, new Date("2026-12-05T10:00:00Z")).key).toBe("2026-12-01");
  });
});

describe("usageAlertLevel", () => {
  it("80% and 100% of either AI limit", () => {
    const caps = aiCaps(0, AGENCY.ai);
    expect(usageAlertLevel({ conversations: 3_999, costMicros: 0 }, caps)).toBe(0);
    expect(usageAlertLevel({ conversations: 4_000, costMicros: 0 }, caps)).toBe(80);
    expect(usageAlertLevel({ conversations: 10, costMicros: 16_000_000 }, caps)).toBe(80);
    expect(usageAlertLevel({ conversations: 5_000, costMicros: 0 }, caps)).toBe(100);
  });
});

describe("smsBody", () => {
  it("is one GSM segment: ASCII, at most 160 chars", () => {
    const b = smsBody("Needs human: “Café” visitor asks 🎉 " + "x".repeat(300));
    expect(b.length).toBeLessThanOrEqual(160);
    expect(/^[\x20-\x7E\n]*$/.test(b)).toBe(true);
  });
});

describe("AI allowance (one number for customers)", () => {
  const caps = aiCaps(0, BUSINESS.ai); // 2,000 chats or $8
  it("the bar shows the higher of conversations-used % and cost-used %", () => {
    expect(allowancePercent({ conversations: 1_000, costMicros: 2_000_000 }, caps)).toBe(50);
    expect(allowancePercent({ conversations: 200, costMicros: 6_000_000 }, caps)).toBe(75);
    expect(allowancePercent({ conversations: 0, costMicros: 0 }, caps)).toBe(0);
  });
  it("never shows more than 100%, and only shows 100% when used up", () => {
    expect(allowancePercent({ conversations: 2_500, costMicros: 0 }, caps)).toBe(100);
    expect(allowancePercent({ conversations: 1_999, costMicros: 0 }, caps)).toBe(99);
  });
  it("chats left = remaining cost ÷ this month's average cost per chat", () => {
    // 100 chats cost $1 → $0.01 each; $7 left → 700 chats.
    expect(typicalChatsLeft({ conversations: 100, costMicros: 1_000_000 }, caps)).toBe(700);
    // Rounds down.
    expect(typicalChatsLeft({ conversations: 3, costMicros: 10_000 }, caps)).toBe(1_997);
    expect(typicalChatsLeft({ conversations: 30, costMicros: 1_000_000 }, caps)).toBe(210);
  });
  it("never more than the conversations left", () => {
    // Very cheap chats: cost would allow 1.6M more, but only 1,500 conversations remain.
    expect(typicalChatsLeft({ conversations: 500, costMicros: 2_500 }, caps)).toBe(1_500);
  });
  it("floors at 0 when used up", () => {
    expect(typicalChatsLeft({ conversations: 2_000, costMicros: 100 }, caps)).toBe(0);
    expect(typicalChatsLeft({ conversations: 10, costMicros: 9_000_000 }, caps)).toBe(0);
  });
  it("before any chats, uses the allowance's own average (= the conversations left)", () => {
    expect(typicalChatsLeft({ conversations: 0, costMicros: 0 }, caps)).toBe(2_000);
  });
});

describe("burst limits (included AI only)", () => {
  it("30 AI replies per visitor per hour, 300 per workspace per hour", () => {
    expect(AI_BURST).toEqual({ perVisitorPerHour: 30, perWorkspacePerHour: 300 });
    expect(burstLimit({ visitorReplies: 29, workspaceReplies: 299 })).toBe("ok");
    expect(burstLimit({ visitorReplies: 30, workspaceReplies: 0 })).toBe("visitor");
    expect(burstLimit({ visitorReplies: 0, workspaceReplies: 300 })).toBe("workspace");
    expect(burstLimit({ visitorReplies: 31, workspaceReplies: 301 })).toBe("workspace");
  });
  it("is only checked when included AI would answer", () => {
    expect(platformEligible({ agencyActive: false, platformConfigured: true, platformReplies: 0 })).toBe(false);
  });
});
