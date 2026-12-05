// Phase 17 check: PWA files (manifest, service worker, offline page, icons), Settings "Phone inbox", automatic
// language (Spanish visitor → Spanish AI prompt + Spanish system note), push fan-out job on escalation,
// inbox Auto-translate (visitor message shown in English, reply sent translated, original kept).
// Usage: node scripts/fake-ai.mjs 4010, then VAPID_* set (node scripts/vapid-keys.mjs) and
// OSTEL_FAKE_AI_URL=http://127.0.0.1:4010/v1 npm run dev (seeded DB), then npx tsx scripts/phase17-e2e.ts.
import "dotenv/config";
import { chromium } from "playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { encryptSecret } from "../src/lib/crypto";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
let failures = 0;
const check = (ok: boolean, label: string) => {
  console.info(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => Promise<T | null | undefined | false>, ms = 15_000): Promise<T | null> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) {
    const v = await fn();
    if (v) return v;
  }
  return null;
}

async function main() {
  const ws = await db.workspace.findFirstOrThrow({ where: { memberships: { some: { user: { email: "demo@ostel.dev" } } } } });
  const user = await db.user.findUniqueOrThrow({ where: { email: "demo@ostel.dev" } });
  const widget = await db.widget.findFirstOrThrow({ where: { workspaceId: ws.id }, orderBy: { createdAt: "asc" } });
  await db.workspace.update({ where: { id: ws.id }, data: { plan: "FREE" } });
  await db.widget.update({ where: { id: widget.id }, data: { allowedOrigins: [] } });
  const sealed = encryptSecret("sk-fake-phase17-0000", `aicred:${ws.id}`);
  const key = { provider: "OPENAI" as const, ...sealed, last4: "0000", chatModel: "gpt-4o-mini", lastError: null };
  await db.aiCredential.upsert({ where: { workspaceId: ws.id }, create: { workspaceId: ws.id, source: "MANUAL", ...key }, update: key });

  // PWA files
  const manifest = await fetch(`${base}/manifest.webmanifest`);
  const m = (await manifest.json()) as { name: string; start_url: string; icons: { src: string }[] };
  check(manifest.ok && m.name === "Ostel inbox" && m.start_url === "/inbox", "manifest served");
  check((await Promise.all(m.icons.map((i) => fetch(`${base}${i.src}`).then((r) => r.ok)))).every(Boolean), "manifest icons load");
  const sw = await fetch(`${base}/sw.js`);
  check(sw.ok && (await sw.text()).includes("showNotification"), "service worker served");
  check((await fetch(`${base}/offline`)).ok, "offline page served");

  // Push target: a device for the demo user (delivery itself is covered by unit tests with a mocked push service).
  const endpoint = `https://push.example.net/p17/${Date.now()}`;
  await db.pushSubscription.create({ data: { userId: user.id, endpoint, p256dh: "x", auth: "y" } });

  // Spanish visitor
  const api = `${base}/api/public/widget/${widget.publicKey}`;
  const visitorId = `p17visitor${Date.now()}`;
  const post = (content: string, extra = {}) =>
    fetch(`${api}/messages`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ visitorId, content, lang: "es-MX", ...extra, conversationId: cid || undefined }) }).then((r) => r.json() as Promise<{ conversationId: string }>);
  let cid = "";
  cid = (await post("Hola, ¿hacen envíos a México? No encuentro el precio.")).conversationId;
  const convo = await db.conversation.findUniqueOrThrow({ where: { id: cid } });
  check(convo.visitorLanguage === "es" && convo.browserLanguage === "es", "visitor language detected (es) + browser hint stored");
  const aiReq = await until(async () => {
    const last = (await fetch("http://127.0.0.1:4010/last").then((r) => r.json())) as { messages?: { content: string }[] } | null;
    return last?.messages?.[0]?.content.includes("most likely Spanish") ? last : null;
  });
  check(!!aiReq, "AI asked to answer in Spanish");
  await until(() => db.message.findFirst({ where: { conversationId: cid, sender: "AI" } }));

  await post("Quiero hablar con una persona", { requestHuman: true });
  const note = await until(() => db.message.findFirst({ where: { conversationId: cid, sender: "SYSTEM" } }));
  check(!!note?.content?.startsWith("He pedido a alguien del equipo"), "hand-off note in Spanish");
  const pushJob = await until(() => db.job.findFirst({ where: { kind: "deliver_push", payload: { path: ["tag"], equals: cid } } }), 20_000);
  check(!!pushJob && !!(pushJob.payload as Record<string, string>).title?.includes("needs a human"), "push queued to the team's device on escalation");

  // Agent with an English browser
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ locale: "en-US", viewport: { width: 390, height: 844 } });
    const p = await ctx.newPage();
    await p.goto(`${base}/login`);
    await p.getByLabel("Email").fill("demo@ostel.dev");
    await p.getByLabel("Password").fill("ostel-demo");
    await p.getByRole("button", { name: "Log in", exact: true }).click();
    await p.waitForURL(/\/(inbox|start)/);
    await p.goto(`${base}/settings`);
    check(await p.getByRole("heading", { name: "Phone inbox" }).isVisible(), "Settings shows the Phone inbox section");
    check(await p.getByText(/Notifications on this device/).isVisible(), "push toggle area shown");

    await p.goto(`${base}/inbox?f=needs_human&c=${cid}`);
    const toggle = p.getByRole("switch", { name: "Auto-translate" });
    await toggle.waitFor({ timeout: 15_000 });
    check(await p.getByText("Visitor writes in Spanish").isVisible(), "inbox shows the visitor's language");
    await toggle.click();
    const translated = p.getByText("(English) Hola, ¿hacen envíos a México?");
    check(await translated.waitFor({ timeout: 15_000 }).then(() => true, () => false), "visitor message translated for the agent");
    await p.locator("#reply").fill("It ships in two days.");
    await p.getByRole("button", { name: "Send", exact: true }).click();
    const sent = await until(() => db.message.findFirst({ where: { conversationId: cid, sender: "AGENT" }, orderBy: { createdAt: "desc" } }));
    check(sent?.content === "(Spanish) It ships in two days." && (sent.translations as Record<string, string>)?.en === "It ships in two days.", "reply sent in Spanish, original kept");
    check(await p.getByText("You wrote").first().waitFor({ timeout: 10_000 }).then(() => true, () => false), "agent sees what they wrote under the translation");
  } finally {
    await browser.close();
    await db.pushSubscription.deleteMany({ where: { endpoint } });
    await db.job.deleteMany({ where: { kind: { in: ["deliver_push", "notify_push"] }, payload: { path: ["tag"], equals: cid } } });
  }
  console.info(failures ? `${failures} check(s) failed` : "all phase 17 checks passed");
  process.exit(failures ? 1 : 0);
}

void main();
