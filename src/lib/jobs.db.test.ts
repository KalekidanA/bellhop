import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Runs against the real database (skipped when none is configured).
const hasDb = !!process.env.DATABASE_URL;
vi.mock("server-only", () => ({}));

const { db } = await import("@/lib/db");
const { backoffMs, claimJob, maxAttempts, retryDeadJob, runJob, startWorker, workerStatus } = await import("./jobs");

// Our jobs get a runAt far in the past so they are claimed before any other test's jobs.
const PAST = new Date("2000-01-01T00:00:00Z");
const made: string[] = [];
const job = async (kind: string, payload: Record<string, string>, extra: { concurrencyKey?: string; runAt?: Date } = {}) => {
  const j = await db.job.create({ data: { kind, payload, runAt: extra.runAt ?? PAST, concurrencyKey: extra.concurrencyKey ?? null } });
  made.push(j.id);
  return j.id;
};

describe("backoffMs", () => {
  it("doubles from 30s, caps at 1h, jitters ±20%", () => {
    expect(backoffMs(1, () => 0.5)).toBe(30_000);
    expect(backoffMs(2, () => 0.5)).toBe(60_000);
    expect(backoffMs(4, () => 0.5)).toBe(240_000);
    expect(backoffMs(30, () => 0.5)).toBe(3_600_000);
    expect(backoffMs(1, () => 0)).toBe(24_000);
    expect(backoffMs(1, () => 1)).toBe(36_000);
  });
  it("per-kind attempt limits", () => {
    expect(maxAttempts("deliver_alert")).toBe(5);
    expect(maxAttempts("deliver_event")).toBe(1);
  });
});

describe.skipIf(!hasDb)("job queue (database)", () => {
  beforeAll(async () => {
    await db.job.deleteMany({ where: { runAt: { lte: PAST } } });
  });
  afterAll(async () => {
    await db.job.deleteMany({ where: { id: { in: made } } });
    await db.workerHeartbeat.deleteMany({ where: { host: "test" } });
  });

  it("retries with back-off, then dead-letters after the last attempt", async () => {
    const id = await job("deliver_alert", { t: "retry" });
    const failing = { deliver_alert: async () => Promise.reject(new Error("boom sk-abcdefghijklmnop")) };
    for (let attempt = 1; attempt <= 5; attempt++) {
      const claimed = await claimJob();
      expect(claimed?.id).toBe(id);
      expect(claimed?.attempts).toBe(attempt);
      const before = Date.now();
      await runJob(claimed!, failing);
      const row = await db.job.findUniqueOrThrow({ where: { id } });
      if (attempt < 5) {
        expect(row.status).toBe("QUEUED");
        const wait = row.runAt.getTime() - before;
        expect(wait).toBeGreaterThanOrEqual(backoffMs(attempt, () => 0) - 50);
        expect(wait).toBeLessThanOrEqual(backoffMs(attempt, () => 1) + 1000);
        expect(row.error).not.toContain("abcdefghijklmnop");
        await db.job.update({ where: { id }, data: { runAt: PAST } });
      } else {
        expect(row.status).toBe("DEAD");
      }
    }
    const next = await claimJob();
    expect(next?.id === id).toBe(false);
    if (next && !made.includes(next.id)) await db.job.update({ where: { id: next.id }, data: { status: "QUEUED", attempts: { decrement: 1 }, lockedAt: null } });

    expect(await retryDeadJob(id)).toBe(true);
    await db.job.update({ where: { id }, data: { runAt: PAST } });
    const again = await claimJob();
    expect(again?.id).toBe(id);
    await runJob(again!, { deliver_alert: async () => {} });
    expect((await db.job.findUniqueOrThrow({ where: { id } })).status).toBe("DONE");
  });

  it("never runs two jobs with the same concurrency key at once, and skips heavy jobs when asked", async () => {
    const a = await job("index_source", { sourceId: "s-a" }, { concurrencyKey: "crawl:test-ws" });
    const b = await job("index_source", { sourceId: "s-b" }, { concurrencyKey: "crawl:test-ws", runAt: new Date(PAST.getTime() + 1000) });
    const light = await job("deliver_alert", { t: "light" }, { runAt: new Date(PAST.getTime() + 2000) });

    expect((await claimJob({ heavy: false }))?.id).toBe(light);
    const first = await claimJob();
    expect(first?.id).toBe(a);
    const second = await claimJob();
    expect(second?.id === b).toBe(false);
    if (second && !made.includes(second.id)) await db.job.update({ where: { id: second.id }, data: { status: "QUEUED", attempts: { decrement: 1 }, lockedAt: null } });
    await runJob(first!, { index_source: async () => {} });
    expect((await claimJob())?.id).toBe(b);
  });

  it("keeps a long-running job's lock fresh, so it is never re-claimed as stale", async () => {
    const id = await job("index_source", { sourceId: "s_long" }, { concurrencyKey: "crawl:ws_long" });
    const claimed = await claimJob();
    expect(claimed?.id).toBe(id);
    // Pretend the claim happened 20 minutes ago (past STALE_MINUTES).
    await db.job.update({ where: { id }, data: { lockedAt: new Date(Date.now() - 20 * 60_000) } });
    let reclaimed: string | undefined;
    await runJob(claimed!, {
      index_source: async () => {
        await new Promise((r) => setTimeout(r, 120));
        reclaimed = (await claimJob())?.id;
      },
    }, { refreshMs: 30 });
    expect(reclaimed).not.toBe(id);
    expect((await db.job.findUniqueOrThrow({ where: { id } })).status).toBe("DONE");
  });

  it("concurrent claims hand each job to exactly one worker", async () => {
    const ids = await Promise.all(Array.from({ length: 10 }, (_, i) => job("deliver_alert", { t: `c${i}` })));
    const claimed = (await Promise.all(Array.from({ length: 10 }, () => claimJob()))).map((j) => j?.id);
    expect(new Set(claimed).size).toBe(10);
    expect(claimed.every((id) => id && ids.includes(id))).toBe(true);
  });

  it("the worker runs jobs, writes a heartbeat and reports healthy", async () => {
    await db.job.deleteMany({ where: { id: { in: made } } });
    const ran: string[] = [];
    const id = await job("deliver_alert", { t: "worker" });
    const stop = startWorker({ deliver_alert: async (p) => void ran.push(p.t!) }, { pollMs: 50, concurrency: 2 });
    for (let i = 0; i < 100 && !ran.includes("worker"); i++) await new Promise((r) => setTimeout(r, 50));
    expect(ran).toContain("worker");
    expect((await db.job.findUniqueOrThrow({ where: { id } })).status).toBe("DONE");
    const status = await workerStatus();
    expect(status.ok).toBe(true);
    expect(status.lastBeatAgeMs).toBeLessThan(5000);
    await stop();
  });
});
