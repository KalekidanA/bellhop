"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole, stepUpError } from "@/lib/auth";
import { db } from "@/lib/db";
import { sealString } from "@/lib/crypto";
import { generateApiKey } from "@/lib/api/keys";
import { emitEvent, endpointSecretAad, MAX_ENDPOINTS, redeliver } from "@/lib/api/events";
import { isEventType } from "@/lib/api/event-types";
import { newWebhookSecret } from "@/lib/webhook-signing";
import { webhookUrlError } from "@/lib/webhook-url";

export type DevFormState = { error?: string; ok?: string; secret?: string } | undefined;

const MAX_KEYS = 20;
const formId = (form: FormData) => z.string().min(1).max(64).parse(form.get("id"));
const done = () => revalidatePath("/developers");

export async function createApiKey(_: DevFormState, form: FormData): Promise<DevFormState> {
  const { workspace, user } = await requireRole("ADMIN");
  const stepErr = await stepUpError();
  if (stepErr) return { error: stepErr };
  const name = z.string().trim().min(1, "Give the key a name, like “Zapier”.").max(60).safeParse(form.get("name"));
  if (!name.success) return { error: name.error.issues[0]?.message };
  const scope = form.get("scope") === "WRITE" ? "WRITE" : "READ";
  if ((await db.apiKey.count({ where: { workspaceId: workspace.id, revokedAt: null } })) >= MAX_KEYS) return { error: `That's the limit of ${MAX_KEYS} active keys. Revoke one first.` };
  const { token, hash, prefix } = generateApiKey();
  await db.apiKey.create({ data: { workspaceId: workspace.id, name: name.data, scope, hash, prefix, createdById: user.id } });
  done();
  return { ok: "Key created. Copy it now: it won't be shown again.", secret: token };
}

export async function revokeApiKey(form: FormData) {
  const { workspace } = await requireRole("ADMIN");
  await db.apiKey.updateMany({ where: { id: formId(form), workspaceId: workspace.id, revokedAt: null }, data: { revokedAt: new Date() } });
  done();
}

function pickEvents(form: FormData) {
  return [...new Set(form.getAll("events").map(String))].filter(isEventType);
}

export async function addEndpoint(_: DevFormState, form: FormData): Promise<DevFormState> {
  const stepErr = await stepUpError();
  if (stepErr) return { error: stepErr };
  const { workspace } = await requireRole("ADMIN");
  const url = String(form.get("url") ?? "").trim().slice(0, 2000);
  const problem = await webhookUrlError(url);
  if (problem) return { error: problem };
  const events = pickEvents(form);
  if (!events.length) return { error: "Pick at least one event." };
  if ((await db.webhookEndpoint.count({ where: { workspaceId: workspace.id } })) >= MAX_ENDPOINTS) return { error: `That's the limit of ${MAX_ENDPOINTS} webhooks.` };
  const secret = newWebhookSecret();
  await db.$transaction(async (tx) => {
    const e = await tx.webhookEndpoint.create({ data: { workspaceId: workspace.id, url, events, secret: "" } });
    await tx.webhookEndpoint.update({ where: { id: e.id }, data: { secret: sealString(secret, endpointSecretAad(e.id)) } });
  });
  done();
  return { ok: "Webhook added. Copy the signing secret now: it won't be shown again.", secret };
}

export async function updateEndpoint(_: DevFormState, form: FormData): Promise<DevFormState> {
  const { workspace } = await requireRole("ADMIN");
  const events = pickEvents(form);
  if (!events.length) return { error: "Pick at least one event." };
  const { count } = await db.webhookEndpoint.updateMany({
    where: { id: formId(form), workspaceId: workspace.id },
    data: { events, enabled: form.get("enabled") === "on" },
  });
  if (!count) return { error: "Webhook not found." };
  done();
  return { ok: "Saved." };
}

export async function rotateEndpointSecret(_: DevFormState, form: FormData): Promise<DevFormState> {
  const stepErr = await stepUpError();
  if (stepErr) return { error: stepErr };
  const { workspace } = await requireRole("ADMIN");
  const e = await db.webhookEndpoint.findFirst({ where: { id: formId(form), workspaceId: workspace.id } });
  if (!e) return { error: "Webhook not found." };
  const secret = newWebhookSecret();
  await db.webhookEndpoint.update({ where: { id: e.id }, data: { secret: sealString(secret, endpointSecretAad(e.id)) } });
  return { ok: "New secret. The old one stops working now.", secret };
}

export async function testEndpoint(_: DevFormState, form: FormData): Promise<DevFormState> {
  const { workspace } = await requireRole("ADMIN");
  const e = await db.webhookEndpoint.findFirst({ where: { id: formId(form), workspaceId: workspace.id }, select: { id: true } });
  if (!e) return { error: "Webhook not found." };
  await emitEvent(workspace.id, "ping", () => ({ workspace: { id: workspace.id, name: workspace.name } }), e.id);
  done();
  return { ok: "Test event queued. It shows up in the delivery log below within a few seconds." };
}

export async function deleteEndpoint(form: FormData) {
  const { workspace } = await requireRole("ADMIN");
  await db.webhookEndpoint.deleteMany({ where: { id: formId(form), workspaceId: workspace.id } });
  done();
}

export async function retryDelivery(form: FormData) {
  const { workspace } = await requireRole("ADMIN");
  await redeliver(workspace.id, formId(form));
  done();
}
