import { db } from "@/lib/db";
import { enqueueJob } from "@/lib/jobs";
import { getPlanLimits, remainingPages } from "@/lib/plan";
import type { Plan } from "@/generated/prisma/enums";
import { groupQuestions, type QuestionGroup } from "./unanswered-group";

export const MAX_ANSWER_CHARS = 5_000;

/** Remembers the question the AI couldn't answer (a low-confidence hand-off) for the "Unanswered" page. */
export async function markUnanswered(conversationId: string, question: string) {
  const q = question.replace(/\s+/g, " ").trim().slice(0, 500);
  if (!q) return;
  await db.conversation.update({ where: { id: conversationId }, data: { unansweredQuestion: q, unansweredAt: new Date(), unansweredResolvedAt: null } });
}

/** Open unanswered questions, grouped by similarity (normalized text + Postgres FTS lexemes). */
export async function listUnanswered(workspaceId: string, since?: Date): Promise<QuestionGroup[]> {
  const rows = await db.$queryRaw<{ id: string; question: string; at: Date; lexemes: string[] }[]>`
    SELECT id, "unansweredQuestion" AS question, "unansweredAt" AS at,
      ARRAY(SELECT lexeme FROM unnest(to_tsvector('english', "unansweredQuestion"))) AS lexemes
    FROM "Conversation"
    WHERE "workspaceId" = ${workspaceId} AND "unansweredQuestion" IS NOT NULL AND "unansweredResolvedAt" IS NULL
      AND "unansweredAt" >= ${since ?? new Date(0)}
    ORDER BY "unansweredAt" DESC LIMIT 500`;
  return groupQuestions(rows);
}

export const unansweredCount = async (workspaceId: string) => (await listUnanswered(workspaceId)).length;

export type AddAnswerResult = { ok: true; sourceId: string; resolved: number } | { ok: false; error: string };

/**
 * "Add the answer": saves the owner's answer as a TEXT knowledge source titled with the question,
 * queues it for indexing, and marks the grouped questions resolved.
 */
export async function addAnswer(o: { workspace: { id: string; plan: Plan }; ids: string[]; question: string; answer: string }): Promise<AddAnswerResult> {
  const question = o.question.replace(/\s+/g, " ").trim().slice(0, 300);
  const answer = o.answer.trim();
  if (!answer) return { ok: false, error: "Type the answer first." };
  if (answer.length > MAX_ANSWER_CHARS) return { ok: false, error: "Keep the answer under 5,000 characters." };
  const ids = [...new Set(o.ids)].slice(0, 500);
  const open = await db.conversation.findMany({
    where: { id: { in: ids }, workspaceId: o.workspace.id, unansweredQuestion: { not: null }, unansweredResolvedAt: null },
    select: { id: true },
  });
  if (!open.length || !question) return { ok: false, error: "This question was already answered." };
  const used = await db.knowledgeSource.aggregate({ where: { workspaceId: o.workspace.id }, _sum: { pageCount: true } });
  const limits = getPlanLimits(o.workspace);
  if (remainingPages(limits, used._sum.pageCount ?? 0) <= 0)
    return { ok: false, error: `You've used all ${limits.knowledgePages} knowledge pages on the Free plan. Remove a source or upgrade to Pro.` };

  const source = await db.knowledgeSource.create({
    data: { workspaceId: o.workspace.id, type: "TEXT", title: question, content: `# ${question}\n\n${answer}` },
  });
  await enqueueJob("index_source", { sourceId: source.id });
  const { count } = await db.conversation.updateMany({ where: { id: { in: open.map((c) => c.id) } }, data: { unansweredResolvedAt: new Date() } });
  return { ok: true, sourceId: source.id, resolved: count };
}
