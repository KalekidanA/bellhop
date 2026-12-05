// Phase 11 check: Business plan, founding-member checkout, webhook confirmation, plan switch keeping
// founding status, cancel losing it. Stripe is faked on :4040. Usage (dev server):
//   STRIPE_SECRET_KEY=sk_test_fake_local STRIPE_WEBHOOK_SECRET=whsec_local_e2e STRIPE_PRICE_PRO=p_pro \
//   STRIPE_PRICE_BUSINESS=p_biz STRIPE_PRICE_AGENCY=p_ag STRIPE_PRICE_PRO_FOUNDING=p_pro_f \
//   STRIPE_PRICE_BUSINESS_FOUNDING=p_biz_f STRIPE_PRICE_AGENCY_FOUNDING=p_ag_f \
//   BELLHOP_FAKE_STRIPE_URL=http://127.0.0.1:4040 npm run dev
//   (same STRIPE_* vars) npx tsx scripts/phase11-e2e.ts
import "dotenv/config";
import { createServer } from "node:http";
import { chromium, type Page } from "playwright";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { signWebhook } from "../src/lib/webhook-signing";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const base = process.env.APP_URL ?? "http://localhost:3000";
const secret = process.env.STRIPE_WEBHOOK_SECRET!;
const P = { pro: "p_pro", biz: "p_biz", ag: "p_ag", proF: "p_pro_f", bizF: "p_biz_f", agF: "p_ag_f" };
const LIMIT = Number(process.env.FOUNDING_LIMIT || 100);
let failures = 0;
const check = (ok: boolean, label: string) => {
  console.info(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures++;
};

let subPrice = P.bizF;
const calls: { method: string; path: string; form: URLSearchParams }[] = [];
const fakeStripe = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    calls.push({ method: req.method ?? "", path: req.url ?? "", form: new URLSearchParams(body) });
    const json =
      req.method === "GET" && req.url?.startsWith("/subscriptions/")
        ? { id: "sub_e2e", items: { data: [{ id: "si_base", price: { id: subPrice }, quantity: 1 }] } }
        : { id: "cs_fake", url: req.url === "/checkout/sessions" ? `${base}/billing?checkout=success` : `${base}/billing?portal=1` };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(json));
  });
}).listen(4040);

let created = Math.floor(Date.now() / 1000);
async function send(type: string, object: Record<string, unknown>) {
  const body = JSON.stringify({ id: `evt_${Math.random().toString(36).slice(2)}`, object: "event", type, created: ++created, data: { object } });
  const res = await fetch(`${base}/api/stripe/webhook`, { method: "POST", headers: { "content-type": "application/json", "stripe-signature": signWebhook(secret, body) }, body });
  return (await res.json()) as { result?: string };
}
const sub = (status: string, wsId: string, price: string) => ({
  id: "sub_e2e", object: "subscription", status, customer: "cus_e2e", metadata: { workspaceId: wsId }, cancel_at_period_end: false,
  items: { data: [{ id: "si_base", price: { id: price }, quantity: 1, current_period_end: created + 30 * 86400 }] },
});
const session = (wsId: string, meta: Record<string, string>) => ({
  id: "cs_e2e", object: "checkout.session", mode: "subscription", client_reference_id: wsId, customer: "cus_e2e", subscription: "sub_e2e", status: "complete", payment_status: "paid", metadata: meta,
});
const wsRow = (id: string) => db.workspace.findUniqueOrThrow({ where: { id } });
const slot = (id: string) => db.foundingSlot.findUnique({ where: { pool_workspaceId: { pool: "founding", workspaceId: id } } });
const spotsLeft = async () => LIMIT - ((await db.foundingCounter.findUnique({ where: { id: "founding" } }))?.taken ?? 0);

async function login(page: Page) {
  await page.goto(`${base}/login`);
  await page.getByLabel("Email").fill("demo@bellhop.dev");
  await page.getByLabel("Password").fill("bellhop-demo");
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(/\/inbox/);
}

async function reset(wsId: string) {
  await db.stripeEvent.deleteMany({ where: { OR: [{ workspaceId: wsId }, { id: { startsWith: "evt_" } }] } });
  await db.foundingSlot.deleteMany({ where: { workspaceId: wsId } });
  // Dev database only: recount the counter from the slots left.
  await db.foundingCounter.upsert({ where: { id: "founding" }, create: { id: "founding", taken: 0 }, update: { taken: await db.foundingSlot.count({ where: { pool: "founding" } }) } });
  await db.workspace.update({
    where: { id: wsId },
    data: { plan: "FREE", founding: false, stripeCustomerId: null, stripeSubscriptionId: null, subscriptionStatus: null, planRenewsAt: null, cancelAtPeriodEnd: false, stripeEventAt: null },
  });
}

async function main() {
  const ws = await db.workspace.findFirstOrThrow({ where: { memberships: { some: { user: { email: "demo@bellhop.dev" } } } } });
  await reset(ws.id);
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    const left0 = await spotsLeft();
    await page.goto(`${base}/`);
    const hero = await page.locator("main h1 + p").innerText();
    check(hero.includes("$29/mo flat, unlimited seats, unlimited AI answers"), "landing: hero says $29/mo flat");
    const pricing = await page.locator("#pricing").innerText();
    check(["Free", "Pro", "Business", "Agency"].every((n) => pricing.includes(n)) && pricing.indexOf("Business") < pricing.indexOf("Agency"), "landing: Free / Pro / Business / Agency");
    check(pricing.includes("$29") && pricing.includes("$89") && pricing.includes("$249"), "landing: regular prices $29 / $89 / $249");
    for (const [plan, reg, low] of [["PRO", "$29", "$21"], ["BUSINESS", "$89", "$72"], ["AGENCY", "$249", "$199"]] as const) {
      const card = page.getByTestId(`price-${plan}`);
      check((await card.locator("s").innerText()) === reg && (await card.innerText()).includes(low) && (await card.innerText()).includes(`${left0} of ${LIMIT} spots left`), `landing: ~~${reg}~~ ${low} founding price`);
    }
    check(await page.getByTestId("hero-founding").isVisible(), "landing: hero mentions founding price");
    check((await page.getByTestId("founding-left").innerText()).includes(`${left0} of ${LIMIT} founding spots left`), `landing: ${left0} of ${LIMIT} spots left`);

    await login(page);
    await page.goto(`${base}/billing`);
    check((await page.getByTestId("founding-left").innerText()).includes(`${left0} of ${LIMIT}`), "billing: founding spots line");
    await page.getByRole("button", { name: "Upgrade to Business" }).click();
    await page.waitForURL(/checkout=success/);
    const co = calls.find((c) => c.path === "/checkout/sessions");
    check(co?.form.get("line_items[0][price]") === P.bizF && co.form.get("metadata[founding]") === "1" && co.form.get("metadata[plan]") === "BUSINESS", "checkout: founding Business price + metadata");
    const exp = Number(co?.form.get("expires_at"));
    check(exp - Date.now() / 1000 > 29 * 60 && exp - Date.now() / 1000 < 32 * 60, "checkout: session expires in ~30 min");
    check(!co?.form.get("allow_promotion_codes"), "checkout: no promo codes on founding price");
    check((await slot(ws.id))?.status === "RESERVED" && (await spotsLeft()) === left0 - 1, "founding place reserved");

    check((await send("checkout.session.expired", { ...session(ws.id, { plan: "BUSINESS", founding: "1" }), status: "expired" })).result === "processed", "checkout.session.expired processed");
    check(!(await slot(ws.id)) && (await spotsLeft()) === left0, "expired checkout gives the place back");

    await send("checkout.session.completed", session(ws.id, { plan: "BUSINESS", founding: "1", workspaceId: ws.id }));
    let w = await wsRow(ws.id);
    check(w.plan === "BUSINESS" && w.founding && (await slot(ws.id))?.status === "CONFIRMED", "completed → BUSINESS, founding confirmed");
    await send("customer.subscription.updated", sub("active", ws.id, P.bizF));
    w = await wsRow(ws.id);
    check(w.plan === "BUSINESS" && w.founding, "subscription.updated (founding Business price) keeps founding");

    await page.goto(`${base}/billing`);
    await page.getByTestId("plans").waitFor({ timeout: 15_000 });
    check(await page.getByTestId("founding-badge").isVisible(), "billing: Founding member badge");
    check((await page.locator("main").innerText()).includes("$72/mo"), "billing: shows $72/mo");
    check((await page.getByTestId("usage").innerText()).includes("of 1,500"), "billing: usage meter capped at 1,500 conversations");
    check((await page.getByTestId("usage").innerText()).includes("of $5.00"), "billing: usage meter capped at $5");
    check((await page.getByTestId("usage").innerText()).includes("0 of 100"), "billing: 100 texts");
    check(await page.getByRole("link", { name: "Brand & channels" }).first().isVisible(), "nav: Brand & channels for Business");
    await page.goto(`${base}/agency`);
    await page.getByRole("heading", { name: "Exports" }).waitFor({ timeout: 15_000 }).catch(() => {});
    const agencyText = await page.locator("main").innerText();
    check(agencyText.includes("Custom domain") && agencyText.includes("Exports") && !agencyText.includes("Clients"), "Business page: one custom domain + exports, no clients");

    await page.goto(`${base}/billing`);
    subPrice = P.bizF;
    await page.getByRole("button", { name: "Switch to Agency" }).click();
    await page.getByText("Switching to Agency").waitFor({ timeout: 10_000 }).catch(() => {});
    const sw = calls.find((c) => c.method === "POST" && c.path === "/subscriptions/sub_e2e");
    check(calls.some((c) => c.method === "GET" && c.path === "/subscriptions/sub_e2e"), "switch: reads the subscription");
    check(sw?.form.get("items[0][id]") === "si_base" && sw.form.get("items[0][price]") === P.agF && sw.form.get("proration_behavior") === "create_prorations", "switch: founding Agency price, prorated");
    await send("customer.subscription.updated", sub("active", ws.id, P.agF));
    w = await wsRow(ws.id);
    check(w.plan === "AGENCY" && w.founding, "switched to Agency, founding kept");

    await send("customer.subscription.deleted", sub("canceled", ws.id, P.agF));
    w = await wsRow(ws.id);
    check(w.plan === "FREE" && !w.founding && (await slot(ws.id))?.status === "CONFIRMED", "cancel → Free, founding lost, place stays used");

    // Sold out: regular prices only, no strikethrough.
    const counter = await db.foundingCounter.findUniqueOrThrow({ where: { id: "founding" } });
    await db.foundingCounter.update({ where: { id: "founding" }, data: { taken: LIMIT } });
    await page.goto(`${base}/`);
    check((await page.locator("#pricing s").count()) === 0 && (await page.getByTestId("founding-left").count()) === 0 && (await page.getByTestId("hero-founding").count()) === 0, "sold out: no strikethrough, no spots line");
    check((await page.getByTestId("price-PRO").innerText()).includes("$29"), "sold out: regular $29 shown");
    await db.foundingCounter.update({ where: { id: "founding" }, data: { taken: counter.taken } });

    calls.length = 0;
    await page.goto(`${base}/billing`);
    await page.getByRole("button", { name: "Upgrade to Pro" }).click();
    await page.waitForURL(/checkout=success/);
    const co2 = calls.find((c) => c.path === "/checkout/sessions");
    check(co2?.form.get("line_items[0][price]") === P.pro && !co2.form.get("metadata[founding]"), "resubscribe pays the regular price");
  } finally {
    await reset(ws.id);
    await browser.close();
    fakeStripe.close();
    await db.$disconnect();
  }
  console.info(failures ? `\n${failures} check(s) failed` : "\nAll Phase 11 checks passed");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
