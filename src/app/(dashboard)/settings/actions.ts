"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getCurrentWorkspace, requireRole, requireUser, stepUpError } from "@/lib/auth";
import { deleteWorkspace } from "@/lib/workspace-delete";
import { confirmsName } from "@/lib/workspace-delete-rules";
import { db } from "@/lib/db";
import { createWorkspace } from "@/lib/workspace";
import { getPlanLimits } from "@/lib/plan";
import { sealString } from "@/lib/crypto";
import { sendEmail } from "@/lib/email";
import { mailIdentity } from "@/lib/agency/branding";
import { webhookUrlError } from "@/lib/webhook-url";
import { MAX_SAVED_REPLIES, MAX_SAVED_REPLY_CHARS } from "@/lib/saved-replies";
import { sendSlack, sendWebhook, webhookSecretAad } from "@/lib/alerts";
import { newWebhookSecret } from "@/lib/webhook-signing";
import { authRateLimited } from "@/lib/auth-limits";
import type { FormState } from "../../(auth)/actions";

const formId = (form: FormData, key = "id") => z.string().min(1).max(64).parse(form.get(key));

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
  const limited = await authRateLimited("workspace");
  if (limited) return { error: limited };
  if ((await db.membership.count({ where: { userId: session.userId, role: "OWNER", workspace: { agencyId: null } } })) >= 10) return { error: "You can own up to 10 workspaces." };
  const ws = await db.$transaction((tx) => createWorkspace(tx, { ownerId: session.userId, name: parsed.data }));
  await db.session.update({ where: { id: session.id }, data: { activeWorkspaceId: ws.id } });
  redirect("/inbox");
}

export async function switchWorkspace(form: FormData) {
  const session = await requireUser();
  const workspaceId = formId(form, "workspaceId");
  const member = await db.membership.findUnique({
    where: { userId_workspaceId: { userId: session.userId, workspaceId } },
  });
  if (member) await db.session.update({ where: { id: session.id }, data: { activeWorkspaceId: workspaceId } });
  // From a push notification: open that chat after switching.
  const c = String(form.get("c") ?? "");
  redirect(member && /^[\w-]{1,40}$/.test(c) ? `/inbox?c=${c}` : "/inbox");
}

export async function deleteWorkspaceAction(_: FormState, form: FormData): Promise<FormState> {
  const stepErr = await stepUpError();
  if (stepErr) return { error: stepErr };
  const { workspace, session } = await requireRole("OWNER");
  if (!confirmsName(form.get("confirm"), workspace.name)) return { error: `Type the workspace name (${workspace.name}) to confirm.` };
  const result = await deleteWorkspace(workspace.id);
  if ("error" in result) return { error: result.error };
  await db.session.update({ where: { id: session.id }, data: { activeWorkspaceId: null } });
  revalidatePath("/", "layout");
  redirect("/inbox");
}

// ---- Alert channels (Phase 5) ----

export type AlertFormState = { error?: string; ok?: string; secret?: string } | undefined;

const SLACK_URL = /^https:\/\/hooks\.slack\.com\/services\/[\w/]+$/;

export async function addAlertChannel(_: AlertFormState, form: FormData): Promise<AlertFormState> {
  const stepErr = await stepUpError();
  if (stepErr) return { error: stepErr };
  const { workspace } = await requireRole("ADMIN");
  const kind = z.enum(["EMAIL", "WEBHOOK", "SLACK"]).safeParse(form.get("kind"));
  const target = String(form.get("target") ?? "").trim();
  if (!kind.success) return { error: "Pick a channel type." };
  if (kind.data === "EMAIL" && !z.email().max(254).safeParse(target).success) return { error: "Enter a valid email address." };
  if (kind.data === "SLACK") {
    if (!getPlanLimits(workspace).slackAlerts) return { error: "Slack alerts are part of Pro." };
    if (!SLACK_URL.test(target)) return { error: "Paste a Slack incoming webhook URL (https://hooks.slack.com/services/…)." };
  }
  if (kind.data === "WEBHOOK") {
    const problem = await webhookUrlError(target);
    if (problem) return { error: problem };
  }
  const toggles = {
    onEscalation: form.get("onEscalation") === "on",
    onLowConfidence: form.get("onLowConfidence") === "on",
    onOfflineMessage: form.get("onOfflineMessage") === "on",
  };
  if ((await db.alertChannel.count({ where: { workspaceId: workspace.id } })) >= 20) return { error: "That's the limit of 20 alert channels." };
  const channel = await db.alertChannel.create({ data: { workspaceId: workspace.id, kind: kind.data, target, ...toggles } });
  revalidatePath("/settings");
  if (kind.data !== "WEBHOOK") return { ok: "Alert channel added." };
  const secret = newWebhookSecret();
  await db.alertChannel.update({ where: { id: channel.id }, data: { secret: sealString(secret, webhookSecretAad(channel.id)) } });
  return { ok: "Webhook added. Copy the signing secret now; it won't be shown again.", secret };
}

export async function deleteAlertChannel(form: FormData) {
  const { workspace } = await requireRole("ADMIN");
  await db.alertChannel.deleteMany({ where: { id: formId(form), workspaceId: workspace.id } });
  revalidatePath("/settings");
}

export async function rotateWebhookSecret(_: AlertFormState, form: FormData): Promise<AlertFormState> {
  const stepErr = await stepUpError();
  if (stepErr) return { error: stepErr };
  const { workspace } = await requireRole("ADMIN");
  const channel = await db.alertChannel.findFirst({ where: { id: formId(form), workspaceId: workspace.id, kind: "WEBHOOK" } });
  if (!channel) return { error: "Webhook not found." };
  const secret = newWebhookSecret();
  await db.alertChannel.update({ where: { id: channel.id }, data: { secret: sealString(secret, webhookSecretAad(channel.id)) } });
  return { ok: "New secret. The old one stops working now.", secret };
}

export async function testAlertChannel(_: AlertFormState, form: FormData): Promise<AlertFormState> {
  const { workspace } = await requireRole("ADMIN");
  const channel = await db.alertChannel.findFirst({ where: { id: formId(form), workspaceId: workspace.id } });
  if (!channel) return { error: "Channel not found." };
  const { brand, from } = await mailIdentity(workspace.id);
  try {
    if (channel.kind === "EMAIL") {
      await sendEmail({ to: channel.target, from, subject: `[${workspace.name}] Test alert from ${brand.name}`, text: "Alerts for this workspace will arrive here." });
    } else if (channel.kind === "WEBHOOK") {
      const id = `evt_test_${Date.now()}`;
      const body = JSON.stringify({ id, type: "ping", created: Math.floor(Date.now() / 1000), data: { workspace: { id: workspace.id, name: workspace.name } } });
      await sendWebhook(channel, body, "ping", id);
    } else {
      if (!getPlanLimits(workspace).slackAlerts) return { error: "Slack alerts are part of Pro." };
      await sendSlack(channel.target, `Test alert from ${brand.name} for *${workspace.name}*. You're all set.`);
    }
  } catch (err) {
    return { error: `Test failed: ${err instanceof Error ? err.message : "unknown error"}` };
  }
  return { ok: "Test sent." };
}

/** Owners/admins: turn the Monday weekly summary email on or off for themselves. */
export async function setWeeklySummary(form: FormData) {
  const { membership } = await requireRole("ADMIN");
  await db.membership.update({ where: { id: membership.id }, data: { weeklySummary: form.get("on") === "1" } });
  revalidatePath("/settings");
}

// ---- Saved replies (Phase 16): shared by the whole team, any member can edit ----

const savedReply = z.object({
  title: z.string().trim().min(1, "Give it a short title.").max(80),
  content: z.string().trim().min(1, "Write the reply.").max(MAX_SAVED_REPLY_CHARS, `Keep it under ${MAX_SAVED_REPLY_CHARS.toLocaleString("en-US")} characters.`),
});

export async function saveSavedReply(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await getCurrentWorkspace();
  const parsed = savedReply.safeParse({ title: form.get("title"), content: form.get("content") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const id = form.get("id");
  if (id) {
    const { count } = await db.savedReply.updateMany({ where: { id: formId(form), workspaceId: workspace.id }, data: parsed.data });
    if (!count) return { error: "That saved reply was removed." };
  } else {
    if ((await db.savedReply.count({ where: { workspaceId: workspace.id } })) >= MAX_SAVED_REPLIES) return { error: `That's the limit of ${MAX_SAVED_REPLIES} saved replies.` };
    await db.savedReply.create({ data: { workspaceId: workspace.id, ...parsed.data } });
  }
  revalidatePath("/settings");
  return { ok: id ? "Saved." : "Saved reply added. Type / in the inbox reply box to use it." };
}

export async function deleteSavedReply(form: FormData) {
  const { workspace } = await getCurrentWorkspace();
  await db.savedReply.deleteMany({ where: { id: formId(form), workspaceId: workspace.id } });
  revalidatePath("/settings");
}
