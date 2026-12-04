import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "./db";
import { env } from "./env";
import { hmacToken, randomToken } from "./tokens";
import type { Role } from "@/generated/prisma/client";

export const SESSION_COOKIE = "bh_session";
const SESSION_DAYS = 30;

const hashSessionToken = (token: string) => hmacToken(env().SESSION_SECRET, token);

export async function createSession(userId: string, activeWorkspaceId?: string) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.session.create({ data: { tokenHash: hashSessionToken(token), userId, activeWorkspaceId, expiresAt } });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: env().NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.session.deleteMany({ where: { tokenHash: hashSessionToken(token) } });
  jar.delete(SESSION_COOKIE);
}

export const getSession = cache(async () => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: { user: { select: { id: true, email: true, name: true } } },
  });
  if (!session || session.expiresAt < new Date()) return null;
  return session;
});

export async function requireUser() {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}

export const getCurrentWorkspace = cache(async () => {
  const session = await requireUser();
  const memberships = await db.membership.findMany({
    where: { userId: session.userId },
    include: { workspace: true },
    orderBy: { createdAt: "asc" },
  });
  const membership =
    memberships.find((m) => m.workspaceId === session.activeWorkspaceId) ?? memberships[0];
  if (!membership) redirect("/onboarding/workspace");
  return { session, user: session.user, membership, workspace: membership.workspace, memberships };
});

const RANK: Record<Role, number> = { AGENT: 0, ADMIN: 1, OWNER: 2 };

export async function requireRole(min: Role) {
  const ctx = await getCurrentWorkspace();
  if (RANK[ctx.membership.role] < RANK[min]) throw new Error("You don't have permission to do that.");
  return ctx;
}

export const canManage = (role: Role) => RANK[role] >= RANK.ADMIN;
