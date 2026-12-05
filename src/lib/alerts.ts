import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { linkEmail, sendEmail } from "@/lib/email";
import { appUrl } from "@/lib/env";
import { enqueueJob } from "@/lib/jobs";
import { getPlanLimits } from "@/lib/plan";
import { openString } from "@/lib/crypto";
import { assertPublicHost } from "@/lib/knowledge/fetch";
import { teamOnline } from "@/lib/inbox";
import { SIGNATURE_HEADER, signWebhook } from "@/lib/webhook-signing";
import type { AlertChannel } from "@/generated/prisma/client";
import { loadBrand, mailIdentity } from "@/lib/agency/branding";
import type { EscalationReason } from "@/lib/answer/rules";
import { notifyPush } from "@/lib/push/push";

export type AlertReason = EscalationReason | "offline";
type AlertEvent = "escalation" | "low_confidence" | "offline_message";

const REASON_TEXT: Record<AlertReason, string> = {
  visitor_request: "A visitor asked to talk to a human.",
  low_confidence: "The AI wasn't confident in its answer.",
  no_key: "No AI key is connected, so the AI couldn't answer. Connect one under AI Key.",
  spend_cap: "Your monthly AI spend cap was reached, so the AI couldn't answer.",
  key_error: "Your AI key isn't working, so the AI couldn't answer. Reconnect it under AI Key.",
  ai_error: "The AI provider failed while answering.",
  refused: "The AI declined to answer this one.",
  ai_quota: "This month's included AI is used up and there's no AI key of your own connected, so a human needs to answer.",
  ai_burst: "This chat sent a lot of messages very quickly (more than a person usually does), so the included AI paused and a human needs to answer.",
  offline: "A visitor is waiting for a reply and nobody on the team is online.",
};

const WEBHOOK_TYPE: Record<AlertEvent, string> = {
  escalation: "conversation.needs_human",
  low_confidence: "conversation.low_confidence",
  offline_message: "conversation.offline_message",
};

const OWNER_REASONS = new Set<AlertReason>(["no_key", "spend_cap", "key_error"]);
const OFFLINE_THROTTLE_MS = 30 * 60_000;
const SEND_TIMEOUT_MS = 10_000;

const eventFor = (reason: AlertReason): AlertEvent =>
  reason === "offline" ? "offline_message" : reason === "low_confidence" ? "low_confidence" : "escalation";

export const webhookSecretAad = (channelId: string) => `alertsecret:${channelId}`;

/** Queue escalation alerts. Durable via the jobs table. */
export async function notifyEscalation(conversation: { id: string }, reason: EscalationReason) {
  await enqueueJob("notify_escalation", { conversationId: conversation.id, reason });
}

/** A visitor wrote while waiting for a human: alert if nobody is online (at most every 30 min per chat). */
export async function notifyOfflineIfNobodyHere(conversationId: string) {
  const convo = await db.conversation.findUnique({ where: { id: conversationId }, select: { workspaceId: true } });
  if (!convo || (await teamOnline(convo.workspaceId))) return;
  const { count } = await db.conversation.updateMany({
    where: { id: conversationId, OR: [{ offlineAlertedAt: null }, { offlineAlertedAt: { lt: new Date(Date.now() - OFFLINE_THROTTLE_MS) } }] },
    data: { offlineAlertedAt: new Date() },
  });
  if (count) await enqueueJob("notify_escalation", { conversationId, reason: "offline" });
}

const wants = (c: AlertChannel, event: AlertEvent) =>
  event === "offline_message" ? c.onOfflineMessage : event === "low_confidence" ? c.onLowConfidence : c.onEscalation;

/** Job handler: fans one alert out into a retried delivery job per email address / webhook / Slack channel. */
export async function sendEscalationAlerts({ conversationId = "", reason }: Record<string, string>) {
  const why = reason as AlertReason;
  const event = eventFor(why);
  const convo = await db.conversation.findUnique({
    where: { id: conversationId },
    select: {
      workspace: {
        select: {
          id: true,
          plan: true,
          alertChannels: true,
          memberships: { where: { role: "OWNER" }, select: { user: { select: { email: true } } } },
        },
      },
    },
  });
  if (!convo) return;
  const { workspace } = convo;
  const slackOk = getPlanLimits(workspace).slackAlerts;
  const channels = workspace.alertChannels.filter((c) => wants(c, event) && (c.kind !== "SLACK" || slackOk));

  const emails = new Set(channels.filter((c) => c.kind === "EMAIL").map((c) => c.target));
  if (!workspace.alertChannels.length || OWNER_REASONS.has(why)) for (const m of workspace.memberships) emails.add(m.user.email);

  const eventId = `evt_${randomUUID().replaceAll("-", "")}`;
  const base = { conversationId, reason: why, eventId };
  for (const email of emails) await enqueueJob("deliver_alert", { ...base, email }, { dedupe: false });
  for (const c of channels) if (c.kind !== "EMAIL") await enqueueJob("deliver_alert", { ...base, channelId: c.id }, { dedupe: false });

  // Phone inbox (PWA): push to the team's devices. Offline alerts are visitor messages, which push on their own.
  if (event !== "offline_message") await notifyPush(conversationId, "needs_human");

  // Agency: text members who verified a phone and opted in (escalations only; metered, hard-capped).
  if (event !== "offline_message" && getPlanLimits(workspace).smsPerMonth > 0) {
    const ctx = await alertContext(conversationId);
    const brand = await loadBrand(workspace.id);
    const who = ctx?.visitorEmail ?? ctx?.visitorName ?? "A visitor";
    const text = `${brand.name}: ${who} needs a human. ${appUrl()}/inbox?c=${conversationId}`;
    const texted = await db.membership.findMany({
      where: { workspaceId: workspace.id, smsAlerts: true, user: { phoneVerifiedAt: { not: null } } },
      select: { userId: true },
    });
    for (const m of texted) await enqueueJob("deliver_sms", { conversationId, userId: m.userId, eventId, text }, { dedupe: false });
  }
}

async function alertContext(conversationId: string) {
  return db.conversation.findUnique({
    where: { id: conversationId },
    include: {
      workspace: { select: { id: true, name: true, plan: true } },
      messages: { where: { sender: "VISITOR" }, orderBy: { createdAt: "desc" }, take: 1, select: { content: true } },
    },
  });
}

type AlertContext = NonNullable<Awaited<ReturnType<typeof alertContext>>>;

export function webhookBody(ctx: AlertContext, reason: AlertReason, eventId: string, now = new Date()) {
  return JSON.stringify({
    id: eventId,
    type: WEBHOOK_TYPE[eventFor(reason)],
    created: Math.floor(now.getTime() / 1000),
    data: {
      workspace: { id: ctx.workspace.id, name: ctx.workspace.name },
      conversation: {
        id: ctx.id,
        status: ctx.status,
        reason,
        url: `${appUrl()}/inbox?c=${ctx.id}`,
        visitor: { name: ctx.visitorName, email: ctx.visitorEmail },
        pageUrl: ctx.pageUrl,
        lastMessage: ctx.messages[0]?.content.slice(0, 1000) ?? null,
      },
    },
  });
}

async function post(url: string, body: string, headers: Record<string, string>) {
  await assertPublicHost(new URL(url));
  const res = await fetch(url, {
    method: "POST",
    body,
    redirect: "manual",
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    headers: { "content-type": "application/json", "user-agent": "Ostel-Webhooks/1.0", ...headers },
  });
  await res.body?.cancel();
  if (res.status < 200 || res.status >= 300) throw new Error(`${new URL(url).host} responded ${res.status}.`);
}

export async function sendWebhook(channel: Pick<AlertChannel, "id" | "target" | "secret">, body: string, type: string, eventId: string) {
  if (!channel.secret) throw new Error("Webhook has no signing secret.");
  const secret = openString(channel.secret, webhookSecretAad(channel.id));
  await post(channel.target, body, { [SIGNATURE_HEADER]: signWebhook(secret, body), "Ostel-Event": type, "Ostel-Delivery": eventId });
}

export async function sendSlack(url: string, text: string) {
  await post(url, JSON.stringify({ text }), {});
}

const slackEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Job handler for one delivery. Throws on failure so the job is retried. */
export async function deliverAlert({ conversationId = "", reason, eventId = "", email, channelId }: Record<string, string>) {
  const why = reason as AlertReason;
  const ctx = await alertContext(conversationId);
  if (!ctx) return;
  const last = ctx.messages[0]?.content.slice(0, 300) ?? "";
  const who = ctx.visitorEmail ?? ctx.visitorName ?? "A visitor";
  const url = `${appUrl()}/inbox?c=${ctx.id}`;
  const summary = `${REASON_TEXT[why] ?? "A conversation needs a human."}${last ? ` Last message: “${last}”` : ""}`;

  if (email) {
    const { from, emailBrand } = await mailIdentity(ctx.workspaceId);
    const mail = linkEmail({ heading: why === "offline" ? `${who} is waiting` : `${who} needs a human`, body: summary, cta: "Open the inbox", url, brand: emailBrand });
    return sendEmail({ to: email, from, subject: `[${ctx.workspace.name}] ${why === "offline" ? "A visitor is waiting" : "A visitor needs a human"}`, ...mail });
  }
  const channel = await db.alertChannel.findFirst({ where: { id: channelId, workspaceId: ctx.workspaceId } });
  if (!channel) return; // Deleted since the alert was queued.
  if (channel.kind === "WEBHOOK") return sendWebhook(channel, webhookBody(ctx, why, eventId), WEBHOOK_TYPE[eventFor(why)], eventId);
  if (channel.kind === "SLACK" && getPlanLimits(ctx.workspace).slackAlerts) {
    return sendSlack(channel.target, `*${slackEscape(who)}* — ${slackEscape(summary)}\n<${url}|Open the inbox>`);
  }
}
