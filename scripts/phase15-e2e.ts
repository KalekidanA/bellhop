// Phase 15 check: landing "Try it on your website" demo → signup keeps the site, industry starter + quick questions,
// "Questions the AI couldn't answer" (grouping, nav badge, Add the answer), weekly summary email + opt-out.
// Usage: node scripts/fake-ai.mjs 4010, then OSTEL_FAKE_AI_URL=http://127.0.0.1:4010/v1 ALLOW_PRIVATE_CRAWL=1 npm run dev
// (seeded DB, PLATFORM_OPENROUTER_KEY set to any value), then npx tsx scripts/phase15-e2e.ts. Serves a test site on :4050.
import "dotenv/config";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { encryptSecret } from "../src/lib/crypto";
import { weeklyEmail, lastFullWeek } from "../src/lib/weekly-email";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
let failures = 0;
const check = (ok: boolean, label: string) => {
  console.info(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures++;
};
const seen = (l: { waitFor: (o: { timeout: number }) => Promise<void> }, timeout = 20_000) => l.waitFor({ timeout }).then(() => true, () => false);

const page = (title: string, body: string, links = "") =>
  `<html><head><title>${title}</title></head><body><main><h1>${title}</h1><p>${body} ${"Friendly neighbourhood gym since 2009. ".repeat(8)}</p>${links}</main></body></html>`;
const SITE: Record<string, string> = {
  "/": page("Iron & Oak Gym", "Strength classes every day.", '<a href="/hours">Hours</a> <a href="/shipping">Shop</a>'),
  "/hours": page("Opening hours", "We are open 6am to 10pm every day."),
  "/shipping": page("Shop", "We ship our protein bars within the US only. Orders leave within 2 days."),
};
const site = createServer((req, res) => {
  const body = SITE[req.url ?? "/"];
  res.writeHead(body ? 200 : 404, { "content-type": body ? "text/html" : "text/plain" });
  res.end(body ?? "not found");
});

async function main() {
  await new Promise<void>((r) => site.listen(4050, "127.0.0.1", r));
  const siteUrl = "http://127.0.0.1:4050/";
  await db.demoSession.deleteMany({ where: { url: siteUrl } });
  const ref = (await db.workspace.findFirstOrThrow({ where: { memberships: { some: { user: { email: "demo@ostel.dev" } } } } })).referralCode;
  const browser = await chromium.launch();
  try {
    const p = await (await browser.newContext()).newPage();
    // 1. Landing demo.
    await p.goto(`${base}/?ref=${ref}`);
    check(await seen(p.getByRole("heading", { name: "Try it on your website" })), "landing: 'Try it on your website' section");
    await p.getByTestId("try-demo").getByLabel("Your website address").fill(siteUrl);
    await p.getByRole("button", { name: "Try it" }).click();
    check(await seen(p.getByText(/We read \d pages? of/)), "demo reads the site");
    await p.getByLabel("Your question").fill("Do you ship abroad?");
    await p.getByRole("button", { name: "Ask", exact: true }).click();
    check(await seen(p.getByText("We ship within the US only")), "demo answers from the pages");
    check((await p.getByTestId("try-demo").locator("sup a").first().getAttribute("href"))?.startsWith("http://127.0.0.1:4050") ?? false, "demo answer cites a page");
    check((await p.getByTestId("questions-left").innerText()).includes("4 of 5"), "4 of 5 questions left");
    const ledger = await db.usageLedger.count({ where: { agencyId: "demo", kind: "DEMO_AI" } });
    check(ledger > 0, "demo spend metered in the UsageLedger");

    // 2. Sign up and keep this setup → /welcome with the site.
    await p.getByRole("link", { name: "Sign up and keep this setup" }).click();
    await p.waitForURL(new RegExp(`/signup\\?ref=${ref}&site=`));
    check(await seen(p.locator("[data-demo-site]")), "signup says the demo setup is kept");
    const email = `p15-${Date.now()}@example.com`;
    await p.getByLabel("Your name").fill("Phase Fifteen");
    await p.getByLabel("Work email").fill(email);
    await p.getByLabel("Password").fill("phase-15-pass");
    await p.getByLabel("Company or workspace name").fill("Iron & Oak");
    await p.getByRole("button", { name: "Create account" }).click();
    await p.waitForURL(/\/welcome\?site=/);
    check((await p.getByLabel("Your website address").inputValue()) === siteUrl, "welcome: website prefilled from the demo");
    await p.getByLabel("What does your business do?").selectOption("fitness");
    await p.getByRole("button", { name: "Continue" }).click();
    await p.waitForURL("**/start");
    const user = await db.user.findUniqueOrThrow({ where: { email }, include: { memberships: true } });
    const wsId = user.memberships[0]!.workspaceId;
    check((await db.workspace.findUniqueOrThrow({ where: { id: wsId } })).referredByCode === ref, "?ref= kept through the demo");
    check(!!(await db.knowledgeSource.findFirst({ where: { workspaceId: wsId, type: "WEBSITE", url: siteUrl } })), "kept setup: the demo site is being read");

    // 3. Industry starter → widget quick questions.
    const widget = await db.widget.findFirstOrThrow({ where: { workspaceId: wsId } });
    check(widget.starter === "fitness" && widget.quickQuestions.length >= 3, "welcome category applies the fitness starter");
    const cfg = await (await fetch(`${base}/api/public/widget/${widget.publicKey}/config`)).json();
    check(Array.isArray(cfg.quickQuestions) && cfg.quickQuestions[0] === "How much is a membership?", "widget config sends quick questions");
    await p.goto(`${base}/widget`);
    const preview = p.locator(`#ostel-preview-${widget.id} [data-ostel]`);
    check(await seen(preview.locator("button", { hasText: "How much is a membership?" })), "widget shows quick-question buttons");
    await p.getByLabel("Template").selectOption("restaurant");
    await p.getByRole("button", { name: "Use this template" }).click();
    check(await seen(p.getByText('Template "Restaurant or café" applied')), "Widget page: template applied");
    check((await db.widget.findUniqueOrThrow({ where: { id: widget.id } })).greeting.includes("menu"), "template replaced the greeting");

    // 4. Unanswered questions.
    const sealed = encryptSecret("sk-fake-phase15-0000", `aicred:${wsId}`);
    await db.aiCredential.create({ data: { workspaceId: wsId, provider: "OPENAI", source: "MANUAL", ...sealed, last4: "0000", chatModel: "gpt-4o-mini", embedModel: null } });
    for (const [v, q] of [["visitor-p15-a", "Is there a gym on Mars?"], ["visitor-p15-b", "is there a gym on mars"], ["visitor-p15-c", "Do you have a pool on Mars?"]]) {
      await fetch(`${base}/api/public/widget/${widget.publicKey}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visitorId: v, content: q }),
      });
    }
    for (let i = 0; i < 40 && (await db.conversation.count({ where: { workspaceId: wsId, unansweredQuestion: { not: null } } })) < 3; i++) await new Promise((r) => setTimeout(r, 500));
    await p.goto(`${base}/unanswered`);
    check(await seen(p.getByText("Asked 2 times")), "unanswered: similar questions grouped with a count");
    const badge = await p.locator('nav a[href="/unanswered"] span[aria-label]').first().innerText();
    check(badge.trim() === "2", "nav badge shows 2 open questions");
    await p.getByRole("button", { name: "Add the answer" }).first().click();
    await p.getByLabel("Your answer").fill("Not yet! We're only on Earth, at 12 Oak Street.");
    await p.getByRole("button", { name: "Save answer" }).click();
    await p.waitForURL("**/unanswered?added=1");
    check(await seen(p.getByText("Saved. The AI is learning it now")), "answer saved");
    check(!!(await db.knowledgeSource.findFirst({ where: { workspaceId: wsId, type: "TEXT", title: { contains: "mars", mode: "insensitive" } } })), "answer saved as a TEXT knowledge source titled with the question");
    check((await p.locator("[data-count]").count()) === 1, "answered group removed, one left");

    // 5. Weekly summary: content from real data, then opt-out in Settings.
    const week = lastFullWeek(new Date());
    await db.conversation.updateMany({ where: { workspaceId: wsId }, data: { createdAt: new Date(week.from.getTime() + 864e5) } });
    const { reportStats } = await import("../src/lib/agency/reports");
    const stats = await reportStats(wsId, week.from, week.to);
    const mail = weeklyEmail({ workspaceName: "Iron & Oak", week, stats: { conversations: stats.conversations, aiAnswered: stats.aiAnswered, toTeam: stats.escalated }, top: stats.top, unanswered: null, appUrl: base, brand: null });
    check(stats.conversations === 3 && mail.text.includes("sent 3 to your team"), "weekly summary counts last week's chats");
    await p.goto(`${base}/settings#weekly`);
    await p.locator("#weekly").getByRole("button", { name: "Turn off" }).click();
    check(await seen(p.locator("#weekly").getByText("Off: you don't get it.")), "weekly summary can be turned off");
    check((await db.membership.findFirstOrThrow({ where: { userId: user.id } })).weeklySummary === false, "opt-out saved");
  } finally {
    await browser.close();
    site.close();
    await db.$disconnect();
  }
  console.info(failures ? `\n${failures} check(s) failed` : "\nAll phase 15 checks passed");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
