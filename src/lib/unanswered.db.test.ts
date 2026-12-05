import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { addAnswer, listUnanswered, markUnanswered } from "./unanswered";

// Runs against the real database (skipped when none is configured).
const hasDb = !!process.env.DATABASE_URL;
let ws = { id: "", plan: "FREE" as const };
let otherWs = "";
const sources: string[] = [];

async function convo(workspaceId: string, question: string | null) {
  const c = await db.conversation.create({ data: { workspaceId, visitorId: `v_${Math.random().toString(36).slice(2)}` } });
  if (question) await markUnanswered(c.id, question);
  return c.id;
}

describe.skipIf(!hasDb)("unanswered questions (database)", () => {
  beforeAll(async () => {
    const mk = (name: string) => db.workspace.create({ data: { name, referralCode: `ua${Date.now()}${Math.random().toString(36).slice(2, 8)}` } });
    ws = { id: (await mk("unanswered test")).id, plan: "FREE" };
    otherWs = (await mk("other")).id;
  });
  afterAll(async () => {
    for (const id of sources) await db.job.deleteMany({ where: { kind: "index_source", payload: { path: ["sourceId"], equals: id } } });
    await db.workspace.deleteMany({ where: { id: { in: [ws.id, otherWs] } } });
  });

  it("groups similar questions with Postgres lexemes and counts them", async () => {
    await convo(ws.id, "Do you deliver on Sundays?");
    await convo(ws.id, "do you deliver on sunday");
    await convo(ws.id, "Can you deliver on Sundays?");
    await convo(ws.id, "Is there parking nearby?");
    await convo(ws.id, null);
    await convo(otherWs, "Do you deliver on Sundays?");
    const groups = await listUnanswered(ws.id);
    expect(groups.map((g) => g.count)).toEqual([3, 1]);
    expect(groups[1]!.text).toBe("Is there parking nearby?");
  });

  it("'Add the answer' saves a TEXT source titled with the question, queues indexing and resolves the group", async () => {
    const [group] = await listUnanswered(ws.id);
    const foreign = await convo(otherWs, "Do you deliver on Sundays?");
    const r = await addAnswer({ workspace: ws, ids: [...group!.ids, foreign], question: group!.text, answer: "Yes, Sundays 9am–1pm within 5 miles." });
    expect(r).toMatchObject({ ok: true, resolved: 3 });
    if (!r.ok) return;
    sources.push(r.sourceId);
    const source = await db.knowledgeSource.findUniqueOrThrow({ where: { id: r.sourceId } });
    expect(source).toMatchObject({ workspaceId: ws.id, type: "TEXT", title: group!.text, status: "QUEUED" });
    expect(source.content).toContain("Sundays 9am–1pm");
    expect(await db.job.count({ where: { kind: "index_source", payload: { path: ["sourceId"], equals: r.sourceId } } })).toBe(1);
    // Only that group is gone; the other workspace's question is untouched.
    expect((await listUnanswered(ws.id)).map((g) => g.text)).toEqual(["Is there parking nearby?"]);
    expect(await listUnanswered(otherWs)).toHaveLength(1);
    // Answering again does nothing.
    expect(await addAnswer({ workspace: ws, ids: group!.ids, question: group!.text, answer: "again" })).toMatchObject({ ok: false });
  });

  it("requires an answer and respects the Free page limit", async () => {
    const [group] = await listUnanswered(ws.id);
    expect(await addAnswer({ workspace: ws, ids: group!.ids, question: group!.text, answer: "  " })).toMatchObject({ ok: false });
    await db.knowledgeSource.create({ data: { workspaceId: ws.id, type: "WEBSITE", url: "https://x.example/", pageCount: 20 } });
    expect(await addAnswer({ workspace: ws, ids: group!.ids, question: group!.text, answer: "Yes." })).toMatchObject({ ok: false, error: expect.stringMatching(/20 knowledge pages/) });
  });
});
