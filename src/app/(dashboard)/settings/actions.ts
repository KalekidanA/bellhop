"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getCurrentWorkspace, requireRole, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { createWorkspace } from "@/lib/workspace";
import type { FormState } from "../../(auth)/actions";

const name = z.string().trim().min(1, "Name can't be empty.").max(100);

export async function renameWorkspace(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireRole("ADMIN");
  const parsed = name.safeParse(form.get("name"));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  await db.workspace.update({ where: { id: workspace.id }, data: { name: parsed.data } });
  revalidatePath("/", "layout");
  return { ok: "Workspace saved." };
}

export async function updateProfile(_: FormState, form: FormData): Promise<FormState> {
  const { user } = await getCurrentWorkspace();
  const parsed = name.safeParse(form.get("name"));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  await db.user.update({ where: { id: user.id }, data: { name: parsed.data } });
  revalidatePath("/settings");
  return { ok: "Profile saved." };
}

export async function createOwnWorkspace(_: FormState, form: FormData): Promise<FormState> {
  const session = await requireUser();
  const parsed = name.safeParse(form.get("name"));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const ws = await db.$transaction((tx) => createWorkspace(tx, { ownerId: session.userId, name: parsed.data }));
  await db.session.update({ where: { id: session.id }, data: { activeWorkspaceId: ws.id } });
  redirect("/inbox");
}

export async function switchWorkspace(form: FormData) {
  const session = await requireUser();
  const workspaceId = String(form.get("workspaceId"));
  const member = await db.membership.findUnique({
    where: { userId_workspaceId: { userId: session.userId, workspaceId } },
  });
  if (member) await db.session.update({ where: { id: session.id }, data: { activeWorkspaceId: workspaceId } });
  redirect("/inbox");
}
