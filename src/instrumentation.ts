export async function register() {
  // One in-process worker polls the jobs table. Set OSTEL_WORKER=off on extra web replicas if you only want one.
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.OSTEL_WORKER === "off") return;
  const [{ startWorker }, { jobHandlers }, { sendEscalationAlerts, deliverAlert }, { deliverSms }, { sendEmailReply }, reports] = await Promise.all([
    import("./lib/jobs"),
    import("./lib/knowledge/indexer"),
    import("./lib/alerts"),
    import("./lib/agency/sms"),
    import("./lib/email-channel"),
    import("./lib/agency/reports"),
  ]);
  const weekly = await import("./lib/weekly");
  const events = await import("./lib/api/events");
  const push = await import("./lib/push/push");
  startWorker({
    ...jobHandlers,
    notify_escalation: sendEscalationAlerts,
    deliver_alert: deliverAlert,
    deliver_sms: deliverSms,
    email_reply: sendEmailReply,
    client_report: reports.sendClientReport,
    weekly_summary: weekly.sendWeeklySummary,
    deliver_event: events.deliverEvent,
    notify_push: push.fanOutPush,
    deliver_push: (p) => push.deliverPush(p),
  });
  reports.startReportScheduler();
  weekly.startWeeklyScheduler();
}
