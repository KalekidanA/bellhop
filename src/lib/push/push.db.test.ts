import { createECDH, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { b64url, generateVapidKeys } from "./webpush";

// Runs against the real database (skipped when none is configured). Push services are mocked.
const hasDb = !!process.env.DATABASE_URL;
const vapid = generateVapidKeys();
process.env.VAPID_PUBLIC_KEY = vapid.publicKey;
process.env.VAPID_PRIVATE_KEY = vapid.privateKey;
process.env.VAPID_SUBJECT = "mailto:test@ostel.dev";
process.env.ALLOW_PRIVATE_CRAWL = "1";
process.env.SESSION_SECRET ??= "test-session-secret-0123456789";

vi.mock("server-only", () => ({}));

const { db } = await import("@/lib/db");
const { deliverPush, fanOutPush, removeSubscription, saveSubscription } = await import("./push");

const browserSub = (n: number) => {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { endpoint: `https://push.example.net/s/${Date.now()}-${n}`, expirationTime: null, keys: { p256dh: b64url(ecdh.getPublicKey()), auth: b64url(randomBytes(16)) } };
};

describe.skipIf(!hasDb)("push subscriptions + delivery (database, mocked push service)", () => {
  let ws = "";
  let agent = "";
  let other = "";
  let convo = "";
  beforeAll(async () => {
    const tag = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    ws = (await db.workspace.create({ data: { name: "Push test", referralCode: `pu${tag}` } })).id;
    agent = (await db.user.create({ data: { email: `agent${tag}@push.test`, memberships: { create: { workspaceId: ws } } } })).id;
    other = (await db.user.create({ data: { email: `other${tag}@push.test`, memberships: { create: { workspaceId: ws } } } })).id;
    convo = (await db.conversation.create({ data: { workspaceId: ws, visitorId: `v${tag}`, visitorName: "Ana", status: "NEEDS_HUMAN" } })).id;
    await db.message.create({ data: { conversationId: convo, sender: "VISITOR", content: "¿Hola? ¿Alguien?" } });
  });
  afterAll(async () => {
    await db.job.deleteMany({ where: { kind: { in: ["notify_push", "deliver_push"] }, payload: { path: ["tag"], equals: convo } } });
    await db.workspace.delete({ where: { id: ws } });
    await db.user.deleteMany({ where: { id: { in: [agent, other] } } });
  });

  it("saves a subscription once per endpoint and rejects junk", async () => {
    const s = browserSub(1);
    expect(await saveSubscription(agent, s, "Mozilla/5.0 (iPhone)")).toBe(true);
    expect(await saveSubscription(agent, s, "Mozilla/5.0 (iPhone)")).toBe(true);
    expect(await db.pushSubscription.count({ where: { userId: agent } })).toBe(1);
    expect(await saveSubscription(agent, { endpoint: "javascript:alert(1)", keys: s.keys }, null)).toBe(false);
    await saveSubscription(other, browserSub(2), null);
  });

  it("fans out to the whole team on needs-human, and only to the assignee for messages in an assigned chat", async () => {
    const jobs = async () =>
      (await db.job.findMany({ where: { kind: "deliver_push", payload: { path: ["tag"], equals: convo } } })).map((j) => j.payload as Record<string, string>);
    await fanOutPush({ conversationId: convo, kind: "needs_human" });
    let queued = await jobs();
    expect(queued).toHaveLength(2);
    expect(queued[0]).toMatchObject({ title: "Push test: Ana needs a human", body: "¿Hola? ¿Alguien?", url: `/inbox?c=${convo}&w=${ws}` });
    await db.job.deleteMany({ where: { kind: "deliver_push", payload: { path: ["tag"], equals: convo } } });

    await db.conversation.update({ where: { id: convo }, data: { assignedToId: agent, status: "HUMAN_HANDLING" } });
    await fanOutPush({ conversationId: convo, kind: "message" });
    queued = await jobs();
    expect(queued).toHaveLength(1);
    const sub = await db.pushSubscription.findUniqueOrThrow({ where: { id: queued[0]!.subscriptionId } });
    expect(sub.userId).toBe(agent);
  });

  it("delivers to the push service and deletes subscriptions the browser dropped", async () => {
    const [sub] = await db.pushSubscription.findMany({ where: { userId: agent } });
    const ok = vi.fn(async () => new Response(null, { status: 201 }));
    await deliverPush({ subscriptionId: sub!.id, title: "t", body: "b", url: "/inbox", tag: convo }, ok as unknown as typeof fetch);
    expect(ok).toHaveBeenCalledOnce();
    expect((await db.pushSubscription.findUniqueOrThrow({ where: { id: sub!.id } })).lastSentAt).not.toBeNull();

    await deliverPush({ subscriptionId: sub!.id, title: "t", tag: convo }, (async () => new Response(null, { status: 410 })) as unknown as typeof fetch);
    expect(await db.pushSubscription.findUnique({ where: { id: sub!.id } })).toBeNull();
  });

  it("removes a device on request", async () => {
    const s = browserSub(3);
    await saveSubscription(agent, s, null);
    await removeSubscription(other, s.endpoint); // someone else's: no-op
    expect(await db.pushSubscription.count({ where: { endpoint: s.endpoint } })).toBe(1);
    await removeSubscription(agent, s.endpoint);
    expect(await db.pushSubscription.count({ where: { endpoint: s.endpoint } })).toBe(0);
  });
});
