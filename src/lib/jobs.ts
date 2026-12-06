import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { redactError } from "@/lib/ai/keys";
import { log } from "@/lib/log";

export type JobKind = "index_source" | "embed_workspace" | "notify_escalation" | "deliver_alert" | "email_reply" | "deliver_sms" | "client_report" | "weekly_summary" | "deliver_event" | "notify_push" | "deliver_push";
export type JobRow = { id: string; kind: string; payload: Prisma.JsonValue; attempts: number };
export type Handler = (payload: Record<string, string>) => Promise<void>;

/** Crawling/embedding: long-running, limited to a few worker slots and one per workspace at a time. */
export const HEAVY_KINDS: readonly JobKind[] = ["index_source", "embed_workspace"];
const DEFAULT_MAX_ATTEMPTS = 5;
// deliver_event schedules its own long retries (one attempt per job).
const MAX_ATTEMPTS: Partial<Record<JobKind, number>> = { deliver_event: 1, deliver_push: 3 };
const STALE_MINUTES = 15;
const BACKOFF_BASE_MS = 30_000;
const BACKOFF_MAX_MS = 60 * 60_000;

export const maxAttempts = (kind: string) => MAX_ATTEMPTS[kind as JobKind] ?? DEFAULT_MAX_ATTEMPTS;

/** Exponential back-off: 30s, 1m, 2m, 4m… capped at 1h, with ±20% jitter so retries don't stampede. */
export function backoffMs(attempts: number, random = Math.random) {
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempts - 1));
  return Math.round(base * (0.8 + 0.4 * random()));
}

async function concurrencyKeyFor(kind: JobKind, payload: Record<string, string>) {
  if (kind === "embed_workspace" && payload.workspaceId) return `crawl:${payload.workspaceId}`;
  if (kind === "index_source" && payload.sourceId) {
    const s = await db.knowledgeSource.findUnique({ where: { id: payload.sourceId }, select: { workspaceId: true } });
    return s ? `crawl:${s.workspaceId}` : null;
  }
  return null;
}

/** Queue a job unless one with the same first payload value is already waiting (`dedupe: false` always queues). */
export async function enqueueJob(kind: JobKind, payload: Record<string, string>, { dedupe = true, runAt }: { dedupe?: boolean; runAt?: Date } = {}) {
  if (dedupe) {
    const [key, value] = Object.entries(payload)[0]!;
    const waiting = await db.job.findFirst({
      where: { kind, status: "QUEUED", payload: { path: [key], equals: value } },
      select: { id: true },
    });
    if (waiting) return;
  }
  const concurrencyKey = await concurrencyKeyFor(kind, payload);
  await db.job.create({ data: { kind, payload, concurrencyKey, ...(runAt && { runAt }) } });
}

// FOR UPDATE SKIP LOCKED lets several workers poll the same table safely; stale RUNNING jobs (a
// crashed worker) are picked up again. Jobs sharing a concurrencyKey with a live RUNNING job wait.
// The advisory lock serializes claims so two workers can't start two jobs with the same key.
export async function claimJob({ heavy = true }: { heavy?: boolean } = {}): Promise<JobRow | null> {
  const heavyKinds = heavy ? [] : [...HEAVY_KINDS];
  const [, rows] = await db.$transaction([
    db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('ostel_job_claim'))`,
    db.$queryRaw<JobRow[]>`
      UPDATE "Job" SET status = 'RUNNING', "lockedAt" = now(), attempts = attempts + 1, "updatedAt" = now()
      WHERE id = (
        SELECT j.id FROM "Job" j
        WHERE ((j.status = 'QUEUED' AND j."runAt" <= now())
            OR (j.status = 'RUNNING' AND j."lockedAt" < now() - make_interval(mins => ${STALE_MINUTES})))
          AND NOT (j.kind = ANY(${heavyKinds}::text[]))
          AND (j."concurrencyKey" IS NULL OR NOT EXISTS (
            SELECT 1 FROM "Job" r
            WHERE r."concurrencyKey" = j."concurrencyKey" AND r.status = 'RUNNING' AND r.id <> j.id
              AND r."lockedAt" >= now() - make_interval(mins => ${STALE_MINUTES})))
        ORDER BY j."runAt" LIMIT 1
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, kind, payload, attempts`,
  ]);
  return rows[0] ?? null;
}

/** Runs one claimed job: DONE on success, re-queued with back-off on failure, DEAD once out of attempts. */
/** While a job runs, its lock is refreshed this often, so a long crawl is never mistaken for a stale one (STALE_MINUTES). */
export const LOCK_REFRESH_MS = 60_000;

export async function runJob(job: JobRow, handlers: Record<string, Handler>, { refreshMs = LOCK_REFRESH_MS }: { refreshMs?: number } = {}) {
  const started = Date.now();
  const keepAlive = setInterval(() => {
    db.job.updateMany({ where: { id: job.id, status: "RUNNING" }, data: { lockedAt: new Date() } }).catch(() => {});
  }, refreshMs);
  try {
    const handler = handlers[job.kind];
    if (!handler) throw new Error(`Unknown job kind ${job.kind}`);
    await handler(job.payload as Record<string, string>);
    await db.job.update({ where: { id: job.id }, data: { status: "DONE", lockedAt: null, error: null } });
    log.info("job.done", { id: job.id, kind: job.kind, ms: Date.now() - started });
  } catch (err) {
    const dead = job.attempts >= maxAttempts(job.kind);
    await db.job.update({
      where: { id: job.id },
      data: {
        status: dead ? "DEAD" : "QUEUED",
        lockedAt: null,
        error: redactError(err),
        ...(!dead && { runAt: new Date(Date.now() + backoffMs(job.attempts)) }),
      },
    });
    log[dead ? "error" : "warn"](dead ? "job.dead" : "job.retry", { id: job.id, kind: job.kind, attempts: job.attempts, error: redactError(err) });
  } finally {
    clearInterval(keepAlive);
  }
}

/** Puts a dead-lettered job back in the queue with fresh attempts. */
export async function retryDeadJob(id: string) {
  const { count } = await db.job.updateMany({ where: { id, status: "DEAD" }, data: { status: "QUEUED", attempts: 0, runAt: new Date(), error: null } });
  return count > 0;
}

export type WorkerOptions = { pollMs?: number; concurrency?: number; heavySlots?: number; heartbeat?: boolean };

/**
 * Polls the jobs table with `concurrency` parallel slots, at most `heavySlots` of them on crawls,
 * so a big crawl never holds up alert emails or webhook deliveries. Returns a stop function that
 * waits for running jobs to finish.
 */
export function startWorker(handlers: Record<string, Handler>, opts: WorkerOptions = {}) {
  const g = globalThis as unknown as { ostelWorker?: () => Promise<void> };
  if (g.ostelWorker) return g.ostelWorker;
  const { pollMs = 1000, concurrency = 4, heavySlots = Math.max(1, Math.floor(concurrency / 2)), heartbeat = true } = opts;
  let stopped = false;
  let heavyRunning = 0;
  const running = new Set<Promise<void>>();

  const fill = async () => {
    while (!stopped && running.size < concurrency) {
      const job = await claimJob({ heavy: heavyRunning < heavySlots });
      if (!job) return;
      const heavy = HEAVY_KINDS.includes(job.kind as JobKind);
      if (heavy) heavyRunning++;
      const p = runJob(job, handlers).finally(() => {
        if (heavy) heavyRunning--;
        running.delete(p);
        if (!stopped) void tick();
      });
      running.add(p);
    }
  };
  let filling: Promise<void> | null = null;
  const tick = () =>
    (filling ??= fill()
      .then(async () => {
        // Keep the table small: finished jobs older than a week go (dead ones stay for inspection).
        if (Math.random() < 0.01) await db.job.deleteMany({ where: { status: "DONE", updatedAt: { lt: new Date(Date.now() - 7 * 864e5) } } });
      })
      .catch((err) => log.error("worker.poll", { error: redactError(err) }))
      .finally(() => {
        filling = null;
      }));
  const poll = setInterval(() => void tick(), pollMs);
  poll.unref?.();
  void tick();

  const id = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  const beat = () =>
    db.workerHeartbeat
      .upsert({ where: { id }, create: { id, host: hostname(), pid: process.pid }, update: { beatAt: new Date() } })
      .then(() => db.workerHeartbeat.deleteMany({ where: { beatAt: { lt: new Date(Date.now() - 864e5) } } }))
      .catch((err) => log.error("worker.heartbeat", { error: redactError(err) }));
  const beats = heartbeat ? setInterval(() => void beat(), HEARTBEAT_MS) : null;
  beats?.unref?.();
  if (heartbeat) void beat();

  g.ostelWorker = async () => {
    stopped = true;
    clearInterval(poll);
    if (beats) clearInterval(beats);
    await Promise.allSettled([...running]);
    if (heartbeat) await db.workerHeartbeat.delete({ where: { id } }).catch(() => {});
    g.ostelWorker = undefined;
  };
  return g.ostelWorker;
}

export const HEARTBEAT_MS = 10_000;
/** A worker whose last heartbeat is older than this counts as down. */
export const HEARTBEAT_STALE_MS = 60_000;

export async function workerStatus(now = new Date()) {
  const last = await db.workerHeartbeat.findFirst({ orderBy: { beatAt: "desc" }, select: { beatAt: true } });
  const ageMs = last ? now.getTime() - last.beatAt.getTime() : null;
  const [queued, dead] = await Promise.all([
    db.job.count({ where: { status: "QUEUED", runAt: { lte: now } } }),
    db.job.count({ where: { status: "DEAD", updatedAt: { gt: new Date(now.getTime() - 864e5) } } }),
  ]);
  return { ok: ageMs !== null && ageMs < HEARTBEAT_STALE_MS, lastBeatAgeMs: ageMs, queued, deadLast24h: dead };
}
