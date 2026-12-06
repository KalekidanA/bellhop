import { db } from "@/lib/db";
import { workerStatus } from "@/lib/jobs";
import { realtimeStats } from "@/lib/realtime/bus";

export type Health = {
  ok: boolean;
  db: { ok: boolean; latencyMs: number | null };
  worker: { ok: boolean; lastBeatAgeMs: number | null; queued: number; deadLast24h: number } | { ok: false; error: string };
  realtime: { listening: boolean; streams: number };
  uptimeS: number;
  version: string;
};

/** DB round trip + worker heartbeat. `ok` only when both are fine (uptime monitors alert on 503). */
export async function checkHealth(now = new Date()): Promise<Health> {
  const started = performance.now();
  const dbOk = await db.$queryRaw`SELECT 1`.then(() => true, () => false);
  const latencyMs = dbOk ? Math.round(performance.now() - started) : null;
  const worker = dbOk ? await workerStatus(now).catch(() => ({ ok: false as const, error: "unavailable" })) : { ok: false as const, error: "database down" };
  const rt = realtimeStats();
  return {
    ok: dbOk && worker.ok,
    db: { ok: dbOk, latencyMs },
    worker,
    realtime: { listening: rt.listening, streams: rt.heartbeatStreams },
    uptimeS: Math.round(process.uptime()),
    version: process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) ?? process.env.npm_package_version ?? "dev",
  };
}
