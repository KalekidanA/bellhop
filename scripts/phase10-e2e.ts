// Agency E2E against a running dev server. Start:
//   node scripts/fake-ai.mjs 4010
//   BELLHOP_FAKE_AI_URL=http://127.0.0.1:4010/v1 BELLHOP_FAKE_RESEND_URL=http://127.0.0.1:4050 npm run dev
// with PLATFORM_OPENROUTER_KEY, INBOUND_EMAIL_DOMAIN and RESEND_WEBHOOK_SECRET in .env. Then: npx tsx scripts/phase10-e2e.ts
import "dotenv/config";
import { createHmac, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { billingPeriod } from "../src/lib/agency/quota";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const base = process.env.APP_URL ?? "http://localhost:3000";
let failures = 0;
const check = (ok: boolean, label: string) => {
  console.info(`${ok ? "ok  " : "FAIL"} ${label}`);
  if (!ok) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rand = () => randomBytes(6).toString("hex");

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, ms = 8000): Promise<T | null> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(200);
  }
  return null;
}

async function say(publicKey: string, visitorId: string, content: string, conversationId?: string) {
  const res = await fetch(`${base}/api/public/widget/${publicKey}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ visitorId, content, conversationId }),
  });
  return (await res.json()) as { conversationId: string; aiWillAnswer: boolean };
}

async function main() {
  // Fake Resend for inbound bodies + sends.
  const sent: unknown[] = [];
  const resend = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    if (req.url?.startsWith("/emails/receiving/")) {
      return res.end(JSON.stringify({ from: "Jane <jane@customer.test>", subject: "Opening hours?", text: "What are your hours?\n\nOn Mon someone wrote:\n> old", headers: {}, message_id: "<m1@customer.test>" }));
    }
    if (req.url === "/emails") sent.push(JSON.parse(body));
    res.end(JSON.stringify({ id: "re_1" }));
  }).listen(4050, "127.0.0.1");

  const user = await db.user.create({ data: { email: `agency-${rand()}@e2e.test`, name: "Owner" } });
  const agency = await db.workspace.create({
    data: { name: "Pixel Agency", plan: "AGENCY", referralCode: `ag${rand()}`, brandName: "Pixel", brandColor: "#112233", memberships: { create: { userId: user.id, role: "OWNER" } } },
  });
  const client = await db.workspace.create({
    data: {
      name: "Acme Dental",
      plan: "AGENCY",
      agencyId: agency.id,
      referralCode: `cl${rand()}`,
      inboundToken: `tok${rand()}`,
      memberships: { create: { userId: user.id, role: "OWNER" } },
      widgets: { create: { publicKey: `pk_${rand()}${rand()}` } },
    },
    include: { widgets: true },
  });
  const pk = client.widgets[0]!.publicKey;
  const period = billingPeriod(null, new Date()).key;

  try {
    const cfg = (await (await fetch(`${base}/api/public/widget/${pk}/config`)).json()) as { botName: string; showBadge: boolean };
    check(cfg.showBadge === false && cfg.botName === "Pixel", "white-label widget: agency brand, no badge");

    const r1 = await say(pk, `v_${rand()}aaaa`, "Do you ship to Canada?");
    check(r1.aiWillAnswer, "AI will answer");
    const ai = await waitFor(() => db.message.findFirst({ where: { conversationId: r1.conversationId, sender: "AI" } }));
    check(!!ai?.platformAi, "answered with Bellhop AI (platform key)");
    const last = (await (await fetch("http://127.0.0.1:4010/last")).json()) as { max_tokens: number; model: string; usage?: { include: boolean }; provider?: { max_price?: unknown }; authorization: string };
    check(last.max_tokens === 500 && last.model === "openai/gpt-4o-mini", "platform call: 500 output tokens, gpt-4o-mini");
    check(!!last.usage?.include && !!last.provider?.max_price, "platform call asks for usage cost and sets max_price");
    const q = await waitFor(() => db.usageQuota.findUnique({ where: { agencyId_period: { agencyId: agency.id, period } } }));
    check(q?.aiConversations === 1 && q.aiCostMicros === 123, `usage metered from provider cost (${q?.aiConversations} conv, ${q?.aiCostMicros}µ$)`);

    // At the cap without an own key → human, reason ai_quota, owner emailed once.
    await db.usageQuota.update({ where: { agencyId_period: { agencyId: agency.id, period } }, data: { aiConversations: 5_000 } });
    const r2 = await say(pk, `v_${rand()}bbbb`, "Hello there");
    const esc = await waitFor(() => db.conversation.findFirst({ where: { id: r2.conversationId, status: "NEEDS_HUMAN" } }));
    check(esc?.escalationReason === "ai_quota", "over the cap: handed to a human (ai_quota)");
    const q2 = await db.usageQuota.findUnique({ where: { agencyId_period: { agencyId: agency.id, period } } });
    check(q2?.aiConversations === 5_000 && !!q2.aiAlert100At, "cap not exceeded; 100% alert claimed");

    // Email channel.
    await db.usageQuota.update({ where: { agencyId_period: { agencyId: agency.id, period } }, data: { aiConversations: 0 } });
    const body = JSON.stringify({ type: "email.received", data: { email_id: "e_1", from: "jane@customer.test", to: [`${client.inboundToken}@${process.env.INBOUND_EMAIL_DOMAIN}`], subject: "Opening hours?" } });
    const id = `msg_${rand()}`;
    const ts = String(Math.floor(Date.now() / 1000));
    const key = Buffer.from(process.env.RESEND_WEBHOOK_SECRET!.replace(/^whsec_/, ""), "base64");
    const sig = `v1,${createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64")}`;
    const bad = await fetch(`${base}/api/email/inbound`, { method: "POST", body, headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": "v1,AAAA" } });
    check(bad.status === 400, "inbound webhook rejects a bad signature");
    const inbound = (await (await fetch(`${base}/api/email/inbound`, { method: "POST", body, headers: { "svix-id": id, "svix-timestamp": ts, "svix-signature": sig } })).json()) as { result: string };
    check(inbound.result === "received", `inbound email accepted (${inbound.result})`);
    const conv = await waitFor(() => db.conversation.findFirst({ where: { workspaceId: client.id, channel: "EMAIL" }, include: { messages: true } }));
    check(conv?.messages.some((m) => m.sender === "VISITOR" && m.content === "What are your hours?") ?? false, "email lands in the inbox, quoted text stripped");
    const reply = await waitFor(async () => (sent as { to: string[]; from: string; headers?: Record<string, string> }[]).find((m) => m.to[0] === "jane@customer.test"), 10_000);
    check(!!reply && reply.from.startsWith('"Pixel"') && reply.headers?.["In-Reply-To"] === "<m1@customer.test>", "AI reply emailed under the brand, threaded");

    // Paused client (agency downgraded to Pro): widget off.
    await db.workspace.update({ where: { id: agency.id }, data: { plan: "PRO" } });
    await db.workspace.update({ where: { id: client.id }, data: { plan: "PRO" } });
    const paused = await fetch(`${base}/api/public/widget/${pk}/config`);
    check(paused.status === 403, "client beyond the plan pauses after a downgrade");
  } finally {
    resend.close();
    await db.usageLedger.deleteMany({ where: { agencyId: agency.id } });
    await db.workspace.delete({ where: { id: client.id } });
    await db.workspace.delete({ where: { id: agency.id } });
    await db.user.delete({ where: { id: user.id } });
    await db.$disconnect();
  }
  console.info(failures ? `${failures} failed` : "all passed");
  process.exit(failures ? 1 : 0);
}

void main();
