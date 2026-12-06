import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { enqueueJob } from "@/lib/jobs";
import { openString } from "@/lib/crypto";
import { redactError } from "@/lib/ai/keys";
import { pinnedRequest } from "@/lib/knowledge/fetch";
import { messageSelect } from "@/lib/messages";
import { serializeConversation, serializeMessage } from "./serialize";
import { attemptDelivery, DELIVERY_TIMEOUT_MS, eventBody, type EventType, type PostResult } from "./webhook-delivery";

export const endpointSecretAad = (endpointId: string) => `apiwebhook:${endpointId}`;
export const MAX_ENDPOINTS = 10;

const newEventId = () => `evt_${randomUUID().replaceAll("-", "")}`;

/**
 * Queues one signed delivery per enabled endpoint subscribed to `type`. Costs one indexed query when
 * nobody listens. Never throws into the caller's flow (chat, inbox): failures are logged.
 */
export async function emitEvent(workspaceId: string, type: EventType | "ping", data: () => Promise<unknown> | unknown, onlyEndpointId?: string) {
  try {
    const endpoints = await db.webhookEndpoint.findMany({
      where: { workspaceId, ...(onlyEndpointId ? { id: onlyEndpointId } : { enabled: true, events: { has: type } }) },
      select: { id: true },
    });
    if (!endpoints.length) return;
    const eventId = newEventId();
    const body = eventBody({ eventId, type, data: await data() });
    for (const e of endpoints) {
      const d = await db.webhookDelivery.create({ data: { endpointId: e.id, eventId, type, body }, select: { id: true } });
      await enqueueJob("deliver_event", { deliveryId: d.id, due: "" }, { dedupe: false });
    }
  } catch (err) {
    console.error("[events]", type, redactError(err));
  }
}

async function conversationData(conversationId: string) {
  const c = await db.conversation.findUniqueOrThrow({ where: { id: conversationId } });
  return { conversation: serializeConversation(c, appUrl()) };
}

/** conversation.created / needs_human / resolved, with the conversation as it is now. */
export async function emitConversationEvent(workspaceId: string, conversationId: string, type: Exclude<EventType, "message.created">) {
  await emitEvent(workspaceId, type, () => conversationData(conversationId));
}

/** message.created for visitor, AI and agent messages (system notes are skipped). */
export async function emitMessageEvent(workspaceId: string, messageId: string) {
  await emitEvent(workspaceId, "message.created", async () => {
    const m = await db.message.findUniqueOrThrow({ where: { id: messageId }, select: { ...messageSelect, conversationId: true } });
    return { message: serializeMessage(m), ...(await conversationData(m.conversationId)) };
  });
}

async function post(url: string, headers: Record<string, string>, body: string): Promise<PostResult> {
  // Pinned to the address that was checked, so DNS can't be re-pointed at a private host in between.
  const res = await pinnedRequest(new URL(url), { method: "POST", body, headers, signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS) });
  res.body.resume();
  return { status: res.status };
}

/**
 * Job handler: one attempt. Retries are scheduled here (not by the job runner) on the long back-off.
 * `due` must match the delivery's `nextAttemptAt` ("" = now), so a job made obsolete by "Retry now" is skipped.
 */
export async function deliverEvent({ deliveryId = "", due = "" }: Record<string, string>) {
  const d = await db.webhookDelivery.findUnique({ where: { id: deliveryId }, include: { endpoint: true } });
  if (!d || d.status !== "PENDING" || (d.nextAttemptAt?.toISOString() ?? "") !== due) return;
  if (!d.endpoint.enabled && d.type !== "ping") {
    await db.webhookDelivery.update({ where: { id: d.id }, data: { status: "FAILED", error: "Endpoint turned off.", nextAttemptAt: null } });
    return;
  }
  const now = new Date();
  const out = await attemptDelivery({
    delivery: d,
    secret: openString(d.endpoint.secret, endpointSecretAad(d.endpoint.id)),
    now,
    post: (headers, body) => post(d.endpoint.url, headers, body),
  });
  await db.webhookDelivery.update({
    where: { id: d.id },
    data: { status: out.status, attempts: out.attempts, responseStatus: out.responseStatus, error: out.error && redactError(out.error), nextAttemptAt: out.nextAttemptAt },
  });
  if (out.status === "PENDING" && out.nextAttemptAt)
    await enqueueJob("deliver_event", { deliveryId: d.id, due: out.nextAttemptAt.toISOString() }, { dedupe: false, runAt: out.nextAttemptAt });
}

/** "Retry now" from the delivery log (failed, or waiting for a retry): a fresh run of attempts, starting now. */
export async function redeliver(workspaceId: string, deliveryId: string) {
  const { count } = await db.webhookDelivery.updateMany({
    where: { id: deliveryId, endpoint: { workspaceId }, OR: [{ status: "FAILED" }, { status: "PENDING", nextAttemptAt: { not: null } }] },
    data: { status: "PENDING", nextAttemptAt: null, attempts: 0 },
  });
  if (count) await enqueueJob("deliver_event", { deliveryId, due: "" }, { dedupe: false });
  return count > 0;
}
