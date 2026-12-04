export async function register() {
  // One in-process worker polls the jobs table. Set BELLHOP_WORKER=off on extra web replicas if you only want one.
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.BELLHOP_WORKER === "off") return;
  const [{ startWorker }, { jobHandlers }, { sendEscalationAlerts, deliverAlert }] = await Promise.all([
    import("./lib/jobs"),
    import("./lib/knowledge/indexer"),
    import("./lib/alerts"),
  ]);
  startWorker({ ...jobHandlers, notify_escalation: sendEscalationAlerts, deliver_alert: deliverAlert });
}
