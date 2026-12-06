import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

// App queries go through DATABASE_URL — in production a pooled URL (Neon pooler / PgBouncer in
// transaction mode). Each process keeps a small pool on top of it; the realtime LISTEN connection
// is separate (see realtime/bus.ts) and migrations use DIRECT_DATABASE_URL (prisma.config.ts).
function create() {
  const max = Number(process.env.DATABASE_POOL_MAX) || 10;
  const adapter = new PrismaPg({
    connectionString: process.env.DATABASE_URL,
    max,
    application_name: `ostel-${process.env.OSTEL_ROLE ?? "web"}`,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  return new PrismaClient({ adapter });
}

export const db = globalForPrisma.prisma ?? create();
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
