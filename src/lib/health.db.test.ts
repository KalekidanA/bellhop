import { afterAll, describe, expect, it, vi } from "vitest";

// Runs against the real database (skipped when none is configured).
const hasDb = !!process.env.DATABASE_URL;
vi.mock("server-only", () => ({}));

const { db } = await import("@/lib/db");
const { checkHealth } = await import("./health");
const { GET } = await import("@/app/api/health/route");

const ID = `health-test-${process.pid}`;

describe.skipIf(!hasDb)("/api/health", () => {
  afterAll(async () => {
    await db.workerHeartbeat.deleteMany({ where: { id: ID } });
  });

  it("is healthy with a fresh worker heartbeat, unhealthy (503) once it goes stale", async () => {
    const now = new Date();
    await db.workerHeartbeat.upsert({ where: { id: ID }, create: { id: ID, host: "test", pid: 1, beatAt: now }, update: { beatAt: now } });
    const ok = await checkHealth(now);
    expect(ok.ok).toBe(true);
    expect(ok.db.ok).toBe(true);
    expect(ok.worker).toMatchObject({ ok: true });

    // A worker silent for 5 minutes (only ours exists in the future clock) counts as down.
    const later = new Date(Date.now() + 5 * 60_000);
    const stale = await checkHealth(later);
    expect(stale.ok).toBe(false);
    expect(stale.worker.ok).toBe(false);
    expect(stale.db.ok).toBe(true);
  });

  it("route answers 200 with the health JSON when everything is up", async () => {
    await db.workerHeartbeat.update({ where: { id: ID }, data: { beatAt: new Date() } });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, db: { ok: true }, worker: { ok: true } });
    expect(JSON.stringify(body)).not.toMatch(/postgres(ql)?:\/\//);
  });
});
