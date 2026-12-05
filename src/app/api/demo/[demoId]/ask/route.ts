import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIpFrom, namedLimiter } from "@/lib/rate-limit";
import { askDemo } from "@/lib/demo/session";

export async function POST(req: Request, ctx: { params: Promise<{ demoId: string }> }) {
  const { demoId } = await ctx.params;
  const ip = clientIpFrom(req.headers);
  if (namedLimiter("demo-ask", [3, 1 / 5]).take(ip)) return NextResponse.json({ ok: false, code: "limit", message: "One moment, please. Try again in a few seconds." }, { status: 429 });
  const body = z.object({ question: z.string().max(2000) }).safeParse(await req.json().catch(() => null));
  if (!body.success || !/^[\w-]{1,64}$/.test(demoId)) return NextResponse.json({ ok: false, code: "invalid", message: "Type a question." }, { status: 400 });
  const r = await askDemo({ demoId, ip, question: body.data.question });
  return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
}
