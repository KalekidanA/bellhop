import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession, stepUpNeeded, twoFactorFor } from "@/lib/auth";
import { db } from "@/lib/db";
import { agencyContextFor } from "@/lib/agency/context";
import { toCsv } from "@/lib/agency/csv";

export const dynamic = "force-dynamic";

const MAX_CONVERSATIONS = 5_000;

/** CSV per client: `kind=transcripts` (every message) or `kind=emails` (captured visitor emails). Admins of that workspace only. */
export async function GET(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Log in first." }, { status: 401 });
  // Same two-step rules as the dashboard: owners past their grace period are blocked; exports need a fresh code.
  const memberships = await db.membership.findMany({ where: { userId: session.userId }, select: { role: true, workspace: { select: { plan: true } } } });
  if ((await twoFactorFor(session.user, memberships)).state === "blocked") return NextResponse.json({ error: "Turn on two-step login first." }, { status: 403 });
  if (await stepUpNeeded()) return NextResponse.redirect(new URL("/agency?confirm=export", req.url), 303);
  const url = new URL(req.url);
  const parsed = z.object({ workspaceId: z.string().min(1).max(64), kind: z.enum(["transcripts", "emails"]) }).safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const { workspaceId, kind } = parsed.data;
  const member = await db.membership.findUnique({ where: { userId_workspaceId: { userId: session.userId, workspaceId } }, select: { role: true } });
  if (!member || member.role === "AGENT") return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } });
  if (!(await agencyContextFor(workspaceId)) || !ws) return NextResponse.json({ error: "Exports are part of the Business and Agency plans." }, { status: 403 });

  let csv: string;
  if (kind === "emails") {
    const rows = await db.conversation.findMany({
      where: { workspaceId, visitorEmail: { not: null } },
      orderBy: { createdAt: "asc" },
      select: { visitorEmail: true, visitorName: true, createdAt: true, pageUrl: true, channel: true },
      take: MAX_CONVERSATIONS,
    });
    csv = toCsv([["email", "name", "first_contact", "page_url", "channel"], ...rows.map((r) => [r.visitorEmail, r.visitorName, r.createdAt, r.pageUrl, r.channel])]);
  } else {
    const convs = await db.conversation.findMany({
      where: { workspaceId },
      orderBy: { createdAt: "asc" },
      take: MAX_CONVERSATIONS,
      select: {
        id: true,
        status: true,
        channel: true,
        visitorEmail: true,
        messages: { orderBy: { createdAt: "asc" }, select: { createdAt: true, sender: true, content: true, author: { select: { name: true } } } },
      },
    });
    const rows: unknown[][] = [["conversation_id", "status", "channel", "visitor_email", "time", "sender", "author", "message"]];
    for (const c of convs) for (const m of c.messages) rows.push([c.id, c.status, c.channel, c.visitorEmail, m.createdAt, m.sender, m.author?.name, m.content]);
    csv = toCsv(rows);
  }
  const file = `${ws.name.replace(/[^\w-]+/g, "-").slice(0, 40) || "client"}-${kind}.csv`;
  return new Response(csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${file}"`, "Cache-Control": "no-store" },
  });
}
