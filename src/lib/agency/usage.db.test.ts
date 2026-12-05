import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { aiCaps, includedQuota, smsCap } from "./quota";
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
  });
  afterAll(async () => {
    await db.usageLedger.deleteMany({ where: { agencyId } });
    await db.workspace.delete({ where: { id: agencyId } });
  });

  it("AI stops at exactly 5,000 conversations; replies in counted conversations continue", async () => {
    const first = await newConversation();
    expect((await reserveAi({ agencyId, workspaceId: agencyId, conversationId: first, period: PERIOD, reserveMicros: 10, base: AGENCY.ai })).ok).toBe(true);
    await setQuota({ aiConversations: 4_999, aiCostMicros: 0 });
    const c5000 = await newConversation();
    expect((await reserveAi({ agencyId, workspaceId: agencyId, conversationId: c5000, period: PERIOD, reserveMicros: 10, base: AGENCY.ai })).ok).toBe(true);
    expect((await quotaRow(agencyId, PERIOD)).aiConversations).toBe(5_000);
    const c5001 = await newConversation();
    expect((await reserveAi({ agencyId, workspaceId: agencyId, conversationId: c5001, period: PERIOD, reserveMicros: 10, base: AGENCY.ai })).ok).toBe(false);
    expect((await quotaRow(agencyId, PERIOD)).aiConversations).toBe(5_000);
    // The refused conversation was not marked as counted.
    expect((await db.conversation.findUnique({ where: { id: c5001 } }))!.platformAiPeriod).toBeNull();
    // A conversation already counted this period may keep going (cost permitting).
    expect((await reserveAi({ agencyId, workspaceId: agencyId, conversationId: c5000, period: PERIOD, reserveMicros: 10, base: AGENCY.ai })).ok).toBe(true);
  });

  it("AI stops at exactly $20 of cost; settling at the real cost frees the difference", async () => {
    await setQuota({ aiConversations: 0, aiCostMicros: 20_000_000 - 1_000 });
    const c = await newConversation();
    const r = await reserveAi({ agencyId, workspaceId: agencyId, conversationId: c, period: PERIOD, reserveMicros: 1_000, base: AGENCY.ai });
    expect(r.ok).toBe(true);
    expect((await quotaRow(agencyId, PERIOD)).aiCostMicros).toBe(20_000_000);
    expect((await reserveAi({ agencyId, workspaceId: agencyId, conversationId: c, period: PERIOD, reserveMicros: 1, base: AGENCY.ai })).ok).toBe(false);
    if (r.ok) await settleAi({ agencyId, period: PERIOD, ledgerId: r.ledgerId, reservedMicros: 1_000, actualMicros: 400 });
    expect((await quotaRow(agencyId, PERIOD)).aiCostMicros).toBe(20_000_000 - 600);
    const ledger = await db.usageLedger.findUnique({ where: { id: r.ok ? r.ledgerId : "" } });
    expect(ledger!.costMicros).toBe(400);
    // Unknown real cost keeps the full reservation.
    const r2 = await reserveAi({ agencyId, workspaceId: agencyId, conversationId: c, period: PERIOD, reserveMicros: 600, base: AGENCY.ai });
    if (r2.ok) await settleAi({ agencyId, period: PERIOD, ledgerId: r2.ledgerId, reservedMicros: 600, actualMicros: null });
    expect((await quotaRow(agencyId, PERIOD)).aiCostMicros).toBe(20_000_000);
  });

  it("never exceeds the cap under concurrent load", async () => {
    await setQuota({ aiConversations: 4_990, aiCostMicros: 20_000_000 - 50_000 });
    const ids = await Promise.all(Array.from({ length: 40 }, () => newConversation()));
    const results = await Promise.all(
      ids.map((conversationId) => reserveAi({ agencyId, workspaceId: agencyId, conversationId, period: PERIOD, reserveMicros: 4_000, base: AGENCY.ai })),
    );
    const row = await quotaRow(agencyId, PERIOD);
    const caps = aiCaps(row.aiTopups, AGENCY.ai);
    expect(row.aiConversations).toBeLessThanOrEqual(caps.conversations);
    expect(row.aiCostMicros).toBeLessThanOrEqual(caps.costMicros);
    expect(results.filter((r) => r.ok).length).toBe(10); // 50_000 / 4_000 → 12 by cost, 10 by conversations
  });

  it("a top-up raises the cap once per payment", async () => {
    await setQuota({ aiConversations: 5_000, aiCostMicros: 0, aiTopups: 0 });
    const c = await newConversation();
    expect((await reserveAi({ agencyId, workspaceId: agencyId, conversationId: c, period: PERIOD, reserveMicros: 1, base: AGENCY.ai })).ok).toBe(false);
    expect(await applyTopup({ agencyId, period: PERIOD, kind: "AI_TOPUP", refId: `cs_test_${agencyId}` })).toBe(true);
    expect(await applyTopup({ agencyId, period: PERIOD, kind: "AI_TOPUP", refId: `cs_test_${agencyId}` })).toBe(false);
    const row = await quotaRow(agencyId, PERIOD);
    expect(row.aiTopups).toBe(1);
    expect(aiCaps(row.aiTopups, AGENCY.ai).conversations).toBe(10_000);
    expect((await reserveAi({ agencyId, workspaceId: agencyId, conversationId: c, period: PERIOD, reserveMicros: 1, base: AGENCY.ai })).ok).toBe(true);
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

  it("AI stops at exactly 2,000 conversations", async () => {
    expect(await reserve(await newConv())).toBe(true);
    await set({ aiConversations: 1_999, aiCostMicros: 0 });
    expect(await reserve(await newConv())).toBe(true);
    expect(await reserve(await newConv())).toBe(false);
    expect((await quotaRow(bizId, PERIOD)).aiConversations).toBe(2_000);
  });

  it("AI stops at exactly $8 of cost, even under concurrent load", async () => {
    await set({ aiConversations: 0, aiCostMicros: 8_000_000 - 40_000 });
    const ids = await Promise.all(Array.from({ length: 30 }, () => newConv()));
    const ok = (await Promise.all(ids.map((id) => reserve(id, 4_000)))).filter(Boolean).length;
    expect(ok).toBe(10);
    expect((await quotaRow(bizId, PERIOD)).aiCostMicros).toBe(8_000_000);
  });

  it("a top-up adds the Agency-size block on top of the Business allowance", async () => {
    await set({ aiConversations: 2_000, aiCostMicros: 0, aiTopups: 0 });
    const c = await newConv();
    expect(await reserve(c)).toBe(false);
    expect(await applyTopup({ agencyId: bizId, period: PERIOD, kind: "AI_TOPUP", refId: `cs_biz_${bizId}` })).toBe(true);
    expect(aiCaps((await quotaRow(bizId, PERIOD)).aiTopups, base.ai).conversations).toBe(7_000);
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
