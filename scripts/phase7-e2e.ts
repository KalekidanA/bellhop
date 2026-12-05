// Phase 7 check: checkout, portal, signed Stripe webhooks and plan gating against a dev server.
// Stripe itself is faked on :4040. Usage:
//   BELLHOP_FAKE_STRIPE_URL=http://127.0.0.1:4040 npm run dev   (with STRIPE_* set in .env)
//   npx tsx scripts/phase7-e2e.ts
import "dotenv/config";
import { createServer } from "node:http";
import { chromium, type Page } from "playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { signWebhook } from "../src/lib/webhook-signing";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const base = process.env.APP_URL ?? "http://localhost:3000";
const secret = process.env.STRIPE_WEBHOOK_SECRET!;
let failures = 0;
const check = (ok: boolean, label: string) => {
  console.info(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures++;
};

const calls: { path: string; auth: string; form: URLSearchParams }[] = [];
const fakeStripe = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    calls.push({ path: req.url ?? "", auth: req.headers.authorization ?? "", form: new URLSearchParams(body) });
    const url = req.url === "/checkout/sessions" ? `${base}/billing?checkout=success` : `${base}/billing?portal=1`;
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "cs_fake", url }));
  });
}).listen(4040);

let created = Math.floor(Date.now() / 1000);
async function send(type: string, object: Record<string, unknown>, opts: { id?: string; created?: number; sig?: string } = {}) {
  const body = JSON.stringify({ id: opts.id ?? `evt_${Math.random().toString(36).slice(2)}`, object: "event", type, created: opts.created ?? ++created, data: { object } });
  const res = await fetch(`${base}/api/stripe/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "stripe-signature": opts.sig ?? signWebhook(secret, body) },
    body,
  });
  return { status: res.status, json: (await res.json()) as { result?: string } };
}
const sub = (id: string, status: string, wsId: string, extra: Record<string, unknown> = {}) => ({
  id, object: "subscription", status, customer: "cus_e2e", metadata: { workspaceId: wsId },
  items: { data: [{ current_period_end: created + 30 * 86400 }] }, cancel_at_period_end: false, ...extra,
});
const plan = async (id: string) => (await db.workspace.findUniqueOrThrow({ where: { id } })).plan;
const config = (key: string) => fetch(`${base}/api/public/widget/${key}/config`).then(async (r) => ({ status: r.status, json: await r.json() }));

async function login(page: Page) {
  await page.goto(`${base}/login`);
  await page.getByLabel("Email").fill("demo@bellhop.dev");
  await page.getByLabel("Password").fill("bellhop-demo");
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(/\/inbox/);
}

async function reset(wsId: string) {
  const [first, ...extra] = await db.widget.findMany({ where: { workspaceId: wsId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  await db.widget.deleteMany({ where: { id: { in: extra.map((w) => w.id) } } });
  await db.stripeEvent.deleteMany({ where: { OR: [{ workspaceId: wsId }, { id: { startsWith: "evt_" } }] } });
  await db.workspace.update({
    where: { id: wsId },
    data: { plan: "FREE", stripeCustomerId: null, stripeSubscriptionId: null, subscriptionStatus: null, planRenewsAt: null, cancelAtPeriodEnd: false, stripeEventAt: null },
  });
  return first;
}

async function main() {
  const ws = await db.workspace.findFirstOrThrow({ where: { memberships: { some: { user: { email: "demo@bellhop.dev" } } } } });
  const first = await reset(ws.id);
  if (!first) throw new Error("demo workspace has no widget");
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    await login(page);

    await page.goto(`${base}/widget`);
    await page.getByText("Free includes 1 widget.").waitFor({ timeout: 10_000 }).catch(() => {});
    check(await page.getByText("Free includes 1 widget.").isVisible(), "Free: add widget replaced by upgrade prompt");
    check(await page.getByRole("checkbox", { name: /Powered by Bellhop/ }).isDisabled(), "Free: badge toggle locked");
    check(await page.locator('a[href="/billing"]', { hasText: "Upgrade to Pro" }).first().isVisible(), "Free: upgrade link on /widget");

    const body = JSON.stringify({ id: "evt_x", type: "customer.subscription.deleted", created, data: { object: {} } });
    check((await fetch(`${base}/api/stripe/webhook`, { method: "POST", body })).status === 400, "webhook: missing signature → 400");
    check((await send("customer.subscription.deleted", sub("sub_e2e", "canceled", ws.id), { sig: signWebhook("whsec_wrong", body) })).status === 400, "webhook: bad signature → 400");

    await page.goto(`${base}/billing`);
    await page.getByRole("button", { name: "Upgrade to Pro, $19/mo" }).click();
    await page.waitForURL(/checkout=success/);
    check(await page.getByText("Pro turns on as soon as Stripe confirms").isVisible(), "checkout: back on billing with pending note");
    const co = calls.find((c) => c.path === "/checkout/sessions");
    check(
      !!co && co.auth === `Bearer ${process.env.STRIPE_SECRET_KEY}` && co.form.get("mode") === "subscription" &&
        co.form.get("line_items[0][price]") === process.env.STRIPE_PRICE_PRO && co.form.get("client_reference_id") === ws.id &&
        co.form.get("subscription_data[metadata][workspaceId]") === ws.id && co.form.get("customer_email") === "demo@bellhop.dev",
      "checkout: session created with price, workspace reference and email",
    );

    const done = { id: "cs_e2e", object: "checkout.session", mode: "subscription", client_reference_id: ws.id, customer: "cus_e2e", subscription: "sub_e2e", status: "complete", payment_status: "paid" };
    const first1 = await send("checkout.session.completed", done, { id: "evt_checkout_e2e" });
    check(first1.json.result === "processed" && (await plan(ws.id)) === "PRO", "checkout.session.completed → PRO");
    const again = await send("checkout.session.completed", done, { id: "evt_checkout_e2e" });
    check(again.status === 200 && again.json.result === "duplicate", "same event id again → duplicate (idempotent)");

    const upd = await send("customer.subscription.updated", sub("sub_e2e", "active", ws.id));
    const after = await db.workspace.findUniqueOrThrow({ where: { id: ws.id } });
    check(upd.json.result === "processed" && !!after.planRenewsAt && after.subscriptionStatus === "active", "subscription.updated stores renewal date");

    await page.goto(`${base}/billing`);
    check(/Renews on/.test(await page.getByTestId("plan-status").innerText()), "billing page shows Pro + renewal");
    await page.getByRole("button", { name: "Manage billing" }).click();
    await page.waitForURL(/portal=1/);
    check(calls.some((c) => c.path === "/billing_portal/sessions" && c.form.get("customer") === "cus_e2e"), "portal session opened for the customer");

    await page.goto(`${base}/widget`);
    check(await page.getByRole("checkbox", { name: /Powered by Bellhop/ }).isEnabled(), "Pro: badge toggle unlocked");
    await page.getByRole("button", { name: "Add widget" }).click();
    await page.getByText("Website 2").first().waitFor({ timeout: 10_000 }).catch(() => {});
    const widgets = await db.widget.findMany({ where: { workspaceId: ws.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    check(widgets.length === 2, "Pro: second widget added");
    const second = widgets[1]!;
    check((await config(second.publicKey)).status === 200, "Pro: second widget serves");

    const stale = await send("customer.subscription.updated", sub("sub_e2e", "canceled", ws.id), { created: created - 1000 });
    check(stale.json.result === "ignored" && (await plan(ws.id)) === "PRO", "older (out-of-order) event ignored");

    await send("customer.subscription.updated", sub("sub_e2e", "active", ws.id, { cancel_at_period_end: true }));
    await page.goto(`${base}/billing`);
    check(/Cancels on/.test(await page.getByTestId("plan-status").innerText()), "cancel at period end shown");

    const del = await send("customer.subscription.deleted", sub("sub_e2e", "canceled", ws.id));
    check(del.json.result === "processed" && (await plan(ws.id)) === "FREE", "subscription.deleted → FREE");
    check((await config(second.publicKey)).status === 403, "Free again: extra widget paused (403)");
    const c1 = await config(first.publicKey);
    check(c1.status === 200 && c1.json.showBadge === true, "Free again: oldest widget serves with badge forced");
    await page.goto(`${base}/widget`);
    check(await page.getByText("This widget is paused").isVisible(), "paused notice on /widget");

    await send("customer.subscription.created", sub("sub_new", "active", ws.id));
    check((await plan(ws.id)) === "PRO", "resubscribe (new subscription) → PRO");
    const old = await send("customer.subscription.deleted", sub("sub_e2e", "canceled", ws.id));
    check(old.json.result === "ignored" && (await plan(ws.id)) === "PRO", "old subscription ending doesn't downgrade the new one");
  } finally {
    await reset(ws.id);
    await browser.close();
    fakeStripe.close();
    await db.$disconnect();
  }
  console.info(failures ? `\n${failures} check(s) failed` : "\nAll Phase 7 checks passed");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
