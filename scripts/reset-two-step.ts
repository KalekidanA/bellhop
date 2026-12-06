// Support tool: turn two-step login off for one user after confirming a recovery request by email.
// Usage: npx tsx scripts/reset-two-step.ts someone@example.com
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

const email = process.argv[2]?.trim().toLowerCase();
if (!email) throw new Error("Usage: npx tsx scripts/reset-two-step.ts <email>");
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL }) });
const user = await db.user.findUniqueOrThrow({ where: { email } });
await db.$transaction([
  // Owners of paid workspaces get a fresh 7-day grace period to set it up again.
  db.user.update({ where: { id: user.id }, data: { totpSecret: null, totpPendingSecret: null, totpEnabledAt: null, totpLastStep: null, twoFactorDueAt: null } }),
  db.backupCode.deleteMany({ where: { userId: user.id } }),
  db.session.deleteMany({ where: { userId: user.id } }),
]);
console.info(`Two-step login turned off for ${email}; all their sessions were signed out.`);
await db.$disconnect();
