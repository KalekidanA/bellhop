import { after, NextResponse } from "next/server";
import { z } from "zod";
import { corsHeaders, loadPublicWidget, VISITOR_ID } from "@/lib/public-widget";
import { generateReply, postVisitorMessage } from "@/lib/answer/service";
import { db } from "@/lib/db";

const optional = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);

const body = z.object({
  visitorId: z.string().regex(VISITOR_ID),
  conversationId: z.string().max(40).nullish(),
  content: z.string().trim().min(1).max(4000),
  requestHuman: z.boolean().optional(),
  visitorName: optional(120),
  visitorEmail: z.email().max(254).nullish(),
  pageUrl: optional(2000),
  referrer: optional(2000),
});

export async function OPTIONS(req: Request, ctx: { params: Promise<{ publicKey: string }> }) {
  const { publicKey } = await ctx.params;
  const w = await db.widget.findUnique({ where: { publicKey }, select: { allowedOrigins: true } });
  return new Response(null, { status: 204, headers: corsHeaders(req.headers.get("origin"), w?.allowedOrigins ?? []) });
}

export async function POST(req: Request, ctx: { params: Promise<{ publicKey: string }> }) {
  const { publicKey } = await ctx.params;
  const found = await loadPublicWidget(publicKey, req);
  if (found.error) return found.error;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid message." }, { status: 400, headers: found.cors });

  const h = req.headers;
  const result = await postVisitorMessage(found.widget, {
    ...parsed.data,
    userAgent: h.get("user-agent")?.slice(0, 500) ?? null,
    country: h.get("cf-ipcountry") ?? h.get("x-vercel-ip-country") ?? null,
  });
  if (result.aiWillAnswer) after(() => generateReply(result.conversationId));
  return NextResponse.json(result, { status: 201, headers: found.cors });
}
