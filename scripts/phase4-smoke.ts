// End-to-end check of the public message + SSE routes against a running dev server
// started with BELLHOP_FAKE_AI_URL (see scripts/fake-ai.mjs). Usage: npx tsx scripts/phase4-smoke.ts
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { encryptSecret } from "../src/lib/crypto";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const base = process.env.APP_URL ?? "http://localhost:3000";
let failures = 0;
const check = (ok: boolean, label: string) => {
  console.info(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures++;
};

type Ev = { event: string; data: Record<string, unknown> };

async function collect(publicKey: string, convoId: string, visitorId: string, until: (evs: Ev[]) => boolean, ms = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const evs: Ev[] = [];
  try {
    const res = await fetch(`${base}/api/public/widget/${publicKey}/conversations/${convoId}/stream?visitorId=${visitorId}`, { signal: ctrl.signal });
    const reader = res.body!.getReader();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += new TextDecoder().decode(value);
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const event = block.match(/^event: (.*)$/m)?.[1];
        const data = block.match(/^data: (.*)$/m)?.[1];
        if (event && data) evs.push({ event, data: JSON.parse(data) });
      }
      if (until(evs)) break;
    }
  } catch {
    // timeout
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
  return evs;
}

const post = (publicKey: string, body: Record<string, unknown>) =>
  fetch(`${base}/api/public/widget/${publicKey}/messages`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(
    async (r) => ({ status: r.status, body: (await r.json()) as { conversationId: string; aiWillAnswer: boolean } }),
  );

const lastMessage = (evs: Ev[]) => evs.filter((e) => e.event === "message").at(-1)?.data.message as { sender: string; content: string; citations: unknown[] } | undefined;
const status = (id: string) => db.conversation.findUniqueOrThrow({ where: { id } }).then((c) => c);

async function main() {
  const widget = await db.widget.findFirstOrThrow({ orderBy: { createdAt: "asc" } });
  const ws = widget.workspaceId;
  const pk = widget.publicKey;
  const vid = () => `v_smoke_${Math.random().toString(36).slice(2, 12)}`;

  // Knowledge for citations.
  await db.knowledgeSource.deleteMany({ where: { workspaceId: ws, title: "Smoke shipping" } });
  await db.knowledgeSource.create({
    data: {
      workspaceId: ws, type: "PAGE", url: "https://acme.example/shipping", title: "Smoke shipping", status: "READY", pageCount: 1,
      chunks: { create: { workspaceId: ws, url: "https://acme.example/shipping", heading: "Shipping", content: "We ship within the US only.", tokenCount: 8, position: 0 } },
    },
  });

  // 1. No key → polite fallback, NEEDS_HUMAN(no_key).
  await db.aiCredential.deleteMany({ where: { workspaceId: ws } });
  let v = vid();
  let r = await post(pk, { visitorId: v, content: "Do you ship to Canada?" });
  check(r.status === 201 && r.body.aiWillAnswer, "message accepted");
  let evs = await collect(pk, r.body.conversationId, v, (e) => e.some((x) => x.event === "status"));
  check(lastMessage(evs)?.sender === "SYSTEM", "no key: fallback note sent");
  let c = await status(r.body.conversationId);
  check(c.status === "NEEDS_HUMAN" && c.escalationReason === "no_key", "no key: NEEDS_HUMAN(no_key)");

  // Fake key from here on.
  const sealed = encryptSecret("sk-fake-smoke-key-0000", `aicred:${ws}`);
  await db.aiCredential.create({ data: { workspaceId: ws, provider: "OPENAI", source: "MANUAL", ...sealed, last4: "0000", chatModel: "gpt-4o-mini", embedModel: null } });

  // 2. Confident cited answer, tag hidden.
  v = vid();
  r = await post(pk, { visitorId: v, content: "Do you ship to Canada?" });
  evs = await collect(pk, r.body.conversationId, v, (e) => lastMessage(e)?.sender === "AI");
  const streamed = evs.filter((e) => e.event === "delta").map((e) => e.data.text).join("");
  const ai = lastMessage(evs);
  check(streamed.length > 0 && !streamed.includes("<") && !streamed.includes("confidence"), "deltas streamed without the confidence tag");
  check(!!ai && !ai.content.includes("confidence") && ai.citations.length === 1, "AI message saved with 1 citation");
  const saved = await db.message.findFirst({ where: { conversationId: r.body.conversationId, sender: "AI" } });
  check(saved?.confidence === 0.91, "confidence 0.91 stored");
  check((await status(r.body.conversationId)).status === "AI_HANDLING", "stays AI_HANDLING");

  // 3. "I don't know" + low confidence → NEEDS_HUMAN(low_confidence).
  r = await post(pk, { visitorId: v, conversationId: r.body.conversationId, content: "Do you deliver to Mars?" });
  await collect(pk, r.body.conversationId, v, (e) => e.some((x) => x.event === "status"));
  c = await status(r.body.conversationId);
  check(c.status === "NEEDS_HUMAN" && c.escalationReason === "low_confidence", "low confidence → NEEDS_HUMAN(low_confidence)");
  let job = null;
  for (let i = 0; i < 20 && !job; i++, await new Promise((res) => setTimeout(res, 100)))
    job = await db.job.findFirst({ where: { kind: "notify_escalation", payload: { path: ["conversationId"], equals: c.id } } });
  check(!!job, "escalation alert job queued");

  // 4. Visitor asks for a human.
  v = vid();
  r = await post(pk, { visitorId: v, content: "Can I talk to a human please?" });
  c = await status(r.body.conversationId);
  check(!r.body.aiWillAnswer && c.status === "NEEDS_HUMAN" && c.escalationReason === "visitor_request", "visitor request → NEEDS_HUMAN(visitor_request)");

  // 5. Agent takeover stops the AI.
  v = vid();
  r = await post(pk, { visitorId: v, content: "Do you ship fast?" });
  await collect(pk, r.body.conversationId, v, (e) => lastMessage(e)?.sender === "AI");
  await db.conversation.update({ where: { id: r.body.conversationId }, data: { status: "HUMAN_HANDLING" } });
  const r2 = await post(pk, { visitorId: v, conversationId: r.body.conversationId, content: "Do you ship on weekends?" });
  await new Promise((res) => setTimeout(res, 1500));
  const after = await db.message.count({ where: { conversationId: r.body.conversationId, sender: "AI" } });
  check(!r2.body.aiWillAnswer && after === 1, "HUMAN_HANDLING: AI stays quiet");

  // 6. Origin + validation guards.
  const bad = await fetch(`${base}/api/public/widget/${pk}/messages`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: "{}" });
  check(bad.status === 403, "foreign origin rejected");
  check((await post(pk, { visitorId: "x", content: "" })).status === 400, "invalid body rejected");
  check((await post("pk_nope", { visitorId: v, content: "hi" })).status === 404, "unknown widget 404");
  const other = await fetch(`${base}/api/public/widget/${pk}/conversations/${r.body.conversationId}/stream?visitorId=v_someone_else`);
  check(other.status === 404, "other visitor can't read the stream");

  console.info(failures ? `${failures} check(s) failed` : "all checks passed");
  process.exitCode = failures ? 1 : 0;
}

main().finally(() => db.$disconnect());
