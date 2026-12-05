export async function register() {
  // One in-process worker polls the jobs table. Set BELLHOP_WORKER=off on extra web replicas if you only want one.
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.BELLHOP_WORKER === "off") return;
  const [{ startWorker }, { jobHandlers }, { sendEscalationAlerts, deliverAlert }, { deliverSms }, { sendEmailReply }, reports] = await Promise.all([
    import("./lib/jobs"),
    import("./lib/knowledge/indexer"),
    import("./lib/alerts"),
    import("./lib/agency/sms"),
    import("./lib/email-channel"),
    import("./lib/agency/reports"),
  ]);
  startWorker({
    ...jobHandlers,
    notify_escalation: sendEscalationAlerts,
    deliver_alert: deliverAlert,
    deliver_sms: deliverSms,
    email_reply: sendEmailReply,
    client_report: reports.sendClientReport,
  });
  reports.startReportScheduler();
}
