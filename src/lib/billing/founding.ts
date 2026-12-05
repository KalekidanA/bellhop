import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";

/**
 * Founding-member places. `FoundingCounter.taken` = live reservations + confirmed places and only
 * moves through conditional UPDATEs (`taken < limit`), which row-lock the counter, so concurrent
 * checkouts can never take more than `limit`. Each workspace gets at most one slot, ever: after a
 * cancel the slot stays confirmed, so resubscribing pays the regular price.
 */
export const FOUNDING_POOL = "founding";
/** Checkout sessions expire after 30 min (Stripe's minimum); the place is held 5 min longer for the webhook to land. */
export const CHECKOUT_TTL_MS = 30 * 60_000;
export const RESERVATION_MS = CHECKOUT_TTL_MS + 5 * 60_000;

type Client = Prisma.TransactionClient;
type Opts = { limit: number; pool?: string; now?: Date };

/** `FOUNDING_LIMIT` (default 100). */
export const foundingLimit = () => {
  const n = Number(process.env.FOUNDING_LIMIT || 100);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 100;
};

const ensureCounter = (c: Client, pool: string) => c.$executeRaw`INSERT INTO "FoundingCounter" (id, taken) VALUES (${pool}, 0) ON CONFLICT DO NOTHING`;
const takeOne = (c: Client, pool: string, limit: number) => c.$executeRaw`UPDATE "FoundingCounter" SET taken = taken + 1 WHERE id = ${pool} AND taken < ${limit}`;
const giveBack = (c: Client, pool: string, n: number) => c.$executeRaw`UPDATE "FoundingCounter" SET taken = GREATEST(0, taken - ${n}) WHERE id = ${pool}`;

async function sweep(c: Client, pool: string, now: Date) {
  const { count } = await c.foundingSlot.deleteMany({ where: { pool, status: "RESERVED", expiresAt: { lte: now } } });
  if (count) await giveBack(c, pool, count);
  return count;
}

const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

export type Claim = { ok: true; expiresAt: Date } | { ok: false; reason: "sold_out" | "used" };

/** Reserves a place for 30 minutes while checkout is open (re-opening checkout extends the same reservation). */
export async function claimFoundingSlot(workspaceId: string, o: Opts): Promise<Claim> {
  const pool = o.pool ?? FOUNDING_POOL;
  const now = o.now ?? new Date();
  const expiresAt = new Date(now.getTime() + RESERVATION_MS);
  const attempt = () =>
    db.$transaction(async (tx): Promise<Claim> => {
      await ensureCounter(tx, pool);
      await sweep(tx, pool, now);
      const existing = await tx.foundingSlot.findUnique({ where: { pool_workspaceId: { pool, workspaceId } } });
      if (existing?.status === "CONFIRMED") return { ok: false, reason: "used" };
      if (existing) {
        await tx.foundingSlot.update({ where: { id: existing.id }, data: { expiresAt } });
        return { ok: true, expiresAt };
      }
      if (!(await takeOne(tx, pool, o.limit))) return { ok: false, reason: "sold_out" };
      await tx.foundingSlot.create({ data: { pool, workspaceId, expiresAt } });
      return { ok: true, expiresAt };
    });
  try {
    return await attempt();
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    return attempt(); // A concurrent claim by the same workspace won the insert; now we see its row.
  }
}

/**
 * The webhook confirms a paid founding checkout. A live (or expired but not yet swept) reservation
 * becomes confirmed; if it was already released, a new place is taken only while one is free.
 * Pass the webhook's transaction client so the confirmation commits with the plan change.
 */
export async function confirmFoundingSlot(workspaceId: string, o: Opts & { tx?: Client }): Promise<boolean> {
  const pool = o.pool ?? FOUNDING_POOL;
  const now = o.now ?? new Date();
  const run = async (tx: Client) => {
    const confirmed = { status: "CONFIRMED" as const, expiresAt: null, confirmedAt: now };
    const existing = await tx.foundingSlot.findUnique({ where: { pool_workspaceId: { pool, workspaceId } } });
    if (existing?.status === "CONFIRMED") return true;
    if (existing) {
      const { count } = await tx.foundingSlot.updateMany({ where: { id: existing.id, status: "RESERVED" }, data: confirmed });
      if (count) return true;
    }
    await ensureCounter(tx, pool);
    if (!(await takeOne(tx, pool, o.limit))) return false;
    const { count } = await tx.foundingSlot.createMany({ data: [{ pool, workspaceId, ...confirmed }], skipDuplicates: true });
    if (count) return true;
    // Someone else created this workspace's slot meanwhile: undo our place and use theirs.
    await giveBack(tx, pool, 1);
    const theirs = await tx.foundingSlot.findUnique({ where: { pool_workspaceId: { pool, workspaceId } } });
    if (theirs?.status === "CONFIRMED") return true;
    const { count: upgraded } = await tx.foundingSlot.updateMany({ where: { pool, workspaceId, status: "RESERVED" }, data: confirmed });
    return upgraded > 0;
  };
  return o.tx ? run(o.tx) : db.$transaction(run);
}

/** Checkout expired or was abandoned: give a reserved (never a confirmed) place back. */
export async function releaseSlot(workspaceId: string, o: { pool?: string; tx?: Client } = {}) {
  const pool = o.pool ?? FOUNDING_POOL;
  const run = async (tx: Client) => {
    const { count } = await tx.foundingSlot.deleteMany({ where: { pool, workspaceId, status: "RESERVED" } });
    if (count) await giveBack(tx, pool, count);
    return count > 0;
  };
  return o.tx ? run(o.tx) : db.$transaction(run);
}

export async function releaseExpiredSlots(o: { pool?: string; now?: Date } = {}) {
  const pool = o.pool ?? FOUNDING_POOL;
  return db.$transaction((tx) => sweep(tx, pool, o.now ?? new Date()));
}

/** Places still open (read-only: expired reservations count as free). */
export async function foundingSpotsLeft(o: Opts) {
  const pool = o.pool ?? FOUNDING_POOL;
  const [counter, expired] = await Promise.all([
    db.foundingCounter.findUnique({ where: { id: pool } }),
    db.foundingSlot.count({ where: { pool, status: "RESERVED", expiresAt: { lte: o.now ?? new Date() } } }),
  ]);
  return Math.max(0, o.limit - Math.max(0, (counter?.taken ?? 0) - expired));
}
