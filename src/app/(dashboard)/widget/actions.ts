"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { db } from "@/lib/db";
import { getPlanLimits } from "@/lib/plan";
import type { FormState } from "../../(auth)/actions";

const text = (min: number, max: number, label: string) => z.string().trim().min(min, `${label} can't be empty.`).max(max, `${label} is too long.`);

const schema = z.object({
  widgetId: z.string().min(1),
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
    ...Object.fromEntries(["widgetId", "name", "botName", "primaryColor", "greeting", "botAvatarUrl", "systemPrompt", "allowedOrigins"].map((k) => [k, String(form.get(k) ?? "")])),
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
  revalidatePath("/widget");
  return { ok: "Widget saved." };
}
