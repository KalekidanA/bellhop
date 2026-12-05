import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { hashPassword, referralCode, widgetPublicKey } from "../src/lib/tokens";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

async function main() {
  const email = "demo@bellhop.dev";
  const password = "bellhop-demo";
  if (await db.user.findUnique({ where: { email } })) {
    console.info(`Seed already applied. Log in as ${email} / ${password}`);
    return;
  }
  const owner = await db.user.create({
    data: { email, name: "Demo Owner", passwordHash: await hashPassword(password), emailVerified: new Date() },
  });
  const agent = await db.user.create({
    data: { email: "agent@bellhop.dev", name: "Demo Agent", passwordHash: await hashPassword(password) },
  });
  const ws = await db.workspace.create({
    data: {
      name: "Acme Coffee",
      referralCode: referralCode(),
      memberships: { create: [{ userId: owner.id, role: "OWNER" }, { userId: agent.id, role: "AGENT" }] },
      widgets: { create: { publicKey: widgetPublicKey(), allowedOrigins: ["http://localhost:3000"] } },
      alertChannels: { create: { kind: "EMAIL", target: email } },
    },
    include: { widgets: true },
  });
  const now = Date.now();
  await db.conversation.create({
    data: {
      workspaceId: ws.id,
      widgetId: ws.widgets[0]!.id,
      visitorId: "v_demo_1",
      visitorEmail: "sam@example.com",
      status: "NEEDS_HUMAN",
      escalationReason: "visitor_request",
      pageUrl: "https://acme.example/pricing",
      unreadForTeam: true,
      lastMessageAt: new Date(now),
      messages: {
        create: [
          { sender: "VISITOR", content: "Do you ship beans to Canada?", createdAt: new Date(now - 60_000) },
          {
            sender: "AI",
            content: "We ship within the US only right now [1]. Want me to get someone from the team?",
            citations: [{ n: 1, url: "https://acme.example/shipping", title: "Shipping" }],
            confidence: 0.82,
            model: "openai/gpt-4o-mini",
            createdAt: new Date(now - 50_000),
          },
          { sender: "VISITOR", content: "Yes please, I'd like to ask about a wholesale order.", createdAt: new Date(now) },
        ],
      },
    },
  });
  console.info(`Seeded workspace "${ws.name}". Log in as ${email} / ${password}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
