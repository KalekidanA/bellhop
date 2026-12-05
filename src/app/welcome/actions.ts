"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getCurrentWorkspace } from "@/lib/auth";
import { parseProfile, readProfile } from "@/lib/profile";
import { applyStarter, starterForCategory } from "@/lib/starters";
import { enqueueJob } from "@/lib/jobs";
import type { Prisma } from "@/generated/prisma/client";

/** Saves the welcome-screen answers (all optional). "Skip" keeps only the plan picked on the pricing page. */
export async function saveProfile(form: FormData) {
  const { workspace, membership } = await getCurrentWorkspace();
  if (membership.role === "AGENT") redirect("/start");
  const raw = Object.fromEntries([...form.entries()].map(([k, v]) => [k, typeof v === "string" ? v : undefined]));
  const answers = form.get("skip") ? parseProfile({ plan: raw.plan }) : parseProfile(raw);
  const profile = { ...readProfile(workspace.profile), ...answers };
  await db.workspace.update({ where: { id: workspace.id }, data: { profile: profile as Prisma.InputJsonValue } });
  // An industry starter (greeting, tone, quick questions) fills whatever they haven't written themselves.
  if (answers.category) {
    const starter = starterForCategory(answers.category);
    const widgets = await db.widget.findMany({ where: { workspaceId: workspace.id }, select: { id: true, greeting: true, systemPrompt: true, quickQuestions: true, starter: true } });
    for (const w of widgets.filter((w) => !w.starter)) {
      const p = applyStarter(w, starter, "suggest");
      // Raw SQL so `updatedAt` stays put: the checklist's "Make the chat look like you" step is still theirs to do.
      await db.$executeRaw`UPDATE "Widget" SET greeting = ${p.greeting}, "systemPrompt" = ${p.systemPrompt}, "quickQuestions" = ${p.quickQuestions}::text[], starter = ${p.starter} WHERE id = ${w.id}`;
    }
  }
  // Came from the landing "Try it on your website" demo: keep that setup by reading their site now.
  if (form.get("fromDemo") && profile.website && !(await db.knowledgeSource.count({ where: { workspaceId: workspace.id } }))) {
    const source = await db.knowledgeSource.create({ data: { workspaceId: workspace.id, type: "WEBSITE", url: profile.website } });
    await enqueueJob("index_source", { sourceId: source.id });
  }
  redirect("/start");
}
