// Phase 16 check: REST API v1 (auth, scopes, rate limit, conversations, reply, resolve/reopen, knowledge, usage),
// signed event webhooks + delivery log + retry scheduling, model choice reaching the provider, saved replies via "/",
// inbox keyboard shortcuts, /docs/api.
// Usage: node scripts/fake-ai.mjs 4010, then OSTEL_FAKE_AI_URL=http://127.0.0.1:4010/v1 ALLOW_PRIVATE_CRAWL=1 npm run dev
// (seeded DB), then npx tsx scripts/phase16-e2e.ts. Starts a webhook receiver on :4060.
import "dotenv/config";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { encryptSecret, sealString } from "../src/lib/crypto";
import { generateApiKey } from "../src/lib/api/keys";
import { verifyWebhook } from "../src/lib/webhook-signing";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
let failures = 0;
const check = (ok: boolean, label: string) => {
  console.info(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => Promise<T | null | undefined | false>, ms = 20_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) {
    const v = await fn();
    if (v) return v;
  }
  return null;
}

const SECRET = "whsec_phase16_e2e_secret";
type Got = { type: string; body: string; sig: string; delivery: string; verified: boolean };
const received: Got[] = [];
let failNext = 0;
const receiver = createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const sig = String(req.headers["ostel-signature"] ?? "");
  received.push({ type: String(req.headers["ostel-event"]), body, sig, delivery: String(req.headers["ostel-delivery"]), verified: verifyWebhook(SECRET, body, sig) });
  if (failNext > 0) {
    failNext--;
    return res.writeHead(500).end("nope");
  }
  res.writeHead(204).end();
});

async function api(path: string, key: string | null, init: RequestInit = {}) {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { ...(key && { authorization: `Bearer ${key}` }), ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, headers: res.headers, json: (await res.json().catch(() => null)) as Record<string, any> };
}

async function main() {
  await new Promise<void>((r) => receiver.listen(4060, "127.0.0.1", r));
  const user = await db.user.findUniqueOrThrow({ where: { email: "demo@ostel.dev" } });
  const ws = await db.workspace.findFirstOrThrow({ where: { memberships: { some: { userId: user.id, role: "OWNER" } }, agencyId: null }, orderBy: { createdAt: "asc" } });
  const widget = await db.widget.findFirstOrThrow({ where: { workspaceId: ws.id }, orderBy: { createdAt: "asc" } });
  await db.widget.update({ where: { id: widget.id }, data: { allowedOrigins: [] } });
  // Own key with a non-default vetted model.
  const sealed = encryptSecret("sk-fake-phase16-0000", `aicred:${ws.id}`);
  await db.aiCredential.upsert({
    where: { workspaceId: ws.id },
    create: { workspaceId: ws.id, provider: "OPENAI", source: "MANUAL", ...sealed, last4: "0000", chatModel: "gpt-4.1-mini" },
    update: { provider: "OPENAI", ...sealed, last4: "0000", chatModel: "gpt-4.1-mini", lastError: null },
  });

  // Keys + endpoint.
  await db.apiKey.deleteMany({ where: { workspaceId: ws.id, name: { startsWith: "p16" } } });
  await db.webhookEndpoint.deleteMany({ where: { workspaceId: ws.id, url: { startsWith: "http://127.0.0.1:4060" } } });
  const readKey = generateApiKey();
  const writeKey = generateApiKey();
  const revokedKey = generateApiKey();
  await db.apiKey.createMany({
    data: [
      { workspaceId: ws.id, name: "p16 read", scope: "READ", hash: readKey.hash, prefix: readKey.prefix, createdById: user.id },
      { workspaceId: ws.id, name: "p16 write", scope: "WRITE", hash: writeKey.hash, prefix: writeKey.prefix, createdById: user.id },
      { workspaceId: ws.id, name: "p16 revoked", scope: "WRITE", hash: revokedKey.hash, prefix: revokedKey.prefix, createdById: user.id, revokedAt: new Date() },
    ],
  });
  const stored = await db.apiKey.findMany({ where: { workspaceId: ws.id, name: { startsWith: "p16" } } });
  check(stored.every((k) => !k.hash.includes(k.prefix.slice(5)) && k.hash.length === 64), "API keys stored as SHA-256 hashes only");
  const ep = await db.webhookEndpoint.create({ data: { workspaceId: ws.id, url: "http://127.0.0.1:4060/hook", events: ["conversation.created", "conversation.needs_human", "message.created", "conversation.resolved"], secret: "" } });
  await db.webhookEndpoint.update({ where: { id: ep.id }, data: { secret: sealString(SECRET, `apiwebhook:${ep.id}`) } });

  // 1. Auth + scopes.
  check((await api("/api/v1/conversations", null)).status === 401, "no key → 401");
  check((await api("/api/v1/conversations", generateApiKey().token)).status === 401, "unknown key → 401");
  check((await api("/api/v1/conversations", revokedKey.token)).json?.error?.message === "This API key was revoked.", "revoked key → 401 revoked");
  const cross = await api("/api/v1/conversations", readKey.token, { headers: { origin: "https://evil.test" } });
  check(cross.status === 200, "bearer API isn't blocked by the CSRF origin check");

  // 2. A visitor chat → events.
  const visitorId = `v_p16_${Date.now()}`;
  const post = await fetch(`${base}/api/public/widget/${widget.publicKey}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ visitorId, content: "Do you ship to Canada?", visitorName: "Ana María" }),
  }).then((r) => r.json());
  const cid: string = post.conversationId;
  check(!!cid, "visitor message creates a conversation");
  const aiMsg = await until(() => db.message.findFirst({ where: { conversationId: cid, sender: "AI" } }));
  check(!!aiMsg, "AI answered");
  const last = await fetch("http://127.0.0.1:4010/last").then((r) => r.json()).catch(() => null);
  check(last?.model === "gpt-4.1-mini", `chosen model reaches the provider (${last?.model})`);

  const types = await until(async () => {
    const t = received.filter((r) => r.body.includes(cid)).map((r) => r.type);
    return t.includes("conversation.created") && t.filter((x) => x === "message.created").length >= 2 && t;
  });
  check(!!types, `conversation.created + message.created (visitor, AI) delivered: ${types}`);
  check(received.length > 0 && received.every((r) => r.verified), "every delivery verifies with Ostel-Signature");
  const created = received.find((r) => r.type === "conversation.created" && r.body.includes(cid));
  const createdBody = created && JSON.parse(created.body);
  check(createdBody?.data?.conversation?.visitor?.name === "Ana María" && createdBody?.id === created?.delivery, "event body: conversation object, id = Ostel-Delivery");

  // 3. Read endpoints.
  const list = await api("/api/v1/conversations?limit=2", readKey.token);
  check(list.status === 200 && Array.isArray(list.json.data) && list.json.data.length <= 2, "list conversations");
  if (list.json.nextCursor) {
    const next = await api(`/api/v1/conversations?limit=2&cursor=${list.json.nextCursor}`, readKey.token);
    check(next.status === 200 && next.json.data[0]?.id !== list.json.data[0]?.id, "cursor paging");
  }
  check((await api("/api/v1/conversations?status=bogus", readKey.token)).json?.error?.code === "invalid_request", "bad status → 400 invalid_request");
  const one = await api(`/api/v1/conversations/${cid}`, readKey.token);
  check(one.json?.data?.id === cid && one.json.data.status === "ai_handling", "get conversation");
  const msgs = await api(`/api/v1/conversations/${cid}/messages`, readKey.token);
  check(msgs.json?.data?.map((m: { sender: string }) => m.sender).join(",") === "visitor,ai", "list messages (visitor, ai)");
  check((await api("/api/v1/conversations/nope_123", readKey.token)).status === 404, "unknown conversation → 404");
  const other = await db.conversation.findFirst({ where: { workspaceId: { not: ws.id } }, select: { id: true } });
  if (other) check((await api(`/api/v1/conversations/${other.id}`, readKey.token)).status === 404, "another workspace's conversation → 404");

  // 4. Escalation → needs_human event.
  await fetch(`${base}/api/public/widget/${widget.publicKey}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base },
    body: JSON.stringify({ visitorId, conversationId: cid, content: "talk to a human please", requestHuman: true }),
  });
  check(!!(await until(async () => received.some((r) => r.type === "conversation.needs_human" && r.body.includes(cid)))), "conversation.needs_human delivered");

  // 5. Writes.
  const denied = await api(`/api/v1/conversations/${cid}/messages`, readKey.token, { method: "POST", body: JSON.stringify({ content: "hi" }) });
  check(denied.status === 403 && denied.json.error.code === "forbidden", "read key can't reply → 403");
  const reply = await api(`/api/v1/conversations/${cid}/messages`, writeKey.token, { method: "POST", body: JSON.stringify({ content: "Yes, we ship to Canada!" }) });
  check(reply.status === 201 && reply.json.data.sender === "agent" && reply.json.data.authorName, "write key sends an agent reply");
  check((await db.conversation.findUniqueOrThrow({ where: { id: cid } })).status === "HUMAN_HANDLING", "reply takes over the chat");
  check((await api(`/api/v1/conversations/${cid}/messages`, writeKey.token, { method: "POST", body: "{" })).json?.error?.code === "invalid_json", "bad JSON → 400");
  check((await api(`/api/v1/conversations/${cid}/messages`, writeKey.token, { method: "POST", body: JSON.stringify({ content: " " }) })).status === 400, "empty reply → 400");

  failNext = 1; // the resolved event's first attempt fails → retry scheduled
  const resolved = await api(`/api/v1/conversations/${cid}/resolve`, writeKey.token, { method: "POST" });
  check(resolved.json?.data?.status === "resolved", "resolve");
  const retrying = await until(() =>
    db.webhookDelivery.findFirst({ where: { endpointId: ep.id, responseStatus: 500, attempts: 1, status: "PENDING", nextAttemptAt: { not: null } } }),
  );
  if (!retrying) console.info(await db.webhookDelivery.findMany({ where: { endpointId: ep.id }, select: { type: true, status: true, attempts: true, responseStatus: true, error: true } }));
  check(!!retrying && retrying.responseStatus === 500 && Math.abs(retrying.nextAttemptAt!.getTime() - retrying.updatedAt.getTime() - 60_000) < 2_000, "failed delivery logged and retried in 1 min");
  const reopened = await api(`/api/v1/conversations/${cid}/reopen`, writeKey.token, { method: "POST" });
  check(reopened.json?.data?.status === "human_handling", "reopen");

  // 6. Knowledge + usage.
  const add = await api("/api/v1/knowledge/sources", writeKey.token, { method: "POST", body: JSON.stringify({ type: "text", title: "p16 holiday hours", text: "Closed Dec 25." }) });
  check(add.status === 201 && add.json.data.type === "text" && ["queued", "indexing", "ready"].includes(add.json.data.status), "add TEXT knowledge source");
  const badSrc = await api("/api/v1/knowledge/sources", writeKey.token, { method: "POST", body: JSON.stringify({ type: "pdf" }) });
  check(badSrc.status === 400, "unsupported source type → 400");
  const sources = await api("/api/v1/knowledge/sources", readKey.token);
  check(sources.json?.data?.some((s: { id: string }) => s.id === add.json.data.id), "list knowledge sources");
  await db.knowledgeSource.deleteMany({ where: { workspaceId: ws.id, title: "p16 holiday hours" } });
  const usage = await api("/api/v1/usage", readKey.token);
  check(usage.status === 200 && typeof usage.json.data.conversationsThisMonth === "number" && "aiCredits" in usage.json.data, "usage");

  // 7. Rate limit: 60/minute per key.
  let limited: Awaited<ReturnType<typeof api>> | null = null;
  for (let i = 0; i < 70 && !limited; i++) {
    const r = await api("/api/v1/usage", readKey.token);
    if (r.status === 429) limited = r;
  }
  check(!!limited && Number(limited.headers.get("retry-after")) >= 1, "rate limited with Retry-After");
  check((await api("/api/v1/usage", writeKey.token)).status === 200, "other keys keep their own limit");
  check(!!(await db.apiKey.findFirst({ where: { id: stored.find((k) => k.name === "p16 read")!.id, lastUsedAt: { not: null } } })), "lastUsedAt recorded");

  // 8. UI: saved replies, shortcuts, developers page, docs.
  await db.savedReply.deleteMany({ where: { workspaceId: ws.id, title: { startsWith: "p16" } } });
  await db.savedReply.create({ data: { workspaceId: ws.id, title: "p16 Refund policy", content: "Hi {visitor_name}, refunds take 5 days. — {agent_name}" } });
  const browser = await chromium.launch();
  try {
    const p = await (await browser.newContext()).newPage();
    await p.goto(`${base}/login`);
    await p.getByLabel("Email").fill("demo@ostel.dev");
    await p.getByLabel("Password").fill("ostel-demo");
    await p.getByRole("button", { name: "Log in", exact: true }).click();
    await p.waitForURL(/\/(inbox|start)/);
    await p.goto(`${base}/inbox?f=needs_human&c=${cid}`);
    const box = p.locator("#reply");
    await box.waitFor();
    await box.fill("/p16 ref");
    await box.fill("/p16");
    check(await p.getByRole("option", { name: /p16 Refund policy/ }).isVisible(), "typing / shows saved replies");
    await box.press("Enter");
    const filled = await box.inputValue();
    const me = user.name?.split(" ")[0] ?? "the team";
    check(filled === `Hi Ana, refunds take 5 days. — ${me}`, `saved reply inserted with variables ("${filled}")`);
    await box.press("Escape");
    await p.keyboard.press("?");
    check(await p.getByRole("dialog", { name: "Keyboard shortcuts" }).isVisible(), "? shows the shortcut list");
    await p.keyboard.press("Escape");
    await p.keyboard.press("r");
    check(await box.evaluate((el) => el === document.activeElement), "r focuses the reply box");
    await box.press("Escape");
    await p.keyboard.press("e");
    check(!!(await until(async () => (await db.conversation.findUniqueOrThrow({ where: { id: cid } })).status === "RESOLVED", 8000)), "e resolves the conversation");

    await p.goto(`${base}/developers`);
    check(await p.getByText("p16 write").isVisible(), "Developers page lists keys");
    check(!(await p.content()).includes(writeKey.token), "full key never shown again");
    check(await p.getByText("conversation.resolved").first().isVisible(), "delivery log shows deliveries");
    await p.getByLabel("Name").fill("p16 ui key");
    await p.getByRole("button", { name: "Create key" }).click();
    check(await p.getByText(/^ostk_[0-9a-f]{48}$/).waitFor({ timeout: 10_000 }).then(() => true, () => false), "new key shown once after creating");

    await p.goto(`${base}/ai-key`);
    check((await p.getByTestId("model-note").innerText()).length > 10, "model picker shows a cost/quality note");

    await p.goto(`${base}/docs/api`);
    check(await p.getByRole("heading", { name: "API & webhooks" }).isVisible(), "/docs/api renders");
    check(await p.getByText("Webhooks by Zapier").first().isVisible(), "docs include the Zapier how-to");
  } finally {
    await browser.close();
  }

  await db.webhookEndpoint.delete({ where: { id: ep.id } });
  await db.apiKey.deleteMany({ where: { workspaceId: ws.id, name: { startsWith: "p16" } } });
  await db.savedReply.deleteMany({ where: { workspaceId: ws.id, title: { startsWith: "p16" } } });
  await db.aiCredential.update({ where: { workspaceId: ws.id }, data: { chatModel: "gpt-4o-mini" } });
}

main()
  .catch((err) => {
    console.error(err);
    failures++;
  })
  .finally(async () => {
    receiver.close();
    await db.$disconnect();
    console.info(failures ? `\n${failures} check(s) failed` : "\nAll Phase 16 checks passed");
    process.exit(failures ? 1 : 0);
  });
