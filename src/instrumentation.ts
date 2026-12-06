import type { Instrumentation } from "next";

// Background jobs run in the separate worker process (`npm run worker`). OSTEL_WORKER=inline runs
// them inside the web server instead (handy for a single-process dev setup or tiny deploys);
// in development that is the default unless OSTEL_WORKER=off.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { exitOnBadProductionEnv } = await import("./lib/env");
    exitOnBadProductionEnv("web");
  }
  const mode = process.env.OSTEL_WORKER ?? (process.env.NODE_ENV === "production" ? "off" : "inline");
  if (mode !== "inline") return;
  const [{ startWorker }, { loadJobHandlers, startSchedulers, workerOptions }] = await Promise.all([import("./lib/jobs"), import("./lib/worker/handlers")]);
  startWorker(await loadJobHandlers(), workerOptions());
  await startSchedulers();
}

export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { log } = await import("./lib/log");
  log.error("request.error", {
    error: err instanceof Error ? err.message : String(err),
    digest: (err as { digest?: string }).digest,
    method: request.method,
    path: request.path.split("?")[0],
    route: context.routePath,
    kind: context.routeType,
  });
};
