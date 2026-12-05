import { db } from "@/lib/db";
import { AI_BLOCK, SMS_BLOCK, type AiAllowance } from "./quota";

/**
 * Pooled usage per paying workspace (an Agency and its clients, or one Business workspace; the
 * pool's id is called `agencyId` for both). Every counter moves through a single conditional UPDATE whose WHERE clause
 * is the cap, so concurrent requests can never push usage past it (row lock serialises them).
 */

class CapReached extends Error {}

export async function ensureQuota(agencyId: string, period: string) {
  await db.$executeRaw`INSERT INTO "UsageQuota" ("agencyId", period) VALUES (${agencyId}, ${period}) ON CONFLICT DO NOTHING`;
}

export async function quotaRow(agencyId: string, period: string) {
  await ensureQuota(agencyId, period);
  return db.usageQuota.findUniqueOrThrow({ where: { agencyId_period: { agencyId, period } } });
}

export type AiReservation = { ok: true; ledgerId: string; newConversation: boolean } | { ok: false };

/**
 * Reserves the worst-case cost of one Ostel AI reply (and one conversation the first time this
 * conversation is answered this period). Refused, nothing changes.
 */
export async function reserveAi(o: { agencyId: string; workspaceId: string; conversationId: string; period: string; reserveMicros: number; base: AiAllowance }): Promise<AiReservation> {
  const base = o.base;
  await ensureQuota(o.agencyId, o.period);
  const reserve = Math.max(1, Math.ceil(o.reserveMicros));
  try {
    return await db.$transaction(async (tx) => {
      const newConv = await tx.$executeRaw`
        UPDATE "Conversation" SET "platformAiPeriod" = ${o.period}
        WHERE id = ${o.conversationId} AND "platformAiPeriod" IS DISTINCT FROM ${o.period}`;
      const updated = await tx.$executeRaw`
        UPDATE "UsageQuota"
        SET "aiConversations" = "aiConversations" + ${newConv}, "aiCostMicros" = "aiCostMicros" + ${reserve}
        WHERE "agencyId" = ${o.agencyId} AND period = ${o.period}
          AND "aiConversations" + ${newConv} <= ${base.conversations}::int + ${AI_BLOCK.conversations}::int * "aiTopups"
          AND "aiCostMicros" + ${reserve} <= ${base.costMicros}::int + ${AI_BLOCK.costMicros}::int * "aiTopups"`;
      if (!updated) throw new CapReached();
      const row = await tx.usageLedger.create({
        data: { agencyId: o.agencyId, workspaceId: o.workspaceId, period: o.period, kind: "AI_CALL", units: newConv, costMicros: reserve, refId: null },
        select: { id: true },
      });
      return { ok: true as const, ledgerId: row.id, newConversation: newConv > 0 };
    });
  } catch (e) {
    if (e instanceof CapReached) return { ok: false };
    throw e;
  }
}

/** Replaces a reservation with the provider-reported cost. Unknown cost (null) keeps the reservation. */
export async function settleAi(o: { agencyId: string; period: string; ledgerId: string; reservedMicros: number; actualMicros: number | null }) {
  if (o.actualMicros == null) return;
  const reserved = Math.max(1, Math.ceil(o.reservedMicros));
  const actual = Math.max(0, Math.ceil(o.actualMicros));
  if (actual > reserved) console.warn(`[usage] AI call cost ${actual}µ$ above its reservation ${reserved}µ$`);
  await db.$transaction([
    db.$executeRaw`
      UPDATE "UsageQuota" SET "aiCostMicros" = GREATEST(0, "aiCostMicros" + ${actual - reserved})
      WHERE "agencyId" = ${o.agencyId} AND period = ${o.period}`,
    db.usageLedger.update({ where: { id: o.ledgerId }, data: { costMicros: actual } }),
  ]);
}

/** Counts one text against the pool. `refId` makes job retries idempotent. */
export async function reserveSms(o: { agencyId: string; period: string; refId: string; workspaceId?: string; base: number }): Promise<"ok" | "duplicate" | "exhausted"> {
  const base = o.base;
  await ensureQuota(o.agencyId, o.period);
  try {
    return await db.$transaction(async (tx) => {
      const inserted = await tx.$executeRaw`
        INSERT INTO "UsageLedger" (id, "agencyId", "workspaceId", period, kind, units, "costMicros", "refId")
        VALUES (${crypto.randomUUID()}, ${o.agencyId}, ${o.workspaceId ?? null}, ${o.period}, 'SMS', 1, 0, ${o.refId})
        ON CONFLICT ("kind", "refId") DO NOTHING`;
      if (!inserted) return "duplicate" as const;
      const updated = await tx.$executeRaw`
        UPDATE "UsageQuota" SET "smsUsed" = "smsUsed" + 1
        WHERE "agencyId" = ${o.agencyId} AND period = ${o.period} AND "smsUsed" + 1 <= ${base}::int + ${SMS_BLOCK}::int * "smsTopups"`;
      if (!updated) throw new CapReached();
      return "ok" as const;
    });
  } catch (e) {
    if (e instanceof CapReached) return "exhausted";
    throw e;
  }
}

/** A text that the provider definitely didn't send (and won't bill) is given back. */
export async function refundSms(o: { agencyId: string; period: string; refId: string }) {
  await db.$transaction(async (tx) => {
    const { count } = await tx.usageLedger.deleteMany({ where: { kind: "SMS", refId: o.refId } });
    if (count) await tx.$executeRaw`UPDATE "UsageQuota" SET "smsUsed" = GREATEST(0, "smsUsed" - 1) WHERE "agencyId" = ${o.agencyId} AND period = ${o.period}`;
  });
}

/** Applies a paid top-up once per payment (`refId` = Checkout Session id). */
export async function applyTopup(o: { agencyId: string; period: string; kind: "AI_TOPUP" | "SMS_TOPUP"; refId: string }) {
  await ensureQuota(o.agencyId, o.period);
  return db.$transaction(async (tx) => {
    const inserted = await tx.$executeRaw`
      INSERT INTO "UsageLedger" (id, "agencyId", period, kind, units, "costMicros", "refId")
      VALUES (${crypto.randomUUID()}, ${o.agencyId}, ${o.period}, ${o.kind}::"UsageKind", 1, 0, ${o.refId})
      ON CONFLICT ("kind", "refId") DO NOTHING`;
    if (!inserted) return false;
    if (o.kind === "AI_TOPUP")
      await tx.$executeRaw`UPDATE "UsageQuota" SET "aiTopups" = "aiTopups" + 1, "aiAlert80At" = NULL, "aiAlert100At" = NULL WHERE "agencyId" = ${o.agencyId} AND period = ${o.period}`;
    else await tx.$executeRaw`UPDATE "UsageQuota" SET "smsTopups" = "smsTopups" + 1, "smsAlert100At" = NULL WHERE "agencyId" = ${o.agencyId} AND period = ${o.period}`;
    return true;
  });
}

/** Claims a usage alert once per period. Returns true for the caller that should send it. */
export async function claimAlert(agencyId: string, period: string, field: "aiAlert80At" | "aiAlert100At" | "smsAlert100At") {
  const { count } = await db.usageQuota.updateMany({ where: { agencyId, period, [field]: null }, data: { [field]: new Date() } });
  return count > 0;
}

/** Included-AI replies in the last hour for the burst limits: this visitor's (in this workspace) and the whole workspace's. */
export async function aiBurstCounts(workspaceId: string, visitorId: string, now = new Date()) {
  const since = new Date(now.getTime() - 60 * 60_000);
  const [row] = await db.$queryRaw<{ visitor: bigint; workspace: bigint }[]>`
    SELECT count(*) FILTER (WHERE c."visitorId" = ${visitorId}) AS visitor, count(*) AS workspace
    FROM "Message" m JOIN "Conversation" c ON c.id = m."conversationId"
    WHERE c."workspaceId" = ${workspaceId} AND m."platformAi" AND m.sender = 'AI' AND m."createdAt" > ${since}`;
  return { visitorReplies: Number(row?.visitor ?? 0), workspaceReplies: Number(row?.workspace ?? 0) };
}
