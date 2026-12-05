// Phase 8 check: landing page (?ref= kept through signup, live demo widget, SEO files), onboarding checklist, 404.
// Usage: npm run dev (seeded DB), then npx tsx scripts/phase8-e2e.ts
import "dotenv/config";
import { chromium } from "playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
let failures = 0;
const check = (ok: boolean, label: string) => {
  console.info(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures++;
};
const until = async (fn: () => Promise<boolean>, ms = 15000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 250))) {
    if (await fn().catch(() => false)) return true;
  }
  return false;
};

async function main() {
  const seed = await db.workspace.findFirstOrThrow({
    where: { memberships: { some: { user: { email: "demo@ostel.dev" } } } },
    include: { widgets: { orderBy: { createdAt: "asc" }, take: 1 } },
  });
  // Other E2E scripts lock the seed widget to their host pages; the demo must run on the app's own origin.
  const widget = seed.widgets[0]!;
  const origins = widget.allowedOrigins;
  if (origins.length && !origins.includes(base)) await db.widget.update({ where: { id: widget.id }, data: { allowedOrigins: [...origins, base] } });

  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
    const ref = seed.referralCode;
    const res = await page.goto(`${base}/?ref=${ref}`);
    check(res?.status() === 200, "landing page renders");
    check(await page.getByRole("heading", { level: 1, name: "Your website's front desk." }).isVisible(), "hero headline");
    for (const text of ["Pay for a front desk, not a meter", "Open in an afternoon", "Four plans. All have unlimited seats.", "Is my API key safe?"])
      check(await page.getByText(text).first().isVisible(), `section: ${text}`);
    const ctas = await page.locator("[data-cta=signup]").evaluateAll((els) => els.map((e) => e.getAttribute("href")));
    check(ctas.length >= 3 && ctas.every((h) => h === `/signup?ref=${ref}` || /^\/signup\?plan=[A-Z]+&ref=/.test(h ?? "") && h!.endsWith(`ref=${ref}`)), `all ${ctas.length} signup CTAs keep ?ref=`);
    check((await page.context().cookies()).some((c) => c.name === "bh_ref" && c.value === ref), "bh_ref cookie stored");
    check((await page.locator('meta[property="og:image"]').getAttribute("content"))?.includes("/opengraph-image") === true, "og:image tag");

    // Live demo widget, real widget.js against the seed workspace.
    const launcher = page.getByRole("button", { name: "Open chat" });
    check(await until(() => launcher.isVisible()), "demo widget launcher loads");
    await launcher.click();
    check(await until(() => page.getByRole("dialog", { name: widget.botName }).getByText(widget.greeting).isVisible()), "demo widget opens with greeting");

    // Signup through the CTA keeps the referral.
    await page.locator("[data-cta=signup]").first().click();
    await page.waitForURL(`**/signup?ref=${ref}`);
    check(true, "CTA lands on /signup?ref=");
    const email = `landing-${Date.now()}@ostel.dev`;
    await page.getByLabel("Your name").fill("Landing Tester");
    await page.getByLabel("Work email").fill(email);
    await page.getByLabel("Password").fill("landing-pass-123");
    await page.getByLabel("Company or workspace name").fill("Landing Co");
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForURL("**/welcome");
    await page.getByRole("button", { name: "Skip for now" }).click();
    await page.waitForURL("**/start");
    check(true, "signup → welcome (skipped) → onboarding checklist");
    const ws = await db.workspace.findFirst({ where: { memberships: { some: { user: { email } } } } });
    check(ws?.referredByCode === ref, "new workspace stores referredByCode");
    check(await page.getByText("0/5").isVisible(), "checklist starts at 0/5");
    check(await page.locator("[data-step]").count() === 5, "five checklist steps");

    // Progress comes from real data.
    await db.widget.updateMany({ where: { workspaceId: ws!.id }, data: { greeting: "Hello from Landing Co" } });
    await db.invite.create({ data: { workspaceId: ws!.id, email: "teammate@landing.dev", role: "AGENT", tokenHash: `t-${Date.now()}`, expiresAt: new Date(Date.now() + 86400000) } });
    await page.reload();
    check(await page.locator('[data-step=team][data-done=true]').count() === 1, "team step done after an invite");
    check(await page.locator('[data-step=ai][data-done=false]').count() === 1, "AI step still open");

    // 404 + SEO files.
    const missing = await page.goto(`${base}/definitely-not-here`);
    check(missing?.status() === 404 && (await page.getByText("Nobody at this desk.").isVisible()), "404 page");
    for (const [path, type] of [["/robots.txt", "text/plain"], ["/sitemap.xml", "application/xml"], ["/opengraph-image", "image/png"]] as const) {
      const r = await fetch(`${base}${path}`);
      check(r.status === 200 && (r.headers.get("content-type") ?? "").startsWith(type), `${path} served as ${type}`);
    }
  } finally {
    await browser.close();
    await db.widget.update({ where: { id: widget.id }, data: { allowedOrigins: origins } });
    await db.$disconnect();
  }
  console.info(failures ? `\n${failures} check(s) failed` : "\nAll Phase 8 checks passed");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
