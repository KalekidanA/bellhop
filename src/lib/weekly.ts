import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { enqueueJob } from "@/lib/jobs";
import { sendEmail } from "@/lib/email";
import { mailIdentity } from "@/lib/agency/branding";
import { reportStats } from "@/lib/agency/reports";
import { listUnanswered } from "@/lib/unanswered";
import { lastFullWeek, weekFromKey, weeklyEmail } from "./weekly-email";

/** Claims last week's summary once per workspace that had chats (conditional update), then queues it. */
export async function queueWeeklySummaries(now = new Date()) {
  const week = lastFullWeek(now);
  const due = await db.workspace.findMany({
    where: {
      conversations: { some: { createdAt: { gte: week.from, lt: week.to } } },
      OR: [{ lastWeeklyAt: null }, { lastWeeklyAt: { not: week.key } }],
    },
    select: { id: true },
    take: 1000,
  });
  for (const w of due) {
    const { count } = await db.workspace.updateMany({
      where: { id: w.id, OR: [{ lastWeeklyAt: null }, { lastWeeklyAt: { not: week.key } }] },
      data: { lastWeeklyAt: week.key },
    });
    if (count) await enqueueJob("weekly_summary", { workspaceId: w.id, week: week.key });
  }
}

/** White-label links go to the agency's (or Business's) own dashboard domain when one is live. */
async function linkBase(workspace: { id: string; agencyId: string | null }, whiteLabel: boolean) {
  if (!whiteLabel) return appUrl();
  const host = await db.customHostname.findFirst({
    where: { agencyId: workspace.agencyId ?? workspace.id, status: "active" },
    orderBy: { createdAt: "asc" },
    select: { hostname: true },
  });
  return host ? `https://${host.hostname}` : appUrl();
}

/** Job: one summary per workspace per week to its owners/admins who haven't turned it off. Agency clients are branded. */
export async function sendWeeklySummary({ workspaceId = "", week: key = "" }: Record<string, string>) {
  const week = weekFromKey(key);
  const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { id: true, name: true, agencyId: true } });
  if (!week || !ws) return;
  const recipients = await db.membership.findMany({
    where: { workspaceId, role: { in: ["OWNER", "ADMIN"] }, weeklySummary: true },
    select: { user: { select: { email: true } } },
  });
  if (!recipients.length) return;
  const [stats, gaps, identity] = await Promise.all([reportStats(workspaceId, week.from, week.to), listUnanswered(workspaceId), mailIdentity(workspaceId)]);
  const mail = weeklyEmail({
    workspaceName: ws.name,
    week,
    stats: { conversations: stats.conversations, aiAnswered: stats.aiAnswered, toTeam: stats.escalated },
    top: stats.top,
    unanswered: gaps[0] ? { text: gaps[0].text, count: gaps[0].count } : null,
    appUrl: await linkBase(ws, identity.brand.whiteLabel),
    brand: identity.emailBrand,
  });
  for (const r of recipients) await sendEmail({ to: r.user.email, from: identity.from, ...mail });
}

export function startWeeklyScheduler() {
  const g = globalThis as unknown as { ostelWeekly?: boolean };
  if (g.ostelWeekly) return;
  g.ostelWeekly = true;
  const run = () => queueWeeklySummaries().catch((e) => console.error("[weekly]", e instanceof Error ? e.message : e));
  setTimeout(run, 90_000).unref();
  setInterval(run, 60 * 60_000).unref();
}
