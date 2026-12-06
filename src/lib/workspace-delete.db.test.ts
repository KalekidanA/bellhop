import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { db } from "@/lib/db";
import { deleteWorkspace } from "./workspace-delete";

const made: string[] = [];
afterAll(async () => {
  await db.workspace.deleteMany({ where: { id: { in: made } } });
});

const mk = async (data: Record<string, unknown> = {}) => {
  const ws = await db.workspace.create({ data: { name: "Del test", referralCode: `del${Date.now()}${Math.random().toString(36).slice(2, 8)}`, ...data } });
  made.push(ws.id);
  return ws;
};

describe.skipIf(!process.env.DATABASE_URL)("deleteWorkspace", () => {
  it("deletes a free workspace and its data", async () => {
    const ws = await mk();
    await db.widget.create({ data: { workspaceId: ws.id, publicKey: `pk_del_${ws.id}` } });
    const conv = await db.conversation.create({ data: { workspaceId: ws.id, visitorId: "v1" } });
    await db.message.create({ data: { conversationId: conv.id, sender: "VISITOR", content: "hi" } });
    expect(await deleteWorkspace(ws.id)).toEqual({ ok: true });
    expect(await db.workspace.findUnique({ where: { id: ws.id } })).toBeNull();
    expect(await db.conversation.count({ where: { workspaceId: ws.id } })).toBe(0);
    expect(await db.widget.count({ where: { workspaceId: ws.id } })).toBe(0);
  });
  it("refuses while the subscription is active, and keeps everything", async () => {
    const ws = await mk({ plan: "PRO", stripeSubscriptionId: `sub_del_${Date.now()}`, subscriptionStatus: "active" });
    expect(await deleteWorkspace(ws.id)).toMatchObject({ error: expect.stringMatching(/Cancel your plan/) });
    expect(await db.workspace.findUnique({ where: { id: ws.id } })).not.toBeNull();
  });
});
