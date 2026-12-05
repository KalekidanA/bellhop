export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { productionEnvProblems } = await import("./lib/env");
    const { errors, warnings } = productionEnvProblems();
    for (const w of warnings) console.warn(`[bellhop] ${w}`);
    if (errors.length) {
      console.error(`[bellhop] Can't start:\n- ${errors.join("\n- ")}`);
      process.exit(1);
    }
  }
  // One in-process worker polls the jobs table. Set BELLHOP_WORKER=off on extra web replicas if you only want one.
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.BELLHOP_WORKER === "off") return;
  const [{ startWorker }, { jobHandlers }, { sendEscalationAlerts, deliverAlert }] = await Promise.all([
    import("./lib/jobs"),
    import("./lib/knowledge/indexer"),
    import("./lib/alerts"),
  ]);
  startWorker({ ...jobHandlers, notify_escalation: sendEscalationAlerts, deliver_alert: deliverAlert });
}
