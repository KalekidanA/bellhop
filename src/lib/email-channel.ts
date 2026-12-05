import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { enqueueJob } from "@/lib/jobs";
import { escape, sendEmail } from "@/lib/email";
import { namedLimiter } from "@/lib/rate-limit";
import { agencyContextFor } from "@/lib/agency/context";
import { inboundAddress, mailIdentity } from "@/lib/agency/branding";
import { getReceivedEmail } from "@/lib/agency/resend";
import { inboundToken, isAutomated, parseAddress, parseName, replySubject, stripQuoted } from "@/lib/agency/inbound";

/** AI and agent messages on email conversations are mailed to the visitor (queued, retried). */
export async function afterTeamMessage(conversationId: string, messageId: string) {
  const c = await db.conversation.findUnique({ where: { id: conversationId }, select: { channel: true, visitorEmail: true } });
  if (c?.channel === "EMAIL" && c.visitorEmail) await enqueueJob("email_reply", { messageId }, { dedupe: false });
}

/** Job handler: one reply email, threaded under the visitor's last message. */
export async function sendEmailReply({ messageId = "" }: Record<string, string>) {
  const m = await db.message.findUnique({
    where: { id: messageId },
    select: { content: true, conversation: { select: { workspaceId: true, visitorEmail: true, emailSubject: true, emailMessageId: true, workspace: { select: { inboundToken: true } } } } },
  });
  const c = m?.conversation;
  if (!m || !c?.visitorEmail) return;
  const to = c.visitorEmail;
  const { from, emailBrand } = await mailIdentity(c.workspaceId);
  const text = m.content.replace(/<confidence>[\s\S]*?<\/confidence>/g, "").trim();
  const replyTo = inboundAddress(c.workspace.inboundToken) ?? undefined;
  await sendEmail({
    to,
    from,
    replyTo,
    subject: replySubject(c.emailSubject),
    text: emailBrand ? text : `${text}\n\n— Sent with Bellhop`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;white-space:pre-wrap">${escape(text)}</div>`,
    ...(c.emailMessageId && { headers: { "In-Reply-To": c.emailMessageId, References: c.emailMessageId } }),
  });
}

export type InboundEvent = { type?: string; data?: { email_id?: string; from?: string; to?: string[]; subject?: string; message_id?: string; text?: string } };

/**
 * A verified Resend `email.received` webhook. Lands in the client's shared inbox; the AI answers
 * with the same quota as chat. Returns a short status for the webhook response.
 */
export async function handleInboundEmail(event: InboundEvent): Promise<string> {
  const domain = env().INBOUND_EMAIL_DOMAIN;
  const d = event.data;
  if (event.type !== "email.received" || !domain || !d?.from || !d.to?.length) return "ignored";
  const token = inboundToken(d.to, domain);
  if (!token) return "no_inbox";
  const ws = await db.workspace.findUnique({ where: { inboundToken: token }, select: { id: true } });
  if (!ws) return "no_inbox";
  const agency = await agencyContextFor(ws.id);
  if (!agency?.active) return "inactive";

  const full = d.email_id ? await getReceivedEmail(d.email_id) : null;
  const from = parseAddress(full?.from ?? d.from);
  if (isAutomated(full?.from ?? d.from, full?.headers, domain)) return "automated";
  if (namedLimiter("inbound:sender", [10, 1 / 360]).take(`${ws.id}:${from}`)) return "rate_limited";
  const body = stripQuoted(full?.text ?? d.text ?? "");
  if (!body) return "empty";
  const subject = (full?.subject ?? d.subject ?? "").slice(0, 200) || null;
  const messageId = full?.message_id ?? d.message_id ?? null;

  const open = await db.conversation.findFirst({
    where: { workspaceId: ws.id, channel: "EMAIL", visitorEmail: from },
    orderBy: { lastMessageAt: "desc" },
    select: { id: true },
  });
  const visitorId = `email_${createHash("sha256").update(from).digest("hex").slice(0, 24)}`;
  const { postVisitorMessage, generateReply } = await import("@/lib/answer/service");
  const res = await postVisitorMessage(
    { id: null, workspaceId: ws.id },
    { visitorId, conversationId: open?.id, content: body, visitorEmail: from, visitorName: parseName(full?.from ?? d.from), channel: "EMAIL", emailSubject: subject, emailMessageId: messageId },
  );
  if (res.aiWillAnswer) void generateReply(res.conversationId);
  return "received";
}
