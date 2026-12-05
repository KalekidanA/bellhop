// Phase 13 check: plan helper (no JS), ?plan= through signup, welcome profile, plan-aware checklist, AI key flow, Billing allowance.
// Usage: npm run dev (seeded DB), then npx tsx scripts/phase13-e2e.ts. Signup is rate-limited (5 per IP), so restart dev between runs.
// With the fake AI (node scripts/fake-ai.mjs 4010; dev and this script both get OSTEL_FAKE_AI_URL) it also checks the automatic test answer.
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

const seen = (l: { waitFor: (o: { timeout: number }) => Promise<void> }) => l.waitFor({ timeout: 15_000 }).then(() => true, () => false);

async function main() {
  const browser = await chromium.launch();
  try {
    // Plan helper works without JavaScript.
    const noJs = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
    await noJs.goto(`${base}/#pricing`);
    check((await noJs.locator("[data-plan-card]").count()) === 4, "landing: four plan cards (Free included)");
    check(await seen(noJs.getByText("Trying Ostel on one website, no card needed.")), "Free card: Best for line");
    await noJs.getByTestId("plan-helper").locator("label", { hasText: "yes" }).nth(0).click();
    await noJs.getByRole("button", { name: "Show my plan" }).click();
    await noJs.waitForURL(/clients=yes/);
    check((await noJs.getByTestId("plan-helper-result").innerText()).includes("We suggest Agency"), "no-JS helper: clients → Agency");
    check((await noJs.locator('[data-plan-card="AGENCY"][data-fit="true"]').count()) === 1, "no-JS helper highlights the Agency card");
    await noJs.goto(`${base}/?clients=no&ai=yes&brand=no#plan-helper`);
    check((await noJs.getByTestId("plan-helper-result").innerText()).includes("We suggest Business"), "helper: AI included → Business");
    await noJs.getByText("What do these mean?").click();
    check(await seen(noJs.getByText("White-label", { exact: true })), "'What do these mean?' opens the glossary");

    // Signup carries the plan.
    const page = await (await browser.newContext()).newPage();
    await page.goto(`${base}/#pricing`);
    await page.locator('[data-plan-card="BUSINESS"] [data-cta=signup]').click();
    await page.waitForURL("**/signup?plan=BUSINESS");
    check(await seen(page.getByText("You'll start free and can upgrade to Business in one click after setup.")), "signup shows the picked plan");
    const email = `p13-${Date.now()}@ostel.dev`;
    await page.getByLabel("Your name").fill("Phase Thirteen");
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Password").fill("phase-13-pass");
    await page.getByLabel("Company or workspace name").fill("Corner Café");
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForURL("**/welcome?plan=BUSINESS");
    check(true, "signup → /welcome?plan=BUSINESS");

    // Welcome profile.
    await page.getByLabel("Your website address").fill("cornercafe.example");
    await page.getByLabel("What does your business do?").selectOption("restaurant");
    await page.locator("label", { hasText: "Just me" }).click();
    await page.locator("label", { hasText: "Fewer than 1,000" }).click();
    await page.locator("fieldset", { hasText: "AI service" }).locator("label", { hasText: /^No$/ }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL("**/start");
    const ws = await db.workspace.findFirstOrThrow({ where: { memberships: { some: { user: { email } } } }, include: { widgets: true } });
    const profile = ws.profile as Record<string, string>;
    check(profile.website === "https://cornercafe.example/" && profile.category === "restaurant" && profile.usesAi === "no" && profile.pickedPlan === "BUSINESS", "profile saved");
    check(ws.widgets[0]!.greeting.includes("menu"), "starter greeting by category");
    check(ws.widgets[0]!.updatedAt.getTime() - ws.widgets[0]!.createdAt.getTime() < 1000, "greeting change doesn't tick 'Make the chat look like you'");
    check((await page.getByTestId("plan-suggestion").innerText()).includes("You picked Business"), "start: gentle upgrade card for the picked plan");
    check((await page.locator("[data-step]").count()) === 5, "Free checklist: five steps");
    await page.locator('[data-step="install"]').getByText("Learn more").click();
    check(await seen(page.locator('[data-step="install"]').getByTestId("install-guides").locator("summary", { hasText: "WordPress" })), "install step: site builder help");

    // Knowledge prefilled.
    await page.goto(`${base}/knowledge`);
    check((await page.getByLabel("Website address").inputValue()) === "https://cornercafe.example/", "knowledge: website prefilled");

    // AI key flow.
    await page.goto(`${base}/ai-key`);
    check(await seen(page.getByTestId("have-key-question")), "AI key: 'Do you already have one?'");
    check(await seen(page.getByTestId("skip-to-business")), "AI key: skip → Business link");
    await page.getByRole("link", { name: /Yes, I have one/ }).click();
    await page.getByText("Where do I find my key?").click();
    check(await seen(page.getByTestId("key-help").getByText(/console\.anthropic\.com/).first()), "AI key: per-provider key help");
    await page.goto(`${base}/ai-key?have=no`);
    check(await seen(page.getByRole("button", { name: "Get my key in 1 click" })), "AI key: 1-click OpenRouter path");
    check(await page.locator('input[name=cap][value="5"]').isChecked(), "AI key: $5 cap suggested");

    if (process.env.OSTEL_FAKE_AI_URL) {
      const sealed = encryptSecret("sk-fake-phase13-0000", `aicred:${ws.id}`);
      await db.aiCredential.create({ data: { workspaceId: ws.id, provider: "OPENAI", source: "MANUAL", ...sealed, last4: "0000", chatModel: "gpt-4o-mini", embedModel: null } });
      await page.goto(`${base}/ai-key?connected=openai`);
      check(await seen(page.getByTestId("auto-test").getByText("It works!")), "after connecting: test question answered automatically");
      await db.aiCredential.deleteMany({ where: { workspaceId: ws.id } });
    }

    // Business: checklist + allowance on Billing.
    await db.workspace.update({ where: { id: ws.id }, data: { plan: "BUSINESS", planRenewsAt: new Date(Date.now() + 10 * 86400000) } });
    await page.goto(`${base}/start`);
    const steps = await page.locator("[data-step]").evaluateAll((els) => els.map((e) => e.getAttribute("data-step")));
    check(JSON.stringify(steps) === JSON.stringify(["ai_included", "knowledge", "widget", "install", "support_email", "sending_domain", "team"]), "Business checklist steps");
    check((await page.locator("[data-step=ai_included]").innerText()).includes("AI is included"), "Business: AI is included ✓");
    await page.goto(`${base}/billing`);
    const usage = page.getByTestId("usage");
    if (await usage.count()) {
      check(await usage.getByText("AI credits", { exact: true }).isVisible(), "billing: one AI credits bar");
      check((await usage.innerText()).includes("0 of 2,000 AI credits used"), "billing: 0 of 2,000 AI credits used");
      check((await page.getByTestId("chats-left").innerText()).includes("2,000 chats left"), "billing: ≈ 2,000 chats left");
    } else check(false, "billing: usage section");
    await page.goto(`${base}/ai-key`);
    check(await seen(page.getByTestId("ai-included")), "AI key page: AI is included on Business");
    await db.workspace.update({ where: { id: ws.id }, data: { plan: "FREE", planRenewsAt: null } });
  } finally {
    await browser.close();
    await db.$disconnect();
  }
  console.info(failures ? `\n${failures} check(s) failed` : "\nAll Phase 13 checks passed");
  process.exit(failures ? 1 : 0);
}

void main();
