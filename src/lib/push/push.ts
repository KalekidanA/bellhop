import "server-only";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { enqueueJob } from "@/lib/jobs";
import { assertPublicHost, pinnedPost } from "@/lib/knowledge/fetch";
import { parseSubscription, sendPush, type VapidConfig } from "./webpush";

export type PushKind = "needs_human" | "message";

export function vapidConfig(): VapidConfig | null {
  const e = env();
  if (!e.VAPID_PUBLIC_KEY || !e.VAPID_PRIVATE_KEY || !e.VAPID_SUBJECT) return null;
  return { publicKey: e.VAPID_PUBLIC_KEY, privateKey: e.VAPID_PRIVATE_KEY, subject: e.VAPID_SUBJECT };
}

export const pushConfigured = () => !!vapidConfig();
const MAX_DEVICES = 10;

/** Saves (or moves to this user) a browser subscription. Returns false when it's unusable. */
export async function saveSubscription(userId: string, input: unknown, userAgent: string | null) {
  const sub = parseSubscription(input);
  if (!sub) return false;
  const data = { userId, p256dh: sub.keys.p256dh, auth: sub.keys.auth, userAgent: userAgent?.slice(0, 300) ?? null };
  await db.pushSubscription.upsert({ where: { endpoint: sub.endpoint }, create: { endpoint: sub.endpoint, ...data }, update: data });
  // Keep the newest few devices per person.
  const old = await db.pushSubscription.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, skip: MAX_DEVICES, select: { id: true } });
  if (old.length) await db.pushSubscription.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
  return true;
}

export async function removeSubscription(userId: string, endpoint: string) {
  await db.pushSubscription.deleteMany({ where: { userId, endpoint } });
}

/** Queue a push about a conversation. While one is waiting for the same chat, later ones fold into it. */
export async function notifyPush(conversationId: string, kind: PushKind) {
  if (!pushConfigured()) return;
  await enqueueJob("notify_push", { conversationId, kind });
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Job: who gets it (assignee for messages in an assigned chat, otherwise the whole team) → one delivery job per device. */
export async function fanOutPush({ conversationId = "", kind }: Record<string, string>) {
  const convo = await db.conversation.findUnique({
    where: { id: conversationId },
    select: {
      id: true,
      workspaceId: true,
      status: true,
      assignedToId: true,
      visitorName: true,
      visitorEmail: true,
      workspace: { select: { name: true } },
      messages: { where: { sender: "VISITOR" }, orderBy: { createdAt: "desc" }, take: 1, select: { content: true } },
    },
  });
  if (!convo || convo.status === "AI_HANDLING" || convo.status === "RESOLVED") return;
  const onlyAssignee = kind === "message" && convo.assignedToId;
  const subs = await db.pushSubscription.findMany({
    where: onlyAssignee
      ? { userId: convo.assignedToId!, user: { memberships: { some: { workspaceId: convo.workspaceId } } } }
      : { user: { memberships: { some: { workspaceId: convo.workspaceId } } } },
    select: { id: true },
  });
  const who = convo.visitorName ?? convo.visitorEmail ?? "A visitor";
  const title = clip(`${convo.workspace.name}: ${kind === "needs_human" ? `${who} needs a human` : `New message from ${who}`}`, 120);
  const body = clip(convo.messages[0]?.content ?? "", 200);
  const url = `/inbox?c=${convo.id}&w=${convo.workspaceId}`;
  for (const s of subs) await enqueueJob("deliver_push", { subscriptionId: s.id, title, body, url, tag: convo.id }, { dedupe: false });
}

/** Job: one device. Expired subscriptions are deleted; other failures throw so the job retries. */
export async function deliverPush({ subscriptionId = "", title = "", body, url, tag }: Record<string, string>, fetchImpl: typeof fetch = pinnedPost) {
  const vapid = vapidConfig();
  const sub = await db.pushSubscription.findUnique({ where: { id: subscriptionId } });
  if (!vapid || !sub) return;
  await assertPublicHost(new URL(sub.endpoint));
  const result = await sendPush({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, { title, body, url, tag }, vapid, fetchImpl);
  if (result === "gone") await db.pushSubscription.deleteMany({ where: { id: sub.id } });
  else await db.pushSubscription.update({ where: { id: sub.id }, data: { lastSentAt: new Date() } });
}
