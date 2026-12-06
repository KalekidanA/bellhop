import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "./db";
import { env } from "./env";
import { hmacToken, randomToken } from "./tokens";
import type { Role } from "@/generated/prisma/client";
import {
  deviceCookieName,
  deviceRemembered,
  enforcement,
  PENDING_MINUTES,
  signDevice,
  stepUpFresh,
  twoFactorRequired,
} from "./two-factor-rules";

export const SESSION_COOKIE = "bh_session";
const SESSION_DAYS = 30;

const hashSessionToken = (token: string) => hmacToken(env().SESSION_SECRET, token);

async function setSessionCookie(token: string, expires: Date) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: env().NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires,
  });
}

/** A pending session only lets the user finish two-step login (`getPendingSession`); `getSession` ignores it. */
export async function createSession(userId: string, activeWorkspaceId?: string, opts: { pending?: boolean } = {}) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + (opts.pending ? PENDING_MINUTES * 60_000 : SESSION_DAYS * 86_400_000));
  await db.session.create({
    data: { tokenHash: hashSessionToken(token), userId, activeWorkspaceId, expiresAt, twoFactorPending: !!opts.pending },
  });
  await setSessionCookie(token, expiresAt);
}

/**
 * Starts a session after the first factor (password, magic link, invite) and returns where to go:
 * `next`, or the code screen when two-step is on and this device isn't remembered.
 */
export async function signIn(userId: string, next: string, activeWorkspaceId?: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { totpEnabledAt: true } });
  const jar = await cookies();
  if (user.totpEnabledAt && !deviceRemembered(env().SESSION_SECRET, userId, user.totpEnabledAt, jar.get(deviceCookieName(userId))?.value, new Date())) {
    await createSession(userId, activeWorkspaceId, { pending: true });
    return `/login/verify?next=${encodeURIComponent(next)}`;
  }
  await createSession(userId, activeWorkspaceId);
  return next;
}

/** Second factor accepted: the pending session becomes a full one (and counts as a fresh step-up). */
export async function completeTwoFactor(sessionId: string, opts: { remember: boolean }) {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_DAYS * 86_400_000);
  const session = await db.session.update({
    where: { id: sessionId },
    data: { twoFactorPending: false, stepUpAt: now, expiresAt },
    include: { user: { select: { totpEnabledAt: true } } },
  });
  await setSessionCookie(token, expiresAt);
  if (opts.remember && session.user.totpEnabledAt) {
    const device = signDevice(env().SESSION_SECRET, session.userId, session.user.totpEnabledAt, now);
    jar.set(deviceCookieName(session.userId), device.value, {
      httpOnly: true,
      secure: env().NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      expires: device.expires,
    });
  }
}

export async function markSteppedUp(sessionId: string) {
  await db.session.update({ where: { id: sessionId }, data: { stepUpAt: new Date() } });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.session.deleteMany({ where: { tokenHash: hashSessionToken(token) } });
  jar.delete(SESSION_COOKIE);
}

const loadSession = cache(async () => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: { user: { select: { id: true, email: true, name: true, totpEnabledAt: true, twoFactorDueAt: true } } },
  });
  if (!session || session.expiresAt < new Date()) return null;
  return session;
});

export const getSession = cache(async () => {
  const session = await loadSession();
  return session && !session.twoFactorPending ? session : null;
});

/** The half-signed-in session waiting for an authenticator/backup code. */
export const getPendingSession = cache(async () => {
  const session = await loadSession();
  return session?.twoFactorPending ? session : null;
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
  const twoFactor = await twoFactorFor(session.user, memberships);
  if (twoFactor.state === "blocked") redirect("/security?required=1");
  return { session, user: session.user, membership, workspace: membership.workspace, memberships, twoFactor };
});

/** Owner-on-a-paid-plan enforcement; starts (or clears) the 7-day grace period as plans change. */
export async function twoFactorFor(
  user: { id: string; totpEnabledAt: Date | null; twoFactorDueAt: Date | null },
  memberships: { role: Role; workspace: { plan: string } }[],
) {
  const required = twoFactorRequired(memberships);
  const result = enforcement({ required, enabled: !!user.totpEnabledAt, dueAt: user.twoFactorDueAt, now: new Date() });
  if (!user.totpEnabledAt) {
    if (required && !user.twoFactorDueAt) await db.user.update({ where: { id: user.id }, data: { twoFactorDueAt: result.dueAt } });
    if (!required && user.twoFactorDueAt) await db.user.update({ where: { id: user.id }, data: { twoFactorDueAt: null } });
  }
  return result;
}

/** Step-up: users with two-step on re-enter a code (every 15 min) before keys, billing and API keys. */
export async function stepUpNeeded() {
  const session = await requireUser();
  return !!session.user.totpEnabledAt && !stepUpFresh(session.stepUpAt, new Date());
}

export const STEP_UP_ERROR = "For your security, confirm it's you: enter a code from your authenticator app first.";

export async function stepUpError() {
  return (await stepUpNeeded()) ? STEP_UP_ERROR : null;
}

const RANK: Record<Role, number> = { AGENT: 0, ADMIN: 1, OWNER: 2 };

export async function requireRole(min: Role) {
  const ctx = await getCurrentWorkspace();
  if (RANK[ctx.membership.role] < RANK[min]) throw new Error("You don't have permission to do that.");
  return ctx;
}

export const canManage = (role: Role) => RANK[role] >= RANK.ADMIN;
