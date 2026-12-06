"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireRole, stepUpError } from "@/lib/auth";
import { db } from "@/lib/db";
import { appUrl, env } from "@/lib/env";
import { linkEmail, sendEmail } from "@/lib/email";
import { mailIdentity } from "@/lib/agency/branding";
import { hmacToken, randomToken } from "@/lib/tokens";
import type { FormState } from "../../(auth)/actions";

const INVITE_DAYS = 7;
const formId = (form: FormData) => z.string().min(1).max(64).parse(form.get("id"));

const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(254),
  role: z.enum(["ADMIN", "AGENT"]),
});

export async function inviteMember(_: FormState, form: FormData): Promise<FormState> {
  const stepErr = await stepUpError();
  if (stepErr) return { error: stepErr };
  const { workspace, user } = await requireRole("ADMIN");
  const parsed = inviteSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const { email, role } = parsed.data;

  const existing = await db.membership.findFirst({ where: { workspaceId: workspace.id, user: { email } } });
  if (existing) return { error: "That person is already on the team." };

  const token = randomToken();
  await db.$transaction([
    db.invite.deleteMany({ where: { workspaceId: workspace.id, email, acceptedAt: null } }),
    db.invite.create({
      data: {
        workspaceId: workspace.id,
        email,
        role,
        invitedById: user.id,
        tokenHash: hmacToken(env().SESSION_SECRET, token),
        expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
      },
    }),
  ]);
  const { brand, from, emailBrand } = await mailIdentity(workspace.id);
  const on = brand.whiteLabel ? "" : ` on ${brand.name}`;
  await sendEmail({
    to: email,
    from,
    subject: `${user.name ?? user.email} invited you to ${workspace.name}${on}`,
    ...linkEmail({
      brand: emailBrand,
      heading: `Join ${workspace.name}${on}`,
      body: `${user.name ?? user.email} invited you to help answer customers. This invite expires in ${INVITE_DAYS} days.`,
      cta: "Accept invite",
      url: `${appUrl()}/invite/${token}`,
    }),
  });
  revalidatePath("/team");
  return { ok: `Invite sent to ${email}.` };
}

export async function revokeInvite(form: FormData) {
  const { workspace } = await requireRole("ADMIN");
  await db.invite.deleteMany({ where: { id: formId(form), workspaceId: workspace.id, acceptedAt: null } });
  revalidatePath("/team");
}

export async function removeMember(form: FormData) {
  const { workspace, membership: me } = await requireRole("ADMIN");
  const target = await db.membership.findFirst({ where: { id: formId(form), workspaceId: workspace.id } });
  if (!target || target.id === me.id) return;
  if (target.role === "OWNER") return;
  if (target.role === "ADMIN" && me.role !== "OWNER") return;
  await db.membership.delete({ where: { id: target.id } });
  revalidatePath("/team");
}

export async function changeRole(form: FormData) {
  if (await stepUpError()) redirect("/team");
  const { workspace } = await requireRole("OWNER");
  const role = z.enum(["ADMIN", "AGENT"]).safeParse(form.get("role"));
  if (!role.success) return;
  await db.membership.updateMany({
    where: { id: formId(form), workspaceId: workspace.id, role: { not: "OWNER" } },
    data: { role: role.data },
  });
  revalidatePath("/team");
}
