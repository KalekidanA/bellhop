// Phase 5 browser check: realtime inbox + signed webhook alerts, against a dev server started with
// OSTEL_FAKE_AI_URL and ALLOW_PRIVATE_CRAWL=1 (so the local webhook receiver is allowed).
// Usage: node scripts/fake-ai.mjs 4010 & OSTEL_FAKE_AI_URL=… ALLOW_PRIVATE_CRAWL=1 npm run dev & npx tsx scripts/phase5-e2e.ts
import "dotenv/config";
import { createServer } from "node:http";
import { chromium, type Page } from "playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { encryptSecret } from "../src/lib/crypto";
import { verifyWebhook } from "../src/lib/webhook-signing";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const base = process.env.APP_URL ?? "http://localhost:3000";
let failures = 0;
const check = (ok: boolean, label: string) => {
  console.info(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures++;
};
const until = async (fn: () => Promise<boolean> | boolean, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await fn()) return true;
  return false;
};

// Local webhook receiver.
type Hook = { body: string; signature: string | undefined; type: string | undefined };
const hooks: Hook[] = [];
const receiver = createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  hooks.push({ body, signature: req.headers["ostel-signature"] as string, type: req.headers["ostel-event"] as string });
  res.writeHead(200).end("ok");
}).listen(4020);

async function login(page: Page) {
  await page.goto(`${base}/login`);
  await page.getByLabel("Email").fill("demo@ostel.dev");
  await page.getByLabel("Password").fill("ostel-demo");
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(/\/inbox/);
}

async function main() {
  const ws = await db.workspace.findFirstOrThrow({ where: { memberships: { some: { user: { email: "demo@ostel.dev" } } } } });
  await db.alertChannel.deleteMany({ where: { workspaceId: ws.id } });
  // An OpenAI-type key so the fake provider answers.
  const sealed = encryptSecret("sk-fake-phase5-0000", `aicred:${ws.id}`);
  await db.aiCredential.upsert({
    where: { workspaceId: ws.id },
    create: { workspaceId: ws.id, provider: "OPENAI", source: "MANUAL", ...sealed, last4: "0000", chatModel: "gpt-4o-mini" },
    update: { provider: "OPENAI", ...sealed, last4: "0000", chatModel: "gpt-4o-mini", lastError: null },
  });

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const agent = await context.newPage();
  await login(agent);

  // Settings: add a signed webhook; Slack is Pro-only on Free.
  await agent.goto(`${base}/settings`);
  check(ws.plan === "PRO" || (await agent.locator('option[value="SLACK"]').evaluate((o) => (o as HTMLOptionElement).disabled)), "Slack option disabled on Free");
  await agent.getByLabel("Channel").selectOption("WEBHOOK");
  await agent.getByLabel("Webhook URL").fill("http://127.0.0.1:4020/hook");
  await agent.getByRole("button", { name: "Add channel" }).click();
  const secret = (await agent.locator("code", { hasText: /^whsec_/ }).first().textContent({ timeout: 10_000 }))?.trim() ?? "";
  check(/^whsec_/.test(secret), "webhook secret shown once");
  await agent.getByRole("button", { name: "Send test" }).click();
  check(await until(() => hooks.some((h) => h.type === "ping")), "test ping delivered");
  const ping = hooks.find((h) => h.type === "ping");
  check(!!ping && verifyWebhook(secret, ping.body, ping.signature), "test ping signature verifies");

  // Inbox open in one tab, the visitor in another.
  await agent.goto(`${base}/inbox`);
  const thread = agent.getByRole("region", { name: "Conversation", exact: true });
  await agent.getByRole("button", { name: "Needs human", exact: true }).waitFor();
  const visitor = await context.newPage();
  await visitor.goto(`${base}/dev/chat`);
  await visitor.getByLabel("Visitor message").fill("Hello there, do you ship?");
  await visitor.getByRole("button", { name: "Send", exact: true }).click();
  await visitor.getByTestId("thread").getByText("We ship within the US only").waitFor();
  const convo = await db.conversation.findFirstOrThrow({ where: { workspaceId: ws.id }, orderBy: { createdAt: "desc" } });

  const row = agent.getByRole("button", { name: new RegExp(`Visitor ${convo.visitorId.slice(-4)}`) });
  await agent.getByRole("button", { name: "AI handling", exact: true }).click();
  check(await until(() => row.isVisible()), "AI chat listed under AI handling");

  await agent.getByRole("button", { name: "Needs human", exact: true }).click();
  await visitor.getByRole("button", { name: "Talk to a human" }).click();
  check(await until(() => row.isVisible()), "escalated chat appears live in Needs human");
  check(await until(async () => (await row.textContent())?.includes("Needs human") ?? false), "row shows Needs human");

  await row.click();
  await agent.getByRole("complementary", { name: "Visitor details" }).getByText("Chrome on Linux").waitFor();
  check(true, "visitor details pane shows browser");
  check(await agent.getByRole("link", { name: /\/dev\/chat/ }).isVisible(), "visitor page URL shown");

  // Visitor typing reaches the inbox.
  const v = await db.conversation.findUniqueOrThrow({ where: { id: convo.id }, select: { visitorId: true, widget: { select: { publicKey: true } } } });
  await fetch(`${base}/api/public/widget/${v.widget!.publicKey}/conversations/${convo.id}/typing`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ visitorId: v.visitorId }),
  });
  check(await until(() => agent.getByText("Visitor is typing…").isVisible(), 5000), "visitor typing indicator");

  // Agent replies live.
  await agent.getByLabel("Reply").fill("Hi, Sam here from the team!");
  await agent.getByRole("button", { name: "Send", exact: true }).click();
  check(await until(() => visitor.getByTestId("thread").getByText("Hi, Sam here from the team!").isVisible()), "agent reply reaches visitor live");
  check(await until(async () => (await visitor.getByTestId("status").textContent()) === "HUMAN_HANDLING"), "visitor sees HUMAN_HANDLING");
  check(await until(async () => (await agent.getByLabel("Assignee").inputValue()) !== ""), "replying assigns the agent");

  // Mine filter.
  await agent.getByRole("button", { name: "Mine", exact: true }).click();
  check(await until(() => row.isVisible()), "Mine shows the assigned chat");
  await agent.getByRole("button", { name: "Mine", exact: true }).click();

  // Visitor message while the agent watches: live in thread.
  await visitor.getByLabel("Visitor message").fill("Great, thanks Sam");
  await visitor.getByRole("button", { name: "Send", exact: true }).click();
  check(await until(() => thread.getByText("Great, thanks Sam").isVisible()), "visitor message appears live in the thread");

  // Hand back → AI answers again, streamed into the inbox thread.
  await agent.getByRole("button", { name: "Hand back to AI" }).click();
  check(await until(async () => (await visitor.getByTestId("status").textContent()) === "AI_HANDLING"), "hand back → AI_HANDLING");
  await visitor.getByLabel("Visitor message").fill("When do you ship?");
  await visitor.getByRole("button", { name: "Send", exact: true }).click();
  check(await until(async () => (await thread.getByText("Orders leave within 2 days").count()) > 0), "AI answer appears live in the inbox");

  await agent.getByRole("button", { name: "Resolve", exact: true }).click();
  check(await until(async () => (await visitor.getByTestId("status").textContent()) === "RESOLVED"), "resolve reaches visitor");
  await agent.getByRole("button", { name: "Reopen" }).click();
  check(await until(async () => (await visitor.getByTestId("status").textContent()) !== "RESOLVED"), "reopen works");

  // Escalation webhook, signed.
  check(await until(() => hooks.some((h) => h.type === "conversation.needs_human"), 15_000), "escalation webhook delivered");
  const esc = hooks.find((h) => h.type === "conversation.needs_human");
  check(!!esc && verifyWebhook(secret, esc.body, esc.signature), "escalation webhook signature verifies");
  check(!!esc && JSON.parse(esc.body).data.conversation.reason === "visitor_request", "webhook carries reason");

  // Offline alert: nobody online, visitor writes while waiting for a human.
  await agent.close();
  await db.membership.updateMany({ where: { workspaceId: ws.id }, data: { lastSeenAt: null } });
  await db.conversation.update({ where: { id: convo.id }, data: { status: "NEEDS_HUMAN", offlineAlertedAt: null } });
  await visitor.getByLabel("Visitor message").fill("Anyone there?");
  await visitor.getByRole("button", { name: "Send", exact: true }).click();
  check(await until(() => hooks.some((h) => h.type === "conversation.offline_message"), 15_000), "offline webhook delivered");

  await browser.close();
}

main()
  .catch((err) => {
    console.error(err);
    failures++;
  })
  .finally(async () => {
    receiver.close();
    await db.$disconnect();
    console.info(failures ? `${failures} check(s) failed` : "all checks passed");
    process.exit(failures ? 1 : 0);
  });
