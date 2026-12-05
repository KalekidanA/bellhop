"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createSession, getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { hashPassword, hmacToken } from "@/lib/tokens";
import { authRateLimited } from "@/lib/auth-limits";
import type { FormState } from "../actions";

async function findInvite(token: string) {
  if (!token || token.length > 100) return null;
  const invite = await db.invite.findUnique({
    where: { tokenHash: hmacToken(env().SESSION_SECRET, token) },
    include: { workspace: { select: { id: true, name: true } } },
  });
  if (!invite || invite.acceptedAt || invite.expiresAt < new Date()) return null;
  return invite;
}

export async function getInvite(token: string) {
  return findInvite(token);
}

async function claim(inviteId: string, userId: string, workspaceId: string, role: "OWNER" | "ADMIN" | "AGENT") {
  return db.$transaction(async (tx) => {
    const { count } = await tx.invite.updateMany({
      where: { id: inviteId, acceptedAt: null },
      data: { acceptedAt: new Date() },
    });
    if (count === 0) return false;
    await tx.membership.upsert({
      where: { userId_workspaceId: { userId, workspaceId } },
      create: { userId, workspaceId, role },
      update: {},
    });
    return true;
  });
}

export async function acceptInvite(_: FormState, form: FormData): Promise<FormState> {
  const limited = await authRateLimited("token");
  if (limited) return { error: limited };
  const invite = await findInvite(String(form.get("token") ?? ""));
  if (!invite) return { error: "This invite has expired or was already used." };
  const session = await getSession();
  if (!session) return { error: "Log in first." };
  if (session.user.email !== invite.email) return { error: `This invite is for ${invite.email}.` };
  if (!(await claim(invite.id, session.userId, invite.workspaceId, invite.role))) {
    return { error: "This invite was already used." };
  }
  await db.session.update({ where: { id: session.id }, data: { activeWorkspaceId: invite.workspaceId } });
  redirect("/inbox");
}

const newAccount = z.object({
  token: z.string().min(1).max(100),
  name: z.string().trim().min(1, "Tell us your name.").max(100),
  password: z.string().min(8, "Password must be at least 8 characters.").max(200),
});

export async function acceptInviteWithSignup(_: FormState, form: FormData): Promise<FormState> {
  const parsed = newAccount.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const limited = await authRateLimited("token");
  if (limited) return { error: limited };
  const invite = await findInvite(parsed.data.token);
  if (!invite) return { error: "This invite has expired or was already used." };
  if (await db.user.findUnique({ where: { email: invite.email }, select: { id: true } })) {
    return { error: "You already have an account. Log in to accept." };
  }
  const passwordHash = await hashPassword(parsed.data.password);
  const user = await db.user.create({
    data: { email: invite.email, name: parsed.data.name, passwordHash, emailVerified: new Date() },
  });
  if (!(await claim(invite.id, user.id, invite.workspaceId, invite.role))) {
    return { error: "This invite was already used." };
  }
  await createSession(user.id, invite.workspaceId);
  redirect("/inbox");
}
