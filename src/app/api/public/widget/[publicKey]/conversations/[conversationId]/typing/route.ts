import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { loadPublicWidget, preflight, rateLimit, VISITOR_ID } from "@/lib/public-widget";
import { publish } from "@/lib/realtime/bus";

export async function OPTIONS(req: Request, ctx: { params: Promise<{ publicKey: string }> }) {
  return preflight(req, (await ctx.params).publicKey);
}

// Visitor typing indicator for the inbox. Fire-and-forget; the widget throttles to one call per ~3s.
export async function POST(req: Request, ctx: { params: Promise<{ publicKey: string; conversationId: string }> }) {
  const { publicKey, conversationId } = await ctx.params;
  const found = await loadPublicWidget(publicKey, req);
  if (found.error) return found.error;
  const body = (await req.json().catch(() => null)) as { visitorId?: unknown } | null;
  const visitorId = typeof body?.visitorId === "string" ? body.visitorId : "";
  if (!VISITOR_ID.test(visitorId)) return NextResponse.json({ error: "Invalid visitor." }, { status: 400, headers: found.cors });
  const limited = rateLimit(req, "typing", found.cors, visitorId);
  if (limited) return limited;
  const convo = await db.conversation.findFirst({
    where: { id: conversationId, workspaceId: found.widget.workspaceId, visitorId },
    select: { id: true },
  });
  if (!convo) return NextResponse.json({ error: "Conversation not found." }, { status: 404, headers: found.cors });
  void publish(convo.id, { type: "typing", from: "visitor" });
  return new Response(null, { status: 204, headers: found.cors });
}
