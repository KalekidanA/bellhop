import { db } from "@/lib/db";
import { DEMO_POOL } from "./limits";

/**
 * Global demo AI spend per UTC day. A reply reserves its worst-case cost with one conditional UPDATE
 * (so concurrent demos can't pass the cap), then settles to the real cost. Both land in the UsageLedger.
 */
export async function reserveDemoBudget(o: { day: string; micros: number; capMicros: number }): Promise<{ ledgerId: string } | null> {
  const micros = Math.max(1, Math.ceil(o.micros));
  await db.$executeRaw`INSERT INTO "DemoBudget" (day) VALUES (${o.day}) ON CONFLICT DO NOTHING`;
  return db.$transaction(async (tx) => {
    const updated = await tx.$executeRaw`
      UPDATE "DemoBudget" SET "costMicros" = "costMicros" + ${micros}
      WHERE day = ${o.day} AND "costMicros" + ${micros} <= ${Math.floor(o.capMicros)}`;
    if (!updated) return null;
    const row = await tx.usageLedger.create({
      data: { agencyId: DEMO_POOL, period: o.day, kind: "DEMO_AI", units: 1, costMicros: micros, refId: null, workspaceId: null },
      select: { id: true },
    });
    return { ledgerId: row.id };
  });
}

/** Replaces the reservation with the real cost; unknown cost (null) keeps the reservation. */
export async function settleDemoBudget(o: { day: string; ledgerId: string; reservedMicros: number; actualMicros: number | null }) {
  if (o.actualMicros == null) return;
  const reserved = Math.max(1, Math.ceil(o.reservedMicros));
  const actual = Math.max(0, Math.ceil(o.actualMicros));
  await db.$transaction([
    db.$executeRaw`UPDATE "DemoBudget" SET "costMicros" = GREATEST(0, "costMicros" + ${actual - reserved}) WHERE day = ${o.day}`,
    db.$executeRaw`UPDATE "UsageLedger" SET "costMicros" = ${actual} WHERE id = ${o.ledgerId}`,
  ]);
}

export async function demoSpentMicros(day: string) {
  return (await db.demoBudget.findUnique({ where: { day } }))?.costMicros ?? 0;
}
