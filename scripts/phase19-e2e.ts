// Phase 19 check: two-step login setup (QR + secret + backup codes), login code screen, remember device,
// backup codes single use, step-up before AI key, owner enforcement (grace banner → required after 7 days).
// Usage: dev server (seeded DB), then npx tsx scripts/phase19-e2e.ts
import "dotenv/config";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { totpCode } from "../src/lib/totp";
import { hashPassword, referralCode } from "../src/lib/tokens";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const base = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
const DEMO = "demo@ostel.dev";
let failures = 0;
const check = (ok: boolean, label: string) => {
  console.info(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures++;
};
const clearTwoStep = async (email: string) => {
  const u = await db.user.findUnique({ where: { email } });
  if (!u) return;
  await db.backupCode.deleteMany({ where: { userId: u.id } });
  await db.user.update({ where: { id: u.id }, data: { totpSecret: null, totpPendingSecret: null, totpEnabledAt: null, totpLastStep: null, twoFactorDueAt: null } });
};

const visible = (l: Locator, ms = 15000) => l.first().waitFor({ state: "visible", timeout: ms }).then(() => true, () => false);

async function fresh(browser: Browser) {
  return (await browser.newContext({ viewport: { width: 1200, height: 900 } })).newPage();
}

async function passwordStep(page: Page, email: string, password: string) {
  await page.goto(`${base}/login`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

async function main() {
  await clearTwoStep(DEMO);
  const demo = await db.user.findUniqueOrThrow({ where: { email: DEMO } });
  const browser = await chromium.launch();
  let ownerWs = "";
  let ownerUser = "";
  try {
    // Setup.
    const page = await fresh(browser);
    await passwordStep(page, DEMO, "ostel-demo");
    await page.waitForURL(/\/inbox/);
    check(true, "no two-step yet: password goes straight in");
    await page.goto(`${base}/settings`);
    await page.getByRole("link", { name: "Set up two-step login" }).click();
    await page.waitForURL(/\/security/);
    await page.getByRole("button", { name: "Set up two-step login" }).click();
    const secretEl = page.getByTestId("totp-secret");
    await secretEl.waitFor();
    const secret = (await secretEl.innerText()).replace(/\s/g, "");
    check(/^[A-Z2-7]{32}$/.test(secret), "secret shown as text for manual entry");
    check((await page.locator('[role="img"] svg').count()) === 1, "QR code rendered");
    await page.getByLabel("Code from your app").fill("000000");
    await page.getByRole("button", { name: "Turn on two-step login" }).click();
    check(await visible(page.getByText("That code didn't match")), "wrong setup code refused");
    const setupAt = Date.now();
    await page.getByLabel("Code from your app").fill(totpCode(secret, setupAt));
    await page.getByRole("button", { name: "Turn on two-step login" }).click();
    await page.getByTestId("backup-codes").waitFor();
    const codes = await page.getByTestId("backup-codes").locator("li").allInnerTexts();
    check(codes.length === 10 && codes.every((c) => /^[a-z2-9]{5}-[a-z2-9]{5}$/.test(c)), "10 backup codes shown once");
    check((await db.backupCode.count({ where: { userId: demo.id, usedAt: null } })) === 10, "backup codes stored (hashed)");

    // Login: code screen, wrong code, backup code + remember device.
    const p2 = await fresh(browser);
    await passwordStep(p2, DEMO, "ostel-demo");
    await p2.waitForURL(/\/login\/verify/);
    check(true, "password → code screen");
    const blocked = await p2.goto(`${base}/inbox`);
    check(/\/login/.test(p2.url()) && !/\/inbox/.test(p2.url()) && !!blocked, "half-signed-in session can't open the inbox");
    await p2.goto(`${base}/login/verify?next=%2Finbox`);
    await p2.getByLabel("Code").fill("123456");
    await p2.getByRole("button", { name: "Continue" }).click();
    check(await visible(p2.getByText("That code didn't work")), "wrong code refused");
    await p2.getByLabel("Code").fill(codes[0]!);
    await p2.getByRole("button", { name: "Continue" }).click();
    await p2.waitForURL(/\/security\?backup=used/);
    check(await visible(p2.getByText("9 left")), "backup code accepted, 9 left");

    // Step-up before the AI key page.
    const sessions = await db.session.findMany({ where: { userId: demo.id, twoFactorPending: false } });
    await db.session.updateMany({ where: { id: { in: sessions.map((s) => s.id) } }, data: { stepUpAt: new Date(Date.now() - 20 * 60_000) } });
    await p2.goto(`${base}/ai-key`);
    check(await visible(p2.getByTestId("step-up")), "AI key page asks to confirm it's you");
    await p2.goto(`${base}/developers`);
    check(await visible(p2.getByTestId("step-up")), "Developers page asks too");
    await p2.goto(`${base}/ai-key`);
    const stepCode = totpCode(secret, Math.max(Date.now(), setupAt + 30_000));
    await p2.getByLabel("Code").fill(stepCode);
    await p2.getByRole("button", { name: "Continue" }).click();
    check(await p2.getByTestId("step-up").waitFor({ state: "detached", timeout: 15000 }).then(() => true, () => false), "after the code: AI key page opens");
    await p2.goto(`${base}/billing`);
    check(await p2.getByTestId("step-up").count().then((n) => n === 0), "step-up stays fresh (Billing opens)");

    // Remembered device: log out and back in, no code.
    await p2.goto(`${base}/settings`);
    await p2.getByRole("button", { name: "Log out" }).first().click();
    await p2.waitForURL(/\/login/);
    await passwordStep(p2, DEMO, "ostel-demo");
    await p2.waitForURL(/\/inbox/);
    check(true, "remembered device skips the code");

    // A used backup code can't be used again; another one works.
    const p3 = await fresh(browser);
    await passwordStep(p3, DEMO, "ostel-demo");
    await p3.waitForURL(/\/login\/verify/);
    await p3.getByLabel("Code").fill(codes[0]!);
    await p3.getByRole("button", { name: "Continue" }).click();
    check(await visible(p3.getByText("That code didn't work")), "used backup code refused");
    await p3.getByLabel("Code").fill(codes[1]!);
    await p3.getByLabel("Remember this device for 30 days").uncheck();
    await p3.getByRole("button", { name: "Continue" }).click();
    await p3.waitForURL(/\/security\?backup=used/);
    check(await visible(p3.getByText("8 left")), "second backup code works, 8 left");
    check(!(await p3.context().cookies()).some((c) => c.name.startsWith("ostel_device_")), "device not remembered when unticked");

    // Owner of a paid workspace: grace banner, then required.
    const email = `owner-2fa-${Date.now()}@ostel.dev`;
    const owner = await db.user.create({ data: { email, name: "Paid Owner", passwordHash: await hashPassword("owner-pass-123") } });
    ownerUser = owner.id;
    ownerWs = (await db.workspace.create({ data: { name: "Paid Co", plan: "PRO", referralCode: referralCode(10), memberships: { create: { userId: owner.id, role: "OWNER" } } } })).id;
    const p4 = await fresh(browser);
    await passwordStep(p4, email, "owner-pass-123");
    await p4.waitForURL(/\/inbox/);
    check(await visible(p4.getByTestId("two-step-banner")), "paid owner sees the 7-day banner");
    const due = (await db.user.findUniqueOrThrow({ where: { id: owner.id } })).twoFactorDueAt;
    check(!!due && Math.abs(due.getTime() - Date.now() - 7 * 86_400_000) < 120_000, "grace period ends in 7 days");
    await db.user.update({ where: { id: owner.id }, data: { twoFactorDueAt: new Date(Date.now() - 1000) } });
    await p4.goto(`${base}/inbox`);
    await p4.waitForURL(/\/security\?required=1/);
    check(await visible(p4.getByTestId("two-step-required")), "after the grace period the owner must set it up first");
    await p4.getByRole("button", { name: "Set up two-step login" }).click();
    const ownerSecret = (await p4.getByTestId("totp-secret").innerText()).replace(/\s/g, "");
    await p4.getByLabel("Code from your app").fill(totpCode(ownerSecret, Date.now()));
    await p4.getByRole("button", { name: "Turn on two-step login" }).click();
    await p4.getByTestId("backup-codes").waitFor();
    await p4.getByRole("link", { name: "I saved them, continue" }).click();
    await p4.waitForURL(/\/inbox/);
    check(true, "after setup the owner gets back in");
    await p4.goto(`${base}/security`);
    check((await p4.getByRole("button", { name: "Turn off two-step login" }).count()) === 0, "paid owner can't turn it off");
  } finally {
    await browser.close();
    await clearTwoStep(DEMO);
    if (ownerWs) await db.workspace.delete({ where: { id: ownerWs } }).catch(() => {});
    if (ownerUser) await db.user.delete({ where: { id: ownerUser } }).catch(() => {});
    await db.$disconnect();
  }
  console.info(failures ? `\n${failures} check(s) failed` : "\nAll phase 19 checks passed");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
