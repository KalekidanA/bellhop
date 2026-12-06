import type { Handler } from "@/lib/jobs";

/** Every job kind → its handler, plus the hourly schedulers. Loaded lazily by whichever process runs jobs. */
export async function loadJobHandlers(): Promise<Record<string, Handler>> {
  const [{ jobHandlers }, alerts, sms, emailChannel, reports, weekly, events, push] = await Promise.all([
    import("@/lib/knowledge/indexer"),
    import("@/lib/alerts"),
    import("@/lib/agency/sms"),
    import("@/lib/email-channel"),
    import("@/lib/agency/reports"),
    import("@/lib/weekly"),
    import("@/lib/api/events"),
    import("@/lib/push/push"),
  ]);
  return {
    ...jobHandlers,
    notify_escalation: alerts.sendEscalationAlerts,
    deliver_alert: alerts.deliverAlert,
    deliver_sms: sms.deliverSms,
    email_reply: emailChannel.sendEmailReply,
    client_report: reports.sendClientReport,
    weekly_summary: weekly.sendWeeklySummary,
    deliver_event: events.deliverEvent,
    notify_push: push.fanOutPush,
    deliver_push: (p) => push.deliverPush(p),
  };
}

export async function startSchedulers() {
  const [reports, weekly] = await Promise.all([import("@/lib/agency/reports"), import("@/lib/weekly")]);
  reports.startReportScheduler();
  weekly.startWeeklyScheduler();
}

const int = (v: string | undefined, fallback: number) => (v && Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : fallback);

export const workerOptions = () => ({
  concurrency: int(process.env.WORKER_CONCURRENCY, 4),
  heavySlots: int(process.env.WORKER_CRAWL_SLOTS, 2),
});
