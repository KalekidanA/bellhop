// Phase 6 browser check: the embeddable widget on a third-party page, against a dev server started with
// OSTEL_FAKE_AI_URL. Usage: node scripts/fake-ai.mjs 4010 & OSTEL_FAKE_AI_URL=… npm run dev & npx tsx scripts/phase6-e2e.ts
import "dotenv/config";
import { createServer } from "node:http";
import { gzipSync } from "node:zlib";
import { chromium, type Page } from "playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { encryptSecret } from "../src/lib/crypto";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const base = process.env.APP_URL ?? "http://localhost:3000";
const SITE = "http://127.0.0.1:4030";
const OTHER = "http://127.0.0.1:4031";
let failures = 0;
const check = (ok: boolean, label: string) => {
  console.info(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures++;
};
const until = async (fn: () => Promise<boolean> | boolean, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await fn()) return true;
  return false;
};

let publicKey = "";
const hostPage = (title: string) =>
  `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1><a href="/other">Other page</a>` +
  `<script src="${base}/widget.js" data-key="${publicKey}" async></script></body></html>`;
const sites = [4030, 4031].map((port) =>
  createServer((req, res) => res.writeHead(200, { "content-type": "text/html" }).end(hostPage(`Shop ${port} ${req.url}`))).listen(port),
);

async function login(page: Page) {
  await page.goto(`${base}/login`);
  await page.getByLabel("Email").fill("demo@ostel.dev");
  await page.getByLabel("Password").fill("ostel-demo");
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(/\/inbox/);
}

async function setKey(workspaceId: string) {
  const sealed = encryptSecret("sk-fake-phase6-0000", `aicred:${workspaceId}`);
  const data = { provider: "OPENAI" as const, ...sealed, last4: "0000", chatModel: "gpt-4o-mini", lastError: null };
  await db.aiCredential.upsert({ where: { workspaceId }, create: { workspaceId, source: "MANUAL", ...data }, update: data });
}

async function main() {
  const ws = await db.workspace.findFirstOrThrow({ where: { memberships: { some: { user: { email: "demo@ostel.dev" } } } } });
  const widget = await db.widget.findFirstOrThrow({ where: { workspaceId: ws.id }, orderBy: { createdAt: "asc" } });
  publicKey = widget.publicKey;
  const original = { allowedOrigins: widget.allowedOrigins, showBadge: widget.showBadge, botName: widget.botName, primaryColor: widget.primaryColor };
  await db.workspace.update({ where: { id: ws.id }, data: { plan: "FREE" } });
  await db.widget.update({ where: { id: widget.id }, data: { allowedOrigins: [SITE, base], showBadge: false, offlineEmailCapture: true } });
  await setKey(ws.id);
  await db.knowledgeSource.deleteMany({ where: { workspaceId: ws.id, title: "E2E shipping" } });
  await db.knowledgeSource.create({
    data: {
      workspaceId: ws.id, type: "PAGE", url: "https://acme.example/shipping", title: "E2E shipping", status: "READY", pageCount: 1,
      chunks: { create: { workspaceId: ws.id, url: "https://acme.example/shipping", heading: "Shipping", content: "We ship within the US only.", tokenCount: 8, position: 0 } },
    },
  });

  // Size budget, as served.
  const js = Buffer.from(await (await fetch(`${base}/widget.js`)).arrayBuffer());
  check(js.length > 0 && gzipSync(js).length < 25 * 1024, `widget.js served, ${(gzipSync(js).length / 1024).toFixed(1)} KB gzipped`);

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const agent = await context.newPage();
  await login(agent);

  // Visitor on the customer's site (different origin, in its own browser context).
  const vctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const site = await vctx.newPage();
  await site.goto(`${SITE}/pricing`, { referer: "https://google.com/" });
  const launcher = site.getByRole("button", { name: "Open chat" });
  check(await until(() => launcher.isVisible()), "launcher renders on a third-party page");
  check((await site.locator("[data-ostel]").evaluate((el) => !!el.shadowRoot)) === true, "widget lives in a shadow root");
  await launcher.click();
  const panel = site.getByRole("dialog", { name: widget.botName });
  check(await panel.getByText(widget.greeting).isVisible(), "greeting shown");
  const badge = panel.getByRole("link", { name: "Powered by Ostel" });
  check((await badge.getAttribute("href")) === `https://ostel.thalorlabs.app/?ref=${ws.referralCode}`, "badge forced on for Free, with ?ref=");

  await panel.getByLabel("Message").fill("Do you ship abroad?");
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  check(await until(() => panel.getByText("We ship within the US only", { exact: false }).first().isVisible()), "AI answer streams in");
  const cite = panel.getByRole("link", { name: /Shipping|E2E shipping|acme\.example/ }).first();
  check(await until(async () => (await cite.getAttribute("href")) === "https://acme.example/shipping"), "citation links to the source");
  check((await panel.locator("sup a").first().getAttribute("href")) === "https://acme.example/shipping", "inline [n] is a link");

  const convo = await db.conversation.findFirstOrThrow({ where: { workspaceId: ws.id }, orderBy: { createdAt: "desc" } });
  check(convo.pageUrl === `${SITE}/pricing`, "page URL sent");
  check(convo.referrer === "https://google.com/", "referrer sent");

  // Reload: same visitor, same conversation, history restored, panel stays open.
  await site.reload();
  const panel2 = site.getByRole("dialog", { name: widget.botName });
  check(await until(() => panel2.getByText("Do you ship abroad?").isVisible()), "conversation resumes after reload");
  check(await until(async () => (await panel2.getByText("We ship within the US only", { exact: false }).count()) === 1), "no duplicate messages after resume");

  // Talk to a human → agent replies live from the inbox.
  await panel2.getByRole("button", { name: "Talk to a human" }).click();
  check(await until(() => panel2.getByText("I've asked someone from the team to join").isVisible()), "handoff note shown");
  check(await until(async () => !(await panel2.getByRole("button", { name: "Talk to a human" }).isVisible())), "human button hidden once escalated");
  await agent.goto(`${base}/inbox`);
  await agent.getByRole("button", { name: new RegExp(`Visitor ${convo.visitorId.slice(-4)}`) }).click();
  await agent.getByLabel("Reply").pressSequentially("On it", { delay: 30 });
  check(await until(() => panel2.getByText(/is typing…/).isVisible(), 6000), "agent typing shows in the widget");
  await agent.getByLabel("Reply").fill("Hi, Sam from the team here.");
  await agent.getByRole("button", { name: "Send", exact: true }).click();
  check(await until(() => panel2.getByText("Hi, Sam from the team here.").isVisible()), "agent reply arrives live");

  // Minimized → unread dot on a new agent message.
  await panel2.getByRole("button", { name: "Minimize chat" }).click();
  await agent.getByLabel("Reply").fill("Anything else?");
  await agent.getByRole("button", { name: "Send", exact: true }).click();
  check(await until(() => site.locator("[data-ostel] .dot").isVisible()), "unread dot while minimized");

  // Origin lock: another site can't use the widget.
  const other = await vctx.newPage();
  await other.goto(OTHER);
  await other.waitForTimeout(1500);
  check((await other.getByRole("button", { name: "Open chat" }).count()) === 0, "widget hidden on a non-allowed origin");
  const denied = await fetch(`${base}/api/public/widget/${publicKey}/config`, { headers: { origin: OTHER } });
  check(denied.status === 403 && !denied.headers.get("access-control-allow-origin"), "API 403s a non-allowed origin, no CORS header");
  const pre = await fetch(`${base}/api/public/widget/${publicKey}/messages`, { method: "OPTIONS", headers: { origin: SITE } });
  check(pre.headers.get("access-control-allow-origin") === SITE, "preflight allows the listed origin");
  const cfg = await (await fetch(`${base}/api/public/widget/${publicKey}/config`, { headers: { origin: SITE } })).text();
  check(!/sk-|ciphertext|systemPrompt|aicred/i.test(cfg), "config leaks no secrets");

  // Rate limit: one visitor flooding messages gets 429 with Retry-After.
  const vid = `v_flood_${Date.now()}`;
  let conversationId: string | undefined;
  let limited: Response | undefined;
  for (let i = 0; i < 15 && !limited; i++) {
    const r = await fetch(`${base}/api/public/widget/${publicKey}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: SITE },
      body: JSON.stringify({ visitorId: vid, conversationId, content: `I want a human, flood ${i}`, requestHuman: true }),
    });
    if (r.status === 429) limited = r;
    else conversationId = ((await r.json()) as { conversationId: string }).conversationId;
  }
  check(!!limited && Number(limited.headers.get("retry-after")) > 0, "per-visitor token bucket returns 429 + Retry-After");

  // Offline email capture: nobody online and no AI key.
  await agent.close();
  await db.membership.updateMany({ where: { workspaceId: ws.id }, data: { lastSeenAt: null } });
  await db.aiCredential.deleteMany({ where: { workspaceId: ws.id } });
  await new Promise((r) => setTimeout(r, 6_000)); // widget availability is cached ≤5s
  const octx = await browser.newContext();
  const off = await octx.newPage();
  await off.goto(SITE);
  await off.getByRole("button", { name: "Open chat" }).click();
  const opanel = off.getByRole("dialog", { name: widget.botName });
  check(await until(() => opanel.getByLabel("Your email").isVisible()), "offline email capture shown");
  await opanel.getByLabel("Message").fill("Do you do refunds?");
  await opanel.getByRole("button", { name: "Send", exact: true }).click();
  check((await opanel.getByText("Do you do refunds?").count()) === 0, "email is required before sending");
  await opanel.getByLabel("Your email").fill("visitor@example.com");
  await opanel.getByRole("button", { name: "Send", exact: true }).click();
  check(await until(() => opanel.getByText("Do you do refunds?").isVisible()), "message sent with email");
  check(await until(async () => !(await opanel.getByLabel("Your email").isVisible())), "email field hidden after capture");
  const oc = await db.conversation.findFirst({ where: { workspaceId: ws.id, visitorEmail: "visitor@example.com" }, orderBy: { createdAt: "desc" } });
  check(!!oc, "visitor email stored on the conversation");
  await setKey(ws.id);

  // Settings page: live preview + save.
  const admin = await context.newPage();
  await login(admin);
  await admin.goto(`${base}/widget`);
  const preview = admin.locator("[id^=ostel-preview-]");
  const pdialog = preview.getByRole("dialog");
  check(await until(() => pdialog.isVisible()), "live preview mounts the real widget");
  await admin.getByLabel("Bot name").fill("Penny");
  check(await until(async () => (await pdialog.getAttribute("aria-label")) === "Penny"), "preview updates as you type");
  check(await admin.getByLabel(/Show .Powered by Ostel/).isDisabled(), "badge toggle locked on Free");
  await admin.getByLabel("Primary color", { exact: true }).fill("#3E6B4F");
  await admin.getByRole("button", { name: "Save widget" }).click();
  check(await until(() => admin.getByText("Widget saved.").isVisible()), "settings saved");
  const saved = await db.widget.findUniqueOrThrow({ where: { id: widget.id } });
  check(saved.botName === "Penny" && saved.primaryColor === "#3E6B4F" && saved.showBadge, "saved values (badge still forced on)");
  check(saved.allowedOrigins.includes(SITE), "allowed origins kept");
  await admin.screenshot({ path: process.env.SHOT ?? "/tmp/phase6-widget-settings.png", fullPage: true });

  await db.widget.update({ where: { id: widget.id }, data: original });
  await browser.close();
}

main()
  .catch((err) => {
    console.error(err);
    failures++;
  })
  .finally(async () => {
    sites.forEach((s) => s.close());
    await db.$disconnect();
    console.info(failures ? `${failures} check(s) failed` : "all checks passed");
    process.exit(failures ? 1 : 0);
  });
