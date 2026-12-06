"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { addAnswer } from "@/lib/unanswered";
import type { FormState } from "../../(auth)/actions";

export async function addAnswerAction(_: FormState, form: FormData): Promise<FormState> {
  const { workspace } = await requireRole("ADMIN");
  const ids = String(form.get("ids") ?? "").split(",").filter((id) => /^[\w-]{1,64}$/.test(id));
  const r = await addAnswer({ workspace, ids, question: String(form.get("question") ?? ""), answer: String(form.get("answer") ?? "") });
  if (!r.ok) return { error: r.error };
  revalidatePath("/", "layout");
  redirect("/unanswered?added=1");
}
