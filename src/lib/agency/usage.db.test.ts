import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { aiCaps } from "./quota";
import { applyTopup, quotaRow, reserveAi, reserveSms, settleAi } from "./usage";

// Runs against the real database (CI has Postgres + migrations). Skipped when none is configured.
const hasDb = !!process.env.DATABASE_URL;
const PERIOD = "2026-12-01";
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
    expect((await reserveAi({ agencyId, workspaceId: agencyId, conversationId: first, period: PERIOD, reserveMicros: 10 })).ok).toBe(true);
    await setQuota({ aiConversations: 4_999, aiCostMicros: 0 });
    const c5000 = await newConversation();
    expect((await reserveAi({ agencyId, workspaceId: agencyId, conversationId: c5000, period: PERIOD, reserveMicros: 10 })).ok).toBe(true);
    expect((await quotaRow(agencyId, PERIOD)).aiConversations).toBe(5_000);
    const c5001 = await newConversation();
    expect((await reserveAi({ agencyId, workspaceId: agencyId, conversationId: c5001, period: PERIOD, reserveMicros: 10 })).ok).toBe(false);
    expect((await quotaRow(agencyId, PERIOD)).aiConversations).toBe(5_000);
    // The refused conversation was not marked as counted.
    expect((await db.conversation.findUnique({ where: { id: c5001 } }))!.platformAiPeriod).toBeNull();
    // A conversation already counted this period may keep going (cost permitting).
    expect((await reserveAi({ agencyId, workspaceId: agencyId, conversationId: c5000, period: PERIOD, reserveMicros: 10 })).ok).toBe(true);
  });

  it("AI stops at exactly $15 of cost; settling at the real cost frees the difference", async () => {
    await setQuota({ aiConversations: 0, aiCostMicros: 15_000_000 - 1_000 });
    const c = await newConversation();
    const r = await reserveAi({ agencyId, workspaceId: agencyId, conversationId: c, period: PERIOD, reserveMicros: 1_000 });
    expect(r.ok).toBe(true);
    expect((await quotaRow(agencyId, PERIOD)).aiCostMicros).toBe(15_000_000);
    expect((await reserveAi({ agencyId, workspaceId: agencyId, conversationId: c, period: PERIOD, reserveMicros: 1 })).ok).toBe(false);
    if (r.ok) await settleAi({ agencyId, period: PERIOD, ledgerId: r.ledgerId, reservedMicros: 1_000, actualMicros: 400 });
    expect((await quotaRow(agencyId, PERIOD)).aiCostMicros).toBe(15_000_000 - 600);
    const ledger = await db.usageLedger.findUnique({ where: { id: r.ok ? r.ledgerId : "" } });
    expect(ledger!.costMicros).toBe(400);
    // Unknown real cost keeps the full reservation.
    const r2 = await reserveAi({ agencyId, workspaceId: agencyId, conversationId: c, period: PERIOD, reserveMicros: 600 });
    if (r2.ok) await settleAi({ agencyId, period: PERIOD, ledgerId: r2.ledgerId, reservedMicros: 600, actualMicros: null });
    expect((await quotaRow(agencyId, PERIOD)).aiCostMicros).toBe(15_000_000);
  });

  it("never exceeds the cap under concurrent load", async () => {
    await setQuota({ aiConversations: 4_990, aiCostMicros: 15_000_000 - 50_000 });
    const ids = await Promise.all(Array.from({ length: 40 }, () => newConversation()));
    const results = await Promise.all(
      ids.map((conversationId) => reserveAi({ agencyId, workspaceId: agencyId, conversationId, period: PERIOD, reserveMicros: 4_000 })),
    );
    const row = await quotaRow(agencyId, PERIOD);
    const caps = aiCaps(row.aiTopups);
    expect(row.aiConversations).toBeLessThanOrEqual(caps.conversations);
    expect(row.aiCostMicros).toBeLessThanOrEqual(caps.costMicros);
    expect(results.filter((r) => r.ok).length).toBe(10); // 50_000 / 4_000 → 12 by cost, 10 by conversations
  });

  it("a top-up raises the cap once per payment", async () => {
    await setQuota({ aiConversations: 5_000, aiCostMicros: 0, aiTopups: 0 });
    const c = await newConversation();
    expect((await reserveAi({ agencyId, workspaceId: agencyId, conversationId: c, period: PERIOD, reserveMicros: 1 })).ok).toBe(false);
    expect(await applyTopup({ agencyId, period: PERIOD, kind: "AI_TOPUP", refId: `cs_test_${agencyId}` })).toBe(true);
    expect(await applyTopup({ agencyId, period: PERIOD, kind: "AI_TOPUP", refId: `cs_test_${agencyId}` })).toBe(false);
    const row = await quotaRow(agencyId, PERIOD);
    expect(row.aiTopups).toBe(1);
    expect(aiCaps(row.aiTopups).conversations).toBe(10_000);
    expect((await reserveAi({ agencyId, workspaceId: agencyId, conversationId: c, period: PERIOD, reserveMicros: 1 })).ok).toBe(true);
  });

  it("SMS stops at 300 and a retried send is not counted twice", async () => {
    await setQuota({ smsUsed: 298, smsTopups: 0 });
    expect(await reserveSms({ agencyId, period: PERIOD, refId: `sms1_${agencyId}` })).toBe("ok");
    expect(await reserveSms({ agencyId, period: PERIOD, refId: `sms1_${agencyId}` })).toBe("duplicate");
    expect(await reserveSms({ agencyId, period: PERIOD, refId: `sms2_${agencyId}` })).toBe("ok");
    expect(await reserveSms({ agencyId, period: PERIOD, refId: `sms3_${agencyId}` })).toBe("exhausted");
    expect((await quotaRow(agencyId, PERIOD)).smsUsed).toBe(300);
    expect(await applyTopup({ agencyId, period: PERIOD, kind: "SMS_TOPUP", refId: `cs_sms_${agencyId}` })).toBe(true);
    expect(await reserveSms({ agencyId, period: PERIOD, refId: `sms3_${agencyId}` })).toBe("ok");
  });
});
