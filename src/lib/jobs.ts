import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import { redactError } from "@/lib/ai/keys";

export type JobKind = "index_source" | "embed_workspace" | "notify_escalation" | "deliver_alert" | "email_reply" | "deliver_sms" | "client_report" | "weekly_summary" | "deliver_event" | "notify_push" | "deliver_push";
type JobRow = { id: string; kind: string; payload: Prisma.JsonValue; attempts: number };
type Handler = (payload: Record<string, string>) => Promise<void>;

const MAX_ATTEMPTS = 3;
const STALE_MINUTES = 15;

/** Queue a job unless one with the same first payload value is already waiting (`dedupe: false` always queues). */
export async function enqueueJob(kind: JobKind, payload: Record<string, string>, { dedupe = true, runAt }: { dedupe?: boolean; runAt?: Date } = {}) {
  if (!dedupe) return void (await db.job.create({ data: { kind, payload, ...(runAt && { runAt }) } }));
  const [key, value] = Object.entries(payload)[0]!;
  const waiting = await db.job.findFirst({
    where: { kind, status: "QUEUED", payload: { path: [key], equals: value } },
    select: { id: true },
  });
  if (!waiting) await db.job.create({ data: { kind, payload, ...(runAt && { runAt }) } });
}

// FOR UPDATE SKIP LOCKED lets several workers poll the same table safely. Stale RUNNING jobs
// (a crashed worker) are picked up again.
export async function claimJob(): Promise<JobRow | null> {
  const rows = await db.$queryRaw<JobRow[]>`
    UPDATE "Job" SET status = 'RUNNING', "lockedAt" = now(), attempts = attempts + 1, "updatedAt" = now()
    WHERE id = (
      SELECT id FROM "Job"
      WHERE (status = 'QUEUED' AND "runAt" <= now())
         OR (status = 'RUNNING' AND "lockedAt" < now() - make_interval(mins => ${STALE_MINUTES}))
      ORDER BY "runAt" LIMIT 1
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, kind, payload, attempts`;
  return rows[0] ?? null;
}

export async function runJob(job: JobRow, handlers: Record<string, Handler>) {
  try {
    const handler = handlers[job.kind];
    if (!handler) throw new Error(`Unknown job kind ${job.kind}`);
    await handler(job.payload as Record<string, string>);
    await db.job.update({ where: { id: job.id }, data: { status: "DONE", lockedAt: null, error: null } });
  } catch (err) {
    const retry = job.attempts < MAX_ATTEMPTS;
    await db.job.update({
      where: { id: job.id },
      data: {
        status: retry ? "QUEUED" : "FAILED",
        lockedAt: null,
        error: redactError(err),
        runAt: new Date(Date.now() + 30_000 * 2 ** (job.attempts - 1)),
      },
    });
  }
}

const state = globalThis as unknown as { ostelWorker?: boolean };

/** Polls the jobs table in this process. Safe to call more than once. */
export function startWorker(handlers: Record<string, Handler>, pollMs = 2000) {
  if (state.ostelWorker) return;
  state.ostelWorker = true;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      for (let job = await claimJob(); job; job = await claimJob()) await runJob(job, handlers);
      // Keep the table small: finished jobs older than a week go.
      if (Math.random() < 0.01) await db.job.deleteMany({ where: { status: "DONE", updatedAt: { lt: new Date(Date.now() - 7 * 864e5) } } });
    } catch (err) {
      console.error("[worker]", redactError(err));
    } finally {
      busy = false;
    }
  };
  setInterval(tick, pollMs).unref();
  void tick();
}
