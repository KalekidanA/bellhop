import "server-only";
import { db } from "./db";
import { referralCode, widgetPublicKey } from "./tokens";
import type { Prisma } from "@/generated/prisma/client";

type Tx = Prisma.TransactionClient;

export async function createWorkspace(
  tx: Tx,
  opts: { ownerId: string; name: string; referredByCode?: string | null },
) {
  let referredByCode: string | null = null;
  if (opts.referredByCode) {
    const referrer = await tx.workspace.findUnique({
      where: { referralCode: opts.referredByCode },
      select: { referralCode: true },
    });
    referredByCode = referrer?.referralCode ?? null;
  }
  for (let attempt = 0; ; attempt++) {
    const code = referralCode();
    const clash = await tx.workspace.findUnique({ where: { referralCode: code }, select: { id: true } });
    if (clash && attempt < 5) continue;
    return tx.workspace.create({
      data: {
        name: opts.name,
        referralCode: code,
        referredByCode,
        memberships: { create: { userId: opts.ownerId, role: "OWNER" } },
        widgets: { create: { publicKey: widgetPublicKey() } },
      },
    });
  }
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export async function findUserByEmail(email: string) {
  return db.user.findUnique({ where: { email: normalizeEmail(email) } });
}
