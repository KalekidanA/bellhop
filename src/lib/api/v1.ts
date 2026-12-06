import "server-only";
import { z } from "zod";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { getPlanLimits } from "@/lib/plan";
import { agentReply, reopenConversation, resolveConversation } from "@/lib/conversations";
import { agencyContextFor, usageSummary } from "@/lib/agency/context";
import { messageSelect } from "@/lib/messages";
import { addTextSource, addUrlSource } from "@/lib/knowledge/sources";
import { API_STATUSES, serializeConversation, serializeMessage, toDbStatus } from "./serialize";
import { ApiProblem, type ApiContext } from "./http";

// Handlers behind /api/v1/*. Every query is scoped to the key's workspace.

const idSchema = z.string().regex(/^[\w-]{1,40}$/, "invalid id");
const limitSchema = z.coerce.number().int().min(1).max(100).default(25);

async function ownedConversation(workspaceId: string, id: string) {
  const c = await db.conversation.findFirst({ where: { id: idSchema.parse(id), workspaceId } });
  if (!c) throw new ApiProblem(404, "not_found", "Conversation not found.");
  return c;
}

export async function listConversations({ workspace }: ApiContext, params: URLSearchParams) {
  const q = z
    .object({ status: z.enum(API_STATUSES).optional(), limit: limitSchema, cursor: idSchema.optional() })
    .parse({ status: params.get("status") ?? undefined, limit: params.get("limit") ?? undefined, cursor: params.get("cursor") ?? undefined });
  if (q.cursor && !(await db.conversation.count({ where: { id: q.cursor, workspaceId: workspace.id } }))) throw new ApiProblem(400, "invalid_cursor", "Unknown cursor.");
  const rows = await db.conversation.findMany({
    where: { workspaceId: workspace.id, ...(q.status && { status: toDbStatus(q.status) }) },
    orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
    take: q.limit + 1,
    ...(q.cursor && { cursor: { id: q.cursor }, skip: 1 }),
  });
  const page = rows.slice(0, q.limit);
  return { data: page.map((c) => serializeConversation(c, appUrl())), nextCursor: rows.length > q.limit ? page.at(-1)!.id : null };
}

export async function getConversation({ workspace }: ApiContext, id: string) {
  return { data: serializeConversation(await ownedConversation(workspace.id, id), appUrl()) };
}

export async function listMessages({ workspace }: ApiContext, id: string, params: URLSearchParams) {
  const convo = await ownedConversation(workspace.id, id);
  const q = z.object({ after: idSchema.optional(), limit: limitSchema.default(100) }).parse({ after: params.get("after") ?? undefined, limit: params.get("limit") ?? undefined });
  const after = q.after ? await db.message.findFirst({ where: { id: q.after, conversationId: convo.id }, select: { createdAt: true } }) : null;
  if (q.after && !after) throw new ApiProblem(400, "invalid_cursor", "Unknown `after` message id.");
  const rows = await db.message.findMany({
    where: { conversationId: convo.id, ...(after && { createdAt: { gt: after.createdAt } }) },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: q.limit + 1,
    select: { ...messageSelect, conversationId: true },
  });
  const page = rows.slice(0, q.limit);
  return { data: page.map(serializeMessage), hasMore: rows.length > q.limit };
}

/** The member replies are posted as: the key's creator while still on the team, else the owner. */
async function replyAuthor(workspaceId: string, createdById: string | null) {
  if (createdById && (await db.membership.findUnique({ where: { userId_workspaceId: { userId: createdById, workspaceId } } }))) return createdById;
  const owner = await db.membership.findFirst({ where: { workspaceId, role: "OWNER" }, orderBy: { createdAt: "asc" }, select: { userId: true } });
  if (!owner) throw new ApiProblem(409, "no_author", "This workspace has no owner to send replies as.");
  return owner.userId;
}

export async function sendReply({ workspace, key }: ApiContext, id: string, body: unknown) {
  const convo = await ownedConversation(workspace.id, id);
  const { content } = z.object({ content: z.string().trim().min(1).max(4000) }).parse(body);
  const author = await replyAuthor(workspace.id, key.createdById);
  const message = await agentReply(workspace.id, author, convo.id, content);
  return { data: { ...message, sender: "agent", conversationId: convo.id } };
}

export async function setResolved(ctx: ApiContext, id: string, resolved: boolean) {
  const convo = await ownedConversation(ctx.workspace.id, id);
  if (resolved) await resolveConversation(ctx.workspace.id, convo.id);
  else await reopenConversation(ctx.workspace.id, convo.id);
  return getConversation(ctx, convo.id);
}

const sourceSelect = { id: true, type: true, url: true, fileName: true, title: true, status: true, pageCount: true, error: true, createdAt: true, updatedAt: true } as const;
type SourceRow = { id: string; type: string; url: string | null; fileName: string | null; title: string | null; status: string; pageCount: number; error: string | null; createdAt: Date; updatedAt: Date };
const serializeSource = (s: SourceRow) => ({
  id: s.id,
  type: s.type.toLowerCase(),
  url: s.url,
  fileName: s.fileName,
  title: s.title,
  status: s.status.toLowerCase(),
  pageCount: s.pageCount,
  error: s.error,
  createdAt: s.createdAt.toISOString(),
  updatedAt: s.updatedAt.toISOString(),
});

export async function listSources({ workspace }: ApiContext) {
  const rows = await db.knowledgeSource.findMany({ where: { workspaceId: workspace.id }, orderBy: { createdAt: "desc" }, take: 500, select: sourceSelect });
  return { data: rows.map(serializeSource) };
}

const addSourceBody = z.discriminatedUnion("type", [
  z.object({ type: z.literal("url"), url: z.string().min(1).max(2000), scope: z.enum(["website", "page"]).default("website") }),
  z.object({ type: z.literal("text"), title: z.string().min(1).max(200), text: z.string().min(1).max(50_000) }),
]);

export async function addSource({ workspace }: ApiContext, body: unknown) {
  const raw = body && typeof body === "object" && "type" in body && typeof body.type === "string" ? { ...body, type: body.type.toLowerCase() } : body;
  const input = addSourceBody.parse(raw);
  const r = input.type === "url" ? await addUrlSource(workspace, input.url, input.scope) : await addTextSource(workspace, input.title, input.text);
  if (!r.ok) throw new ApiProblem(/pages/.test(r.error) ? 402 : 400, /pages/.test(r.error) ? "plan_limit" : "invalid_request", r.error);
  const row = await db.knowledgeSource.findUniqueOrThrow({ where: { id: r.source.id }, select: sourceSelect });
  return { data: serializeSource(row), existed: r.existed };
}

export async function getUsage({ workspace }: ApiContext) {
  const limits = getPlanLimits(workspace);
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const [pages, conversations, agency] = await Promise.all([
    db.knowledgeSource.aggregate({ where: { workspaceId: workspace.id }, _sum: { pageCount: true } }),
    db.conversation.count({ where: { workspaceId: workspace.id, createdAt: { gte: monthStart } } }),
    agencyContextFor(workspace.id),
  ]);
  const pool = agency ? await usageSummary(agency) : null;
  return {
    data: {
      plan: workspace.plan.toLowerCase(),
      knowledgePages: { used: pages._sum.pageCount ?? 0, limit: Number.isFinite(limits.knowledgePages) ? limits.knowledgePages : null },
      conversationsThisMonth: conversations,
      // Included Ostel AI (Business/Agency only; shared across an agency's clients).
      aiCredits: pool ? { used: pool.ai.credits, limit: pool.ai.cap, periodEnd: pool.period.end.toISOString() } : null,
      smsAlerts: pool ? { used: pool.sms.used, limit: pool.sms.cap } : null,
    },
  };
}
