import { describe, expect, it } from "vitest";
import {
  AI_BLOCK,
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

describe("caps", () => {
  it("included AI is 5,000 conversations or $15; each top-up adds one block", () => {
    expect(aiCaps(0)).toEqual({ conversations: 5_000, costMicros: 15_000_000 });
    expect(aiCaps(1)).toEqual({ conversations: 10_000, costMicros: 30_000_000 });
    expect(AI_BLOCK.costMicros).toBe(15_000_000);
  });
  it("SMS is 300 per month plus 300 per top-up", () => {
    expect(smsCap(0)).toBe(300);
    expect(smsCap(2)).toBe(900);
  });
  it("Business: 1,500 conversations or $5 and 100 texts; top-ups add the same blocks as Agency", () => {
    const base = includedQuota(getPlanLimits({ plan: "BUSINESS" }));
    expect(base).toEqual({ ai: { conversations: 1_500, costMicros: 5_000_000 }, sms: 100 });
    expect(aiCaps(0, base.ai)).toEqual({ conversations: 1_500, costMicros: 5_000_000 });
    expect(aiCaps(1, base.ai)).toEqual({ conversations: 6_500, costMicros: 20_000_000 });
    expect(smsCap(0, base.sms)).toBe(100);
    expect(smsCap(1, base.sms)).toBe(400);
    expect(includedQuota(getPlanLimits({ plan: "AGENCY" }))).toEqual({ ai: AI_BLOCK, sms: 300 });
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
  const base = { agencyActive: true, platformConfigured: true, platformReplies: 0, hasOwnKey: false };
  it("uses Bellhop AI while the agency has quota", () => {
    expect(chooseAiRoute({ ...base, quota: "ok" })).toBe("platform");
  });
  it("falls back to the client's own key at the cap", () => {
    expect(chooseAiRoute({ ...base, quota: "exhausted", hasOwnKey: true })).toBe("own");
  });
  it("hands to a human (ai_quota) at the cap without an own key", () => {
    expect(chooseAiRoute({ ...base, quota: "exhausted" })).toBe("ai_quota");
  });
  it("stops Bellhop AI after 20 replies in one conversation", () => {
    expect(chooseAiRoute({ ...base, platformReplies: 20, quota: "ok" })).toBe("ai_quota");
    expect(chooseAiRoute({ ...base, platformReplies: 20, quota: "ok", hasOwnKey: true })).toBe("own");
    expect(chooseAiRoute({ ...base, platformReplies: 19, quota: "ok" })).toBe("platform");
  });
  it("non-agency workspaces always use their own key", () => {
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
    const caps = aiCaps(0);
    expect(usageAlertLevel({ conversations: 3_999, costMicros: 0 }, caps)).toBe(0);
    expect(usageAlertLevel({ conversations: 4_000, costMicros: 0 }, caps)).toBe(80);
    expect(usageAlertLevel({ conversations: 10, costMicros: 12_000_000 }, caps)).toBe(80);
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
