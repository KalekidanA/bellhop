"use server";

import { revalidatePath } from "next/cache";
import { purgeWidgetConfig } from "@/lib/widget-config-cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { db } from "@/lib/db";
import { canAddWidget, getPlanLimits } from "@/lib/plan";
import { widgetPublicKey } from "@/lib/tokens";
import { applyStarter, getStarter, parseQuickQuestions } from "@/lib/starters";
import type { FormState } from "../../(auth)/actions";

const text = (min: number, max: number, label: string) => z.string().trim().min(min, `${label} can't be empty.`).max(max, `${label} is too long.`);

const schema = z.object({
  widgetId: z.string().min(1).max(64),
  name: text(1, 60, "Name"),
  botName: text(1, 40, "Bot name"),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Pick a color like #D9572B."),
  greeting: text(1, 300, "Greeting"),
  botAvatarUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => !v || /^https:\/\/[^\s]+$/.test(v), "Avatar must be an https:// image URL.")
    .transform((v) => v || null),
  systemPrompt: z.string().trim().max(2000, "Tone instructions are too long.").transform((v) => v || null),
  allowedOrigins: z.string().max(5000),
  quickQuestions: z.string().max(2000).transform(parseQuickQuestions),
  offlineEmailCapture: z.boolean(),
  showBadge: z.boolean(),
});

/** One origin per line (or comma separated); paths are dropped. */
function parseOrigins(raw: string): string[] | string {
  const out = new Set<string>();
  for (const line of raw.split(/[\n,]/).map((l) => l.trim()).filter(Boolean)) {
    let url: URL;
    try {
      url = new URL(/^https?:\/\//i.test(line) ? line : `https://${line}`);
    } catch {
      return `"${line}" isn't a valid site address.`;
    }
    if (!/^https?:$/.test(url.protocol) || !url.hostname) return `"${line}" isn't a valid site address.`;
    out.add(url.origin);
  }
  if (out.size > 20) return "Add at most 20 sites.";
  return [...out];
}

export async function updateWidget(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireRole("ADMIN");
  const parsed = schema.safeParse({
    ...Object.fromEntries(["widgetId", "name", "botName", "primaryColor", "greeting", "botAvatarUrl", "systemPrompt", "allowedOrigins", "quickQuestions"].map((k) => [k, String(form.get(k) ?? "")])),
    offlineEmailCapture: form.get("offlineEmailCapture") === "on",
    showBadge: form.get("showBadge") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message };
  const { widgetId, allowedOrigins, showBadge, ...data } = parsed.data;
  const origins = parseOrigins(allowedOrigins);
  if (typeof origins === "string") return { error: origins };
  const { count } = await db.widget.updateMany({
    where: { id: widgetId, workspaceId: workspace.id },
    data: { ...data, allowedOrigins: origins, primaryColor: data.primaryColor.toUpperCase(), showBadge: showBadge || !getPlanLimits(workspace).removeBadge },
  });
  if (!count) return { error: "Widget not found." };
  purgeWidgetConfig();
  revalidatePath("/widget");
  return { ok: "Widget saved." };
}

export async function addWidget(): Promise<FormState> {
  const { workspace } = await requireRole("ADMIN");
  const count = await db.widget.count({ where: { workspaceId: workspace.id } });
  if (!canAddWidget(getPlanLimits(workspace), count)) return { error: "The Free plan includes 1 widget. Upgrade to Pro for unlimited widgets." };
  await db.widget.create({ data: { workspaceId: workspace.id, publicKey: widgetPublicKey(), name: `Website ${count + 1}` } });
  purgeWidgetConfig();
  revalidatePath("/widget");
  return { ok: "Widget added." };
}

export async function deleteWidget(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireRole("ADMIN");
  const id = z.string().min(1).max(64).safeParse(form.get("widgetId"));
  if (!id.success) return { error: "Widget not found." };
  const count = await db.widget.count({ where: { workspaceId: workspace.id } });
  if (count <= 1) return { error: "Keep at least one widget." };
  const { count: deleted } = await db.widget.deleteMany({ where: { id: id.data, workspaceId: workspace.id } });
  if (!deleted) return { error: "Widget not found." };
  purgeWidgetConfig();
  revalidatePath("/widget");
  return { ok: "Widget deleted." };
}

/** "Start from a template": sets the greeting, AI tone and quick-question buttons for an industry. */
export async function applyStarterTemplate(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireRole("ADMIN");
  const widgetId = z.string().min(1).max(64).safeParse(form.get("widgetId"));
  const starter = getStarter(String(form.get("starter") ?? ""));
  if (!widgetId.success || !starter) return { error: "Pick a template." };
  const widget = await db.widget.findFirst({ where: { id: widgetId.data, workspaceId: workspace.id } });
  if (!widget) return { error: "Widget not found." };
  await db.widget.update({ where: { id: widget.id }, data: applyStarter(widget, starter, "replace") });
  purgeWidgetConfig();
  revalidatePath("/widget");
  return { ok: `Template "${starter.label}" applied. Change anything you like below.` };
}
