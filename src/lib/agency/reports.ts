import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { enqueueJob } from "@/lib/jobs";
import { escape, sendEmail } from "@/lib/email";
import { redactError } from "@/lib/ai/keys";
import { agencyContextFor } from "./context";
import { mailIdentity } from "./branding";
import { pct, previousMonth, topQuestions } from "./report-math";

/** Claims last month's report once (conditional update) for each Agency client and each Business workspace, then queues it. */
export async function queueDueReports(now = new Date()) {
  const month = previousMonth(now);
  const clients = await db.workspace.findMany({
    where: {
      createdAt: { lt: month.to },
      AND: [
        { OR: [{ agency: { plan: "AGENCY" } }, { plan: "BUSINESS", agencyId: null }] },
        { OR: [{ lastReportPeriod: null }, { lastReportPeriod: { not: month.key } }] },
      ],
    },
    select: { id: true },
    take: 500,
  });
  for (const c of clients) {
    const { count } = await db.workspace.updateMany({
      where: { id: c.id, OR: [{ lastReportPeriod: null }, { lastReportPeriod: { not: month.key } }] },
      data: { lastReportPeriod: month.key },
    });
    if (count) await enqueueJob("client_report", { workspaceId: c.id, period: month.key });
  }
}

export function startReportScheduler() {
  const g = globalThis as unknown as { bellhopReports?: boolean };
  if (g.bellhopReports) return;
  g.bellhopReports = true;
  const run = () => queueDueReports().catch((e) => console.error("[reports]", redactError(e)));
  setTimeout(run, 60_000).unref();
  setInterval(run, 60 * 60_000).unref();
}

export async function reportStats(workspaceId: string, from: Date, to: Date) {
  const where = { workspaceId, createdAt: { gte: from, lt: to } };
  const [conversations, escalated, aiAnswered, firsts] = await Promise.all([
    db.conversation.count({ where }),
    db.conversation.count({ where: { ...where, escalationReason: { not: null } } }),
    db.conversation.count({ where: { ...where, escalationReason: null, messages: { some: { sender: "AI" } } } }),
    db.conversation.findMany({
      where,
      select: { messages: { where: { sender: "VISITOR" }, orderBy: { createdAt: "asc" }, take: 1, select: { content: true } } },
      take: 2_000,
    }),
  ]);
  return { conversations, escalated, aiAnswered, aiPct: pct(aiAnswered, conversations), top: topQuestions(firsts.map((f) => f.messages[0]?.content ?? "")) };
}

/** Job handler: one branded report email per client (or Business workspace) per month. */
export async function sendClientReport({ workspaceId = "", period = "" }: Record<string, string>) {
  const agency = await agencyContextFor(workspaceId);
  if (!agency?.active || !(agency.isClient || agency.isBusiness)) return;
  const [y, m] = period.split("-").map(Number);
  if (!y || !m) return;
  const from = new Date(Date.UTC(y, m - 1, 1));
  const to = new Date(Date.UTC(y, m, 1));
  const label = from.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } });
  const stats = await reportStats(workspaceId, from, to);
  const { from: sender, brand } = await mailIdentity(workspaceId);

  // Client admins (not agency staff); if the client has none yet, the agency owner gets it.
  // (A Business workspace is its own pool, so its admins get it.)
  const agencyUsers = new Set(
    agency.isClient ? (await db.membership.findMany({ where: { workspaceId: agency.agencyId }, select: { userId: true } })).map((x) => x.userId) : [],
  );
  const admins = await db.membership.findMany({ where: { workspaceId, role: { in: ["OWNER", "ADMIN"] } }, select: { userId: true, user: { select: { email: true } } } });
  let to_ = admins.filter((a) => !agencyUsers.has(a.userId)).map((a) => a.user.email);
  if (!to_.length) to_ = (await db.membership.findMany({ where: { workspaceId: agency.agencyId, role: "OWNER" }, select: { user: { select: { email: true } } } })).map((o) => o.user.email);

  const lines = [
    `Conversations: ${stats.conversations}`,
    `Answered by AI without a human: ${stats.aiPct}%`,
    `Handed to your team: ${stats.escalated}`,
    ...(stats.top.length ? ["", "Top questions:", ...stats.top.map((q) => `• ${q.text} (${q.n})`)] : []),
  ];
  const heading = `${ws?.name ?? "Your"} support, ${label}`;
  const text = `${heading}\n\n${lines.join("\n")}\n\nOpen the inbox: ${appUrl()}/inbox\n\n— ${brand.name}`;
  const html = `<div style="font-family:Georgia,serif;background:#FAF7F2;padding:32px;color:#1F1B16">
<h1 style="font-weight:500;font-size:22px">${escape(heading)}</h1>
<p style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;white-space:pre-line">${escape(lines.join("\n"))}</p>
<p style="font-family:Arial,sans-serif;font-size:12px;color:#8A8178">${escape(brand.name)}</p></div>`;
  for (const addr of to_) await sendEmail({ to: addr, from: sender, subject: heading, text, html });
}
