// Background worker: `npm run worker` (dev) or `node dist/worker.mjs` (Docker, OSTEL_ROLE=worker).
// Runs crawls, indexing, alert/report emails, SMS, pushes and webhook deliveries off the web process.
import { startWorker } from "@/lib/jobs";
import { log } from "@/lib/log";
import { loadJobHandlers, startSchedulers, workerOptions } from "@/lib/worker/handlers";
import { db } from "@/lib/db";
import { exitOnBadProductionEnv } from "@/lib/env";


async function main() {
  if (process.env.NODE_ENV === "production") exitOnBadProductionEnv("worker");
  const handlers = await loadJobHandlers();
  const opts = workerOptions();
  const stop = startWorker(handlers, opts);
  await startSchedulers();
  log.info("worker.start", { pid: process.pid, ...opts });

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info("worker.stop", { signal });
    const timer = setTimeout(() => process.exit(1), 25_000);
    await stop();
    await db.$disconnect().catch(() => {});
    clearTimeout(timer);
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("unhandledRejection", (err) => log.error("worker.unhandled", { error: err instanceof Error ? err.message : String(err) }));
}

main().catch((err) => {
  log.error("worker.crash", { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
