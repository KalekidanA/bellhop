import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { claimFoundingSlot, confirmFoundingSlot, foundingSpotsLeft, RESERVATION_MS, releaseExpiredSlots, releaseSlot } from "./founding";

// Real Postgres; each test uses its own pool so it never touches the production counter.
const hasDb = !!process.env.DATABASE_URL;
const pools: string[] = [];
const newPool = () => {
  const p = `test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  pools.push(p);
  return p;
};
const ws = (n: number) => `ws_${n}_${Math.random().toString(36).slice(2, 8)}`;
const confirmedCount = (pool: string) => db.foundingSlot.count({ where: { pool, status: "CONFIRMED" } });
const MIN = 60_000;

describe.skipIf(!hasDb)("founding slots (database)", () => {
  afterAll(async () => {
    await db.foundingSlot.deleteMany({ where: { pool: { in: pools } } });
    await db.foundingCounter.deleteMany({ where: { id: { in: pools } } });
  });

  it("never gives out more than 100 places under 50 concurrent checkouts", async () => {
    const pool = newPool();
    const opts = { limit: 100, pool };
    // 70 already taken and confirmed.
    for (let i = 0; i < 70; i++) {
      const id = ws(i);
      expect((await claimFoundingSlot(id, opts)).ok).toBe(true);
      expect(await confirmFoundingSlot(id, opts)).toBe(true);
    }
    const ids = Array.from({ length: 50 }, (_, i) => ws(100 + i));
    const results = await Promise.all(ids.map((id) => claimFoundingSlot(id, opts)));
    const won = ids.filter((_, i) => results[i]!.ok);
    expect(won.length).toBe(30);
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === "sold_out")).toBe(true);
    expect(await foundingSpotsLeft(opts)).toBe(0);
    // Everyone confirms at once (webhooks), including losers trying to sneak in.
    const confirmed = await Promise.all(ids.map((id) => confirmFoundingSlot(id, opts)));
    expect(confirmed.filter(Boolean).length).toBe(30);
    expect(await confirmedCount(pool)).toBe(100);
    expect((await db.foundingCounter.findUnique({ where: { id: pool } }))!.taken).toBe(100);
  });

  it("a workspace re-opening checkout keeps one reservation", async () => {
    const pool = newPool();
    const opts = { limit: 2, pool };
    const a = ws(1);
    expect((await claimFoundingSlot(a, opts)).ok).toBe(true);
    expect((await claimFoundingSlot(a, opts)).ok).toBe(true);
    expect(await foundingSpotsLeft(opts)).toBe(1);
  });

  it("reservations expire (30 min checkout + 5 min grace) and free the place", async () => {
    const pool = newPool();
    const t0 = new Date("2026-12-05T12:00:00Z");
    const opts = { limit: 1, pool };
    const a = ws(1);
    const b = ws(2);
    const r = await claimFoundingSlot(a, { ...opts, now: t0 });
    expect(r.ok && r.expiresAt.getTime() - t0.getTime()).toBe(RESERVATION_MS);
    expect(RESERVATION_MS).toBe(35 * MIN);
    expect((await claimFoundingSlot(b, { ...opts, now: new Date(t0.getTime() + 34 * MIN) })).ok).toBe(false);
    expect(await foundingSpotsLeft({ ...opts, now: new Date(t0.getTime() + 34 * MIN) })).toBe(0);
    expect(await releaseExpiredSlots({ pool, now: new Date(t0.getTime() + 36 * MIN) })).toBe(1);
    expect(await releaseExpiredSlots({ pool, now: new Date(t0.getTime() + 36 * MIN) })).toBe(0);
    expect((await claimFoundingSlot(b, { ...opts, now: new Date(t0.getTime() + 36 * MIN) })).ok).toBe(true);
    // A's late webhook finds the place gone and the pool full: not founding.
    expect(await confirmFoundingSlot(a, { ...opts, now: new Date(t0.getTime() + 37 * MIN) })).toBe(false);
    expect(await confirmedCount(pool)).toBe(0);
    expect(await confirmFoundingSlot(b, { ...opts, now: new Date(t0.getTime() + 37 * MIN) })).toBe(true);
    expect(await confirmedCount(pool)).toBe(1);
  });

  it("an abandoned checkout (session expired) gives the place back at once", async () => {
    const pool = newPool();
    const opts = { limit: 1, pool };
    const a = ws(1);
    await claimFoundingSlot(a, opts);
    expect(await releaseSlot(a, { pool })).toBe(true);
    expect(await foundingSpotsLeft(opts)).toBe(1);
    // Confirmed places are never released.
    await claimFoundingSlot(a, opts);
    await confirmFoundingSlot(a, opts);
    expect(await releaseSlot(a, { pool })).toBe(false);
    expect(await foundingSpotsLeft(opts)).toBe(0);
  });

  it("after cancelling, the same workspace can't claim founding again", async () => {
    const pool = newPool();
    const opts = { limit: 10, pool };
    const a = ws(1);
    await claimFoundingSlot(a, opts);
    await confirmFoundingSlot(a, opts);
    const again = await claimFoundingSlot(a, opts);
    expect(again).toEqual({ ok: false, reason: "used" });
    expect(await foundingSpotsLeft(opts)).toBe(9);
  });
});
