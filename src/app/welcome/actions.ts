"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getCurrentWorkspace } from "@/lib/auth";
import { parseProfile, readProfile, starterGreeting } from "@/lib/profile";
import type { Prisma } from "@/generated/prisma/client";

const DEFAULT_GREETING = "Hi! How can we help today?";

/** Saves the welcome-screen answers (all optional). "Skip" keeps only the plan picked on the pricing page. */
export async function saveProfile(form: FormData) {
  const { workspace, membership } = await getCurrentWorkspace();
  if (membership.role === "AGENT") redirect("/start");
  const raw = Object.fromEntries([...form.entries()].map(([k, v]) => [k, typeof v === "string" ? v : undefined]));
  const answers = form.get("skip") ? parseProfile({ plan: raw.plan }) : parseProfile(raw);
  const profile = { ...readProfile(workspace.profile), ...answers };
  await db.workspace.update({ where: { id: workspace.id }, data: { profile: profile as Prisma.InputJsonValue } });
  // A starter greeting that fits the business, unless they've already written their own.
  if (answers.category && answers.category !== "other")
    // Raw SQL so `updatedAt` stays put: the checklist's "Make the chat look like you" step is still theirs to do.
    await db.$executeRaw`UPDATE "Widget" SET greeting = ${starterGreeting(answers.category)} WHERE "workspaceId" = ${workspace.id} AND greeting = ${DEFAULT_GREETING}`;
  redirect("/start");
}
