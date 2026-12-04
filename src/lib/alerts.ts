import { db } from "@/lib/db";
import { linkEmail, sendEmail } from "@/lib/email";
import { appUrl } from "@/lib/env";
import { enqueueJob } from "@/lib/jobs";
import type { EscalationReason } from "@/lib/answer/rules";

const REASON_TEXT: Record<EscalationReason, string> = {
  visitor_request: "A visitor asked to talk to a human.",
  low_confidence: "The AI wasn't confident in its answer.",
  no_key: "No AI key is connected, so the AI couldn't answer. Connect one in Bellhop → AI Key.",
  spend_cap: "Your monthly AI spend cap was reached, so the AI couldn't answer.",
  key_error: "Your AI key isn't working, so the AI couldn't answer. Reconnect it in Bellhop → AI Key.",
  ai_error: "The AI provider failed while answering.",
  refused: "The AI declined to answer this one.",
};

const OWNER_REASONS = new Set<EscalationReason>(["no_key", "spend_cap", "key_error"]);

/** Queue escalation alerts. Durable via the jobs table; Phase 5 adds webhook + Slack to the handler. */
export async function notifyEscalation(conversation: { id: string }, reason: EscalationReason) {
  await enqueueJob("notify_escalation", { conversationId: conversation.id, reason });
}

export async function sendEscalationAlerts({ conversationId, reason }: Record<string, string>) {
  const why = reason as EscalationReason;
  const convo = await db.conversation.findUnique({
    where: { id: conversationId },
    include: {
      workspace: {
        include: {
          alertChannels: { where: { kind: "EMAIL" } },
          memberships: { where: { role: "OWNER" }, include: { user: { select: { email: true } } } },
        },
      },
      messages: { where: { sender: "VISITOR" }, orderBy: { createdAt: "desc" }, take: 1, select: { content: true } },
    },
  });
  if (!convo) return;
  const { workspace } = convo;
  const wanted = workspace.alertChannels.filter((c) => (why === "low_confidence" ? c.onLowConfidence : c.onEscalation));
  const to = new Set(wanted.map((c) => c.target));
  if (!workspace.alertChannels.length || OWNER_REASONS.has(why)) for (const m of workspace.memberships) to.add(m.user.email);
  if (!to.size) return;

  const last = convo.messages[0]?.content.slice(0, 300) ?? "";
  const who = convo.visitorEmail ?? convo.visitorName ?? "A visitor";
  const mail = linkEmail({
    heading: `${who} needs a human`,
    body: `${REASON_TEXT[why] ?? "A conversation needs a human."}${last ? ` Last message: “${last}”` : ""}`,
    cta: "Open the inbox",
    url: `${appUrl()}/inbox?c=${convo.id}`,
  });
  for (const address of to) {
    await sendEmail({ to: address, subject: `[${workspace.name}] A visitor needs a human`, ...mail });
  }
}
