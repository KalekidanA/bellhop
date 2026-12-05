import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { aiCap, includedQuota, smsCap } from "./quota";
import { getPlanLimits } from "@/lib/plan";
import { aiBurstCounts, applyTopup, quotaRow, reserveAi, reserveSms, settleAi } from "./usage";
import { burstLimit } from "./quota";

// Runs against the real database (CI has Postgres + migrations). Skipped when none is configured.
const hasDb = !!process.env.DATABASE_URL;
const PERIOD = "2026-12-01";
const AGENCY = includedQuota(getPlanLimits({ plan: "AGENCY" }));
let agencyId = "";
const convs: string[] = [];

async function newConversation() {
  const c = await db.conversation.create({ data: { workspaceId: agencyId, visitorId: `v_${Math.random().toString(36).slice(2)}` } });
  convs.push(c.id);
  return c.id;
}
const setQuota = (data: Record<string, number>) => db.usageQuota.update({ where: { agencyId_period: { agencyId, period: PERIOD } }, data });

describe.skipIf(!hasDb)("hard caps (database)", () => {
  beforeAll(async () => {
    const ws = await db.workspace.create({ data: { name: "quota test", plan: "AGENCY", referralCode: `qt${Date.now()}${Math.random().toString(36).slice(2, 8)}` } });
    agencyId = ws.id;
    await quotaRow(agencyId, PERIOD);
  });
  afterAll(async () => {
    await db.usageLedger.deleteMany({ where: { agencyId } });
    await db.workspace.delete({ where: { id: agencyId } });
  });

  const reserve = (conversationId: string, reserveMicros: number) =>
    reserveAi({ agencyId, workspaceId: agencyId, conversationId, period: PERIOD, reserveMicros, base: AGENCY.ai });
  const credits = async (id: string) => (await db.conversation.findUniqueOrThrow({ where: { id } })).platformAiCredits;

  it("charges 1 credit on a conversation's first AI reply, then 1 more at each $0.004 of cumulative cost", async () => {
    await setQuota({ aiCredits: 0, aiConversations: 0, aiCostMicros: 0, aiTopups: 0 });
    const c = await newConversation();
    const settle = async (r: Awaited<ReturnType<typeof reserve>>, reserved: number, actual: number | null) => {
      if (!r.ok) throw new Error("refused");
      await settleAi({ agencyId, period: PERIOD, ledgerId: r.ledgerId, conversationId: c, reservedMicros: reserved, actualMicros: actual });
    };
    // Reserve the worst case (3 credits' worth), settle at the real cost.
    await settle(await reserve(c, 10_838), 10_838, 1_500);
    expect(await credits(c)).toBe(1);
    await settle(await reserve(c, 10_838), 10_838, 2_500); // 4,000 total: not past $0.004 yet
    expect(await credits(c)).toBe(1);
    await settle(await reserve(c, 10_838), 10_838, 1); // 4,001
    expect(await credits(c)).toBe(2);
    await settle(await reserve(c, 10_838), 10_838, 4_000); // 8,001
    expect(await credits(c)).toBe(3);
    // Unknown real cost keeps the full reservation (8,001 + 10,838 = 18,839 → 5).
    await settle(await reserve(c, 10_838), 10_838, null);
    expect(await credits(c)).toBe(5);
    const row = await quotaRow(agencyId, PERIOD);
    expect(row).toMatchObject({ aiCredits: 5, aiConversations: 1, aiCostMicros: 18_839 });
    const ledger = await db.usageLedger.findMany({ where: { agencyId, kind: "AI_CALL" } });
    expect(ledger.reduce((s, l) => s + l.units, 0)).toBe(5);
    expect(ledger.reduce((s, l) => s + l.costMicros, 0)).toBe(18_839);
    // A second conversation pays its own minimum credit.
    const d = await newConversation();
    const r = await reserve(d, 10);
    if (r.ok) await settleAi({ agencyId, period: PERIOD, ledgerId: r.ledgerId, conversationId: d, reservedMicros: 10, actualMicros: 0 });
    expect((await quotaRow(agencyId, PERIOD)).aiCredits).toBe(6);
  });

  it("AI stops at exactly 5,000 credits", async () => {
    await setQuota({ aiCredits: 4_999, aiConversations: 0, aiCostMicros: 0, aiTopups: 0 });
    const c = await newConversation();
    expect((await reserve(c, 4_000)).ok).toBe(true); // 1 credit → 5,000
    expect((await quotaRow(agencyId, PERIOD)).aiCredits).toBe(5_000);
    expect((await reserve(c, 1)).ok).toBe(false); // would pass $0.004 in this conversation
    const d = await newConversation();
    expect((await reserve(d, 1)).ok).toBe(false);
    expect((await quotaRow(agencyId, PERIOD)).aiCredits).toBe(5_000);
    // The refused conversation was not marked as counted.
    expect((await db.conversation.findUniqueOrThrow({ where: { id: d } })).platformAiPeriod).toBeNull();
  });

  it("a reservation that would need more credits than are left is refused; settling low frees them", async () => {
    await setQuota({ aiCredits: 4_998, aiConversations: 0, aiCostMicros: 0, aiTopups: 0 });
    const c = await newConversation();
    expect((await reserve(c, 10_838)).ok).toBe(false); // needs 3, 2 left
    const r = await reserve(c, 8_000); // 2 credits
    expect(r.ok).toBe(true);
    expect((await quotaRow(agencyId, PERIOD)).aiCredits).toBe(5_000);
    if (r.ok) await settleAi({ agencyId, period: PERIOD, ledgerId: r.ledgerId, conversationId: c, reservedMicros: 8_000, actualMicros: 300 });
    expect((await quotaRow(agencyId, PERIOD)).aiCredits).toBe(4_999);
    expect(await credits(c)).toBe(1);
  });

  it("never exceeds the cap under concurrent load, so cost never exceeds $20", async () => {
    await setQuota({ aiCredits: 4_970, aiConversations: 0, aiCostMicros: 0, aiTopups: 0 });
    const ids = await Promise.all(Array.from({ length: 40 }, () => newConversation()));
    const results = await Promise.all(ids.map((id) => reserve(id, 10_838))); // 3 credits each
    const row = await quotaRow(agencyId, PERIOD);
    expect(results.filter((r) => r.ok).length).toBe(10);
    expect(row.aiCredits).toBe(5_000);
    // Same conversation, concurrent replies: credits follow its cumulative cost exactly.
    await setQuota({ aiCredits: 0 });
    const c = await newConversation();
    await Promise.all(Array.from({ length: 5 }, () => reserve(c, 4_000)));
    expect(await credits(c)).toBe(5);
    expect((await quotaRow(agencyId, PERIOD)).aiCredits).toBe(5);
  });

  it("a top-up adds 3,000 credits once per payment", async () => {
    await setQuota({ aiCredits: 5_000, aiConversations: 0, aiCostMicros: 0, aiTopups: 0 });
    const c = await newConversation();
    expect((await reserve(c, 1)).ok).toBe(false);
    expect(await applyTopup({ agencyId, period: PERIOD, kind: "AI_TOPUP", refId: `cs_test_${agencyId}` })).toBe(true);
    expect(await applyTopup({ agencyId, period: PERIOD, kind: "AI_TOPUP", refId: `cs_test_${agencyId}` })).toBe(false);
    const row = await quotaRow(agencyId, PERIOD);
    expect(row.aiTopups).toBe(1);
    expect(aiCap(row.aiTopups, AGENCY.ai)).toBe(8_000);
    expect((await reserve(c, 1)).ok).toBe(true);
    await setQuota({ aiCredits: 7_999 });
    expect((await reserve(await newConversation(), 1)).ok).toBe(true);
    expect((await reserve(await newConversation(), 1)).ok).toBe(false);
    expect((await quotaRow(agencyId, PERIOD)).aiCredits).toBe(8_000);
  });

  it("SMS stops at 300 and a retried send is not counted twice", async () => {
    await setQuota({ smsUsed: 298, smsTopups: 0 });
    expect(await reserveSms({ agencyId, period: PERIOD, refId: `sms1_${agencyId}`, base: AGENCY.sms })).toBe("ok");
    expect(await reserveSms({ agencyId, period: PERIOD, refId: `sms1_${agencyId}`, base: AGENCY.sms })).toBe("duplicate");
    expect(await reserveSms({ agencyId, period: PERIOD, refId: `sms2_${agencyId}`, base: AGENCY.sms })).toBe("ok");
    expect(await reserveSms({ agencyId, period: PERIOD, refId: `sms3_${agencyId}`, base: AGENCY.sms })).toBe("exhausted");
    expect((await quotaRow(agencyId, PERIOD)).smsUsed).toBe(300);
    expect(await applyTopup({ agencyId, period: PERIOD, kind: "SMS_TOPUP", refId: `cs_sms_${agencyId}` })).toBe(true);
    expect(await reserveSms({ agencyId, period: PERIOD, refId: `sms3_${agencyId}`, base: AGENCY.sms })).toBe("ok");
  });
});

describe.skipIf(!hasDb)("Business caps (database)", () => {
  const base = includedQuota(getPlanLimits({ plan: "BUSINESS" }));
  let bizId = "";
  const newConv = async () => (await db.conversation.create({ data: { workspaceId: bizId, visitorId: `v_${Math.random().toString(36).slice(2)}` } })).id;
  const set = (data: Record<string, number>) => db.usageQuota.update({ where: { agencyId_period: { agencyId: bizId, period: PERIOD } }, data });
  const reserve = async (conversationId: string, reserveMicros = 10) =>
    (await reserveAi({ agencyId: bizId, workspaceId: bizId, conversationId, period: PERIOD, reserveMicros, base: base.ai })).ok;

  beforeAll(async () => {
    const ws = await db.workspace.create({ data: { name: "business quota", plan: "BUSINESS", referralCode: `bq${Date.now()}${Math.random().toString(36).slice(2, 8)}` } });
    bizId = ws.id;
  });
  afterAll(async () => {
    await db.usageLedger.deleteMany({ where: { agencyId: bizId } });
    await db.workspace.delete({ where: { id: bizId } });
  });

  it("AI stops at exactly 2,000 credits, even under concurrent load", async () => {
    expect(await reserve(await newConv())).toBe(true);
    await set({ aiCredits: 1_990, aiCostMicros: 0 });
    const ids = await Promise.all(Array.from({ length: 30 }, () => newConv()));
    const ok = (await Promise.all(ids.map((id) => reserve(id, 4_000)))).filter(Boolean).length;
    expect(ok).toBe(10);
    expect((await quotaRow(bizId, PERIOD)).aiCredits).toBe(2_000);
    expect(await reserve(await newConv())).toBe(false);
  });

  it("a top-up adds 3,000 credits on top of the Business allowance", async () => {
    await set({ aiCredits: 2_000, aiCostMicros: 0, aiTopups: 0 });
    const c = await newConv();
    expect(await reserve(c)).toBe(false);
    expect(await applyTopup({ agencyId: bizId, period: PERIOD, kind: "AI_TOPUP", refId: `cs_biz_${bizId}` })).toBe(true);
    expect(await applyTopup({ agencyId: bizId, period: PERIOD, kind: "AI_TOPUP", refId: `cs_biz_${bizId}` })).toBe(false);
    expect(aiCap((await quotaRow(bizId, PERIOD)).aiTopups, base.ai)).toBe(5_000);
    expect(await reserve(c)).toBe(true);
  });

  it("SMS stops at 100", async () => {
    await set({ smsUsed: 99, smsTopups: 0 });
    expect(await reserveSms({ agencyId: bizId, period: PERIOD, refId: `bsms1_${bizId}`, base: base.sms })).toBe("ok");
    expect(await reserveSms({ agencyId: bizId, period: PERIOD, refId: `bsms2_${bizId}`, base: base.sms })).toBe("exhausted");
    expect((await quotaRow(bizId, PERIOD)).smsUsed).toBe(100);
    expect(smsCap((await quotaRow(bizId, PERIOD)).smsTopups, base.sms)).toBe(100);
  });
});

describe.skipIf(!hasDb)("burst limits (database)", () => {
  let wsId = "";
  beforeAll(async () => {
    const ws = await db.workspace.create({ data: { name: "burst", plan: "BUSINESS", referralCode: `bu${Date.now()}${Math.random().toString(36).slice(2, 8)}` } });
    wsId = ws.id;
  });
  afterAll(async () => {
    await db.workspace.delete({ where: { id: wsId } });
  });
  const replies = async (visitorId: string, n: number, opts: { platformAi?: boolean; minutesAgo?: number } = {}) => {
    const c = await db.conversation.create({ data: { workspaceId: wsId, visitorId } });
    const at = new Date(Date.now() - (opts.minutesAgo ?? 1) * 60_000);
    await db.message.createMany({
      data: Array.from({ length: n }, () => ({ conversationId: c.id, sender: "AI" as const, content: "hi", platformAi: opts.platformAi ?? true, createdAt: at })),
    });
  };

  it("counts only included-AI replies from the last hour, per visitor and per workspace", async () => {
    await replies("v_bot", 29);
    await replies("v_bot", 5, { platformAi: false }); // own key: not counted
    await replies("v_bot", 10, { minutesAgo: 61 }); // older than an hour
    await replies("v_other", 3);
    expect(await aiBurstCounts(wsId, "v_bot")).toEqual({ visitorReplies: 29, workspaceReplies: 32 });
    expect(burstLimit(await aiBurstCounts(wsId, "v_bot"))).toBe("ok");
    await replies("v_bot", 1);
    expect(burstLimit(await aiBurstCounts(wsId, "v_bot"))).toBe("visitor");
    expect(burstLimit(await aiBurstCounts(wsId, "v_other"))).toBe("ok");
  });

  it("the workspace limit applies to every visitor at 300 replies an hour", async () => {
    await replies("v_many", 300 - 33);
    expect(burstLimit(await aiBurstCounts(wsId, "v_new"))).toBe("workspace");
  });
});
