import { after, NextResponse } from "next/server";
import { z } from "zod";
import { loadPublicWidget, preflight, rateLimit, VISITOR_ID } from "@/lib/public-widget";
import { generateReply, postVisitorMessage } from "@/lib/answer/service";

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
  /** navigator.language: a hint for the visitor's language. */
  lang: optional(35),
});

export async function OPTIONS(req: Request, ctx: { params: Promise<{ publicKey: string }> }) {
  return preflight(req, (await ctx.params).publicKey);
}

export async function POST(req: Request, ctx: { params: Promise<{ publicKey: string }> }) {
  const { publicKey } = await ctx.params;
  const found = await loadPublicWidget(publicKey, req);
  if (found.error) return found.error;
  const parsed = body.safeParse(await req.json().catch(() => null));
  const limited = rateLimit(req, "message", found.cors, parsed.data?.visitorId);
  if (limited) return limited;
  if (!parsed.success) return NextResponse.json({ error: "Invalid message." }, { status: 400, headers: found.cors });

  const h = req.headers;
  const { lang, ...input } = parsed.data;
  const result = await postVisitorMessage(found.widget, {
    ...input,
    browserLanguage: lang,
    userAgent: h.get("user-agent")?.slice(0, 500) ?? null,
    country: h.get("cf-ipcountry") ?? h.get("x-vercel-ip-country") ?? null,
  });
  if (result.aiWillAnswer) after(() => generateReply(result.conversationId));
  return NextResponse.json(result, { status: 201, headers: found.cors });
}
