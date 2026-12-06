// Load-test fixtures: one workspace + widget + fake-AI key, N visitor conversations and A agents
// with ready-made session cookies. Writes loadtest/fixtures.json (gitignored).
// Usage: npx tsx loadtest/setup.ts [visitors=1000] [agents=200] [--ai]   ·   cleanup: npx tsx loadtest/setup.ts --clean
// Without --ai the chats start as "Needs human", so visitor messages exercise realtime fan-out (and
// push jobs) without AI calls; with --ai they start in AI handling (use a dev server + fake AI).
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { encryptSecret } from "../src/lib/crypto";
import { hmacToken, randomToken, referralCode, widgetPublicKey } from "../src/lib/tokens";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const NAME = "Load test (delete me)";

async function clean() {
  const ws = await db.workspace.findMany({ where: { name: NAME }, select: { id: true } });
  for (const w of ws) await db.workspace.delete({ where: { id: w.id } });
  await db.user.deleteMany({ where: { email: { endsWith: "@loadtest.ostel.dev" } } });
}

async function main() {
  await clean();
  if (process.argv.includes("--clean")) return console.info("cleaned");
  const nums = process.argv.slice(2).filter((a) => /^\d+$/.test(a)).map(Number);
  const visitors = nums[0] ?? 1000;
  const agents = nums[1] ?? 200;
  const status = process.argv.includes("--ai") ? "AI_HANDLING" : "NEEDS_HUMAN";
  const ws = await db.workspace.create({
    data: { name: NAME, plan: "PRO", referralCode: referralCode(10), widgets: { create: { publicKey: widgetPublicKey(), allowedOrigins: [] } } },
    include: { widgets: true },
  });
  const sealed = encryptSecret("sk-fake-loadtest-0000", `aicred:${ws.id}`);
  await db.aiCredential.create({ data: { workspaceId: ws.id, provider: "OPENAI", source: "MANUAL", ...sealed, last4: "0000", chatModel: "gpt-4o-mini" } });
  const widget = ws.widgets[0]!;

  const convos: { id: string; visitorId: string }[] = [];
  for (let i = 0; i < visitors; i += 500) {
    const batch = Array.from({ length: Math.min(500, visitors - i) }, (_, j) => ({ id: `lt${randomToken(9)}`, visitorId: `lt-visitor-${i + j}-${randomToken(4)}` }));
    await db.conversation.createMany({ data: batch.map((c) => ({ ...c, workspaceId: ws.id, widgetId: widget.id, status, lastMessageAt: new Date() })) });
    convos.push(...batch);
  }

  const secret = process.env.SESSION_SECRET!;
  const tokens: string[] = [];
  for (let i = 0; i < agents; i++) {
    const token = randomToken();
    await db.user.create({
      data: {
        email: `agent${i}@loadtest.ostel.dev`,
        name: `Agent ${i}`,
        memberships: { create: { workspaceId: ws.id, role: i === 0 ? "OWNER" : "AGENT" } },
        sessions: { create: { tokenHash: hmacToken(secret, token), activeWorkspaceId: ws.id, expiresAt: new Date(Date.now() + 864e5) } },
      },
    });
    tokens.push(token);
  }
  writeFileSync("loadtest/fixtures.json", JSON.stringify({ workspaceId: ws.id, publicKey: widget.publicKey, conversations: convos, agentTokens: tokens }));
  console.info(`fixtures: ${convos.length} conversations, ${tokens.length} agents → loadtest/fixtures.json`);
}

main().finally(() => db.$disconnect());
